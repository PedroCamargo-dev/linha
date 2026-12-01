// Tela de separação: acompanha o serviço nativo em primeiro plano.
//
// Ao entrar, consulta `sessionState` antes de qualquer coisa: uma run viva é
// acompanhada (sem um segundo serviço), `done` abre no Mixer e `error` mostra a
// razão. Só um estado ocioso inicia `separate`, e antes dele o portão de RAM
// (`deviceInfo` → `classifyDevice`) avisa em 4 GB ou bloqueia abaixo de 3,5 GiB.
// O `session.json` é do JS: gravamos `separating` antes de começar,
// `done`/`error` no fim e restauramos `imported` quando o cancelamento chega
// antes do serviço assumir a sessão.

import { Download, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'
import ProgressBar from '../components/ProgressBar'
import ScreenHeader from '../components/ScreenHeader'
import { classifyDevice, deviceGb } from '../lib/device'
import { spaceShortfall } from '../lib/limits'
import {
  LinhaSeparator,
  isModelMissing,
  isSeparationCancelled,
  onProgress,
  separationErrorText,
  type SeparationProgress,
  type SessionStateResult,
} from '../lib/native'
import { etaSeconds, progressPercent, STAGE_LABEL } from '../lib/progress'
import {
  deleteSession,
  openSession,
  sessionPath,
  writeSession,
  type SessionMeta,
} from '../lib/sessions'

export interface SeparationScreenProps {
  /** Sessão a separar; `null` mostra o convite para importar. */
  session: SessionMeta | null
  /** Volta para a Home sem interromper o serviço. */
  onBack: () => void
  /** Sessão concluída, já com os caminhos canônicos, para abrir no Mixer. */
  onDone: (session: SessionMeta) => void
  /** Sessão apagada nesta tela; a Home recarrega ao voltar. */
  onDeleted: () => void
  /** Abre a tela do modelo quando a separação pede o download. */
  onOpenModel: () => void
}

type Phase = 'checking' | 'running' | 'error' | 'cancelled'

/** Portão de memória/disco antes de iniciar o serviço. */
type Gate = 'idle' | 'warn' | 'blocked' | 'declined' | 'space' | 'model'

/** Intervalo de reconciliação com o serviço nativo. */
const POLL_MS = 1000

/** Relógio curto `m:ss` para decorrido e ETA. Pura. */
function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${rest.toString().padStart(2, '0')}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export default function SeparationScreen({
  session,
  onBack,
  onDone,
  onDeleted,
  onOpenModel,
}: SeparationScreenProps) {
  const [phase, setPhase] = useState<Phase>('checking')
  const [gate, setGate] = useState<Gate>('idle')
  const [deviceGbValue, setDeviceGbValue] = useState(0)
  const [spaceMissingMb, setSpaceMissingMb] = useState(0)
  const [progress, setProgress] = useState<SeparationProgress | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [tick, setTick] = useState(0)

  // Identidade estável para os callbacks assíncronos (o React troca de render).
  const aliveRef = useRef(true)
  const phaseRef = useRef<Phase>('checking')
  const metaRef = useRef<SessionMeta | null>(session)
  const progressAtRef = useRef(0)
  const cancelRequestedRef = useRef(false)
  const pollSeqRef = useRef(0)

  function setPhaseSafe(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  // Mantém a meta local em sincronia com a prop (troca de sessão/navegação).
  useEffect(() => {
    metaRef.current = session
  }, [session])

  /** Mensagem de progresso para o anúncio; o resto da tela não pisca. */
  const stageLabel = progress
    ? STAGE_LABEL[progress.stage]
    : phase === 'checking'
      ? 'Verificando a separação…'
      : 'Acompanhando a separação…'

  // Decorrido ao vivo: o nativo só emite no início/fim de cada etapa longa.
  // `tick` força o recálculo a cada segundo enquanto a run está viva.
  void tick
  const elapsedSec = progress
    ? phase === 'running'
      ? progress.elapsedSec + Math.max(0, (Date.now() - progressAtRef.current) / 1000)
      : progress.elapsedSec
    : 0

  const percent = progress
    ? progressPercent(progress.stage, progress.chunk, progress.chunks)
    : 0
  const eta =
    progress && progress.stage === 'separate'
      ? etaSeconds(elapsedSec, progress.chunk, progress.chunks)
      : null

  /** Grava o `session.json` com o patch, mantendo a meta local atualizada. */
  async function persist(patch: Partial<SessionMeta>): Promise<SessionMeta | null> {
    const base = metaRef.current
    if (!base) return null
    const next = { ...base, ...patch }
    metaRef.current = next
    try {
      await writeSession(next)
    } catch {
      // A UI mostra o resultado; o próximo open reconcilia com o nativo.
    }
    return next
  }

  /** Abre a sessão do disco (caminhos canônicos) e navega para o Mixer. */
  async function finishFromDisk() {
    const meta = metaRef.current
    if (!meta) return
    const fresh = await openSession(meta.id)
    if (!aliveRef.current) return
    if (!fresh) {
      onDeleted()
      return
    }
    if (fresh.status !== 'done') {
      await failFromNative('A separação não foi concluída.')
      return
    }
    onDone(fresh)
  }

  /** Persiste e mostra uma falha vinda do nativo (ou do próprio fluxo). */
  async function failFromNative(text?: string) {
    const msg = text && text.trim() ? text : 'A separação falhou.'
    await persist({
      status: 'error',
      error: msg,
      elapsedSec: undefined,
      stems: undefined,
      peaks: undefined,
    })
    if (!aliveRef.current) return
    setCancelling(false)
    setMessage(msg)
    setPhaseSafe('error')
  }

  /**
   * Acompanha uma run viva sem iniciar outro serviço. Termina em `done`/`error`;
   * `running:false` com estado `running`/`idle` significa processo perdido.
   */
  async function pollUntilSettled() {
    const meta = metaRef.current
    if (!meta) return
    const seq = ++pollSeqRef.current
    while (aliveRef.current && seq === pollSeqRef.current) {
      await sleep(POLL_MS)
      if (!aliveRef.current || seq !== pollSeqRef.current) return
      let native: SessionStateResult
      try {
        native = await LinhaSeparator.sessionState({ sessionId: meta.id })
      } catch {
        continue
      }
      if (!aliveRef.current || seq !== pollSeqRef.current) return
      if (native.running) continue
      if (native.state === 'done') {
        await finishFromDisk()
        return
      }
      if (native.state === 'error') {
        await failFromNative(native.error)
        return
      }
      await failFromNative('Separação interrompida')
      return
    }
  }

  /** Cancela uma run cuja sessão o serviço nunca chegou a assumir. */
  async function abandonBeforeStart() {
    await persist({
      status: 'imported',
      error: undefined,
      elapsedSec: undefined,
      stems: undefined,
      peaks: undefined,
    })
    if (!aliveRef.current) return
    setCancelling(false)
    setMessage('Separação cancelada')
    setPhaseSafe('cancelled')
  }

  /** O serviço assumiu a sessão e atendeu ao cancelamento (parciais limpos). */
  async function handleCancelled() {
    await persist({
      status: 'error',
      error: 'Separação cancelada',
      elapsedSec: undefined,
      stems: undefined,
      peaks: undefined,
    })
    if (!aliveRef.current) return
    setCancelling(false)
    setMessage('Separação cancelada')
    setPhaseSafe('cancelled')
  }

  /** Inicia a separação: grava `separating`, chama o nativo e persiste o fim. */
  async function start() {
    const meta = metaRef.current
    if (!meta || phaseRef.current === 'running') return

    // Cancela qualquer poller de uma run anterior antes de começar.
    pollSeqRef.current += 1
    cancelRequestedRef.current = false
    setCancelling(false)
    setMessage(null)
    setProgress(null)
    progressAtRef.current = Date.now()
    setPhaseSafe('running')

    await persist({
      status: 'separating',
      error: undefined,
      elapsedSec: undefined,
      stems: undefined,
      peaks: undefined,
    })
    if (!aliveRef.current) return

    // Cancelar antes de o serviço assumir deixa a sessão `imported`.
    if (cancelRequestedRef.current) {
      await abandonBeforeStart()
      return
    }

    try {
      const result = await LinhaSeparator.separate({ sessionId: meta.id })
      await persist({
        status: 'done',
        error: undefined,
        elapsedSec: result.elapsedSec,
        stems: result.stems,
        peaks: sessionPath(meta.id, 'peaks.json'),
        threads: result.threads,
        provider: result.provider,
      })
      // Abre pelo id: reconcilia e aplica os caminhos canônicos (Task 11).
      const fresh = await openSession(meta.id)
      if (!aliveRef.current) return
      if (!fresh || fresh.status !== 'done') {
        await failFromNative('Não foi possível abrir a sessão concluída.')
        return
      }
      onDone(fresh)
    } catch (err) {
      if (isSeparationCancelled(err)) {
        await handleCancelled()
      } else if (isModelMissing(err)) {
        // Modelo ausente não é falha permanente da sessão: volta a `imported`
        // e oferece o download em vez de gravar `error` no `session.json`.
        await persist({
          status: 'imported',
          error: undefined,
          elapsedSec: undefined,
          stems: undefined,
          peaks: undefined,
        })
        if (!aliveRef.current) return
        setCancelling(false)
        setProgress(null)
        setMessage('O modelo ainda não foi baixado.')
        setGate('model')
        setPhaseSafe('checking')
      } else {
        await failFromNative(separationErrorText(err))
      }
    }
  }

  /** Reconsulta o nativo (retomada): nunca inicia um serviço por conta própria. */
  async function syncFromNative() {
    const meta = metaRef.current
    if (!meta || !aliveRef.current) return
    let native: SessionStateResult
    try {
      native = await LinhaSeparator.sessionState({ sessionId: meta.id })
    } catch {
      return
    }
    if (!aliveRef.current) return

    if (native.running) {
      if (phaseRef.current !== 'running') setPhaseSafe('running')
      void pollUntilSettled()
      return
    }
    if (native.state === 'done') {
      await finishFromDisk()
      return
    }
    if (native.state === 'error') {
      if (phaseRef.current === 'running' || phaseRef.current === 'cancelled') {
        await failFromNative(native.error)
      }
      return
    }
    // Ocioso ou `running` sem processo: se acompanhávamos uma run, ela morreu.
    if (phaseRef.current === 'running') {
      await failFromNative('Separação interrompida')
    }
  }

  /** Pede o cancelamento; o serviço limpa os parciais e rejeita `separate`. */
  async function cancel() {
    if (phaseRef.current !== 'running' || cancelling) return
    cancelRequestedRef.current = true
    setCancelling(true)

    // O plugin ignora o pedido quando nada está rodando; isso cobre também a
    // janela antes de `separate` assumir a sessão (start a converte em imported).
    try {
      await LinhaSeparator.cancelSeparation()
    } catch (err) {
      cancelRequestedRef.current = false
      setCancelling(false)
      setMessage(`Falha ao cancelar: ${separationErrorText(err)}`)
    }
  }

  /** Lê a RAM e o espaço livre; sem plugin (navegador) conta como liberado. */
  async function readDeviceGate() {
    try {
      const info = await LinhaSeparator.deviceInfo()
      return {
        cls: classifyDevice(info.totalRamBytes),
        gb: deviceGb(info.totalRamBytes),
        freeBytes: info.freeBytes ?? 0,
      }
    } catch {
      return { cls: 'ok' as const, gb: 0, freeBytes: 0 }
    }
  }

  /**
   * Portão antes de iniciar: espaço em disco e memória. `space` mostra o que
   * falta sem chamar o serviço; `blocked` bloqueia pela RAM; `warn` pede
   * confirmação; `ok` inicia como antes.
   */
  async function startWithGate() {
    if (!metaRef.current || !aliveRef.current) return
    const { cls, gb, freeBytes } = await readDeviceGate()
    if (!aliveRef.current || phaseRef.current === 'running') return
    setDeviceGbValue(gb)

    // Espaço livre antes de separar (o modelo já está no aparelho). `0`
    // significa "desconhecido" (sem plugin), então não bloqueia.
    const durationSec = metaRef.current?.durationSec ?? 0
    if (freeBytes > 0) {
      const missing = spaceShortfall(durationSec, freeBytes, true)
      if (missing > 0) {
        setSpaceMissingMb(Math.ceil(missing / 1_000_000))
        setGate('space')
        setPhaseSafe('checking')
        return
      }
    }

    if (cls === 'blocked') {
      setGate('blocked')
      setPhaseSafe('checking')
      return
    }
    if (cls === 'warn') {
      setGate('warn')
      setPhaseSafe('checking')
      return
    }
    setGate('idle')
    await start()
  }

  /** `Continuar` no aviso de 4 GB: só então o serviço começa. */
  function acceptWarning() {
    setGate('idle')
    void start()
  }

  /** `Cancelar` no aviso: fica na tela, sem iniciar o serviço. */
  function declineWarning() {
    setGate('declined')
    setPhaseSafe('checking')
  }

  function retry() {
    if (deleting) return
    setConfirmingDelete(false)
    setGate('idle')
    setMessage(null)
    setPhaseSafe('checking')
    void startWithGate()
  }

  async function remove() {
    const meta = metaRef.current
    if (!meta || deleting) return
    setDeleting(true)
    try {
      await deleteSession(meta.id)
      onDeleted()
    } catch (err) {
      setDeleting(false)
      setMessage(`Não foi possível apagar a sessão: ${separationErrorText(err)}`)
    }
  }

  // Entrada: assina `progress` e reconcilia pelo `sessionState` primeiro.
  useEffect(() => {
    if (!session) return
    aliveRef.current = true
    metaRef.current = session

    const unsubscribe = onProgress((event) => {
      if (event.sessionId !== session.id) return
      progressAtRef.current = Date.now()
      setProgress(event)
      if (phaseRef.current === 'checking') setPhaseSafe('running')
    })

    void (async () => {
      // Uma sessão já `done` abre direto no Mixer, com os caminhos canônicos.
      if (session.status === 'done') {
        await finishFromDisk()
        return
      }
      try {
        const native = await LinhaSeparator.sessionState({ sessionId: session.id })
        if (!aliveRef.current) return
        if (native.running) {
          setPhaseSafe('running')
          void pollUntilSettled()
          return
        }
        if (native.state === 'done') {
          await finishFromDisk()
          return
        }
        if (native.state === 'error') {
          await failFromNative(native.error)
          return
        }
      } catch {
        // Sem plugin (navegador): decide pelo estado persistido abaixo.
      }
      if (!aliveRef.current) return

      // Um erro persistido (ex.: "Separação interrompida") só reinicia no toque
      // em `Tentar de novo`; entrar pela Home deve mostrar a razão e as ações.
      if (session.status === 'error') {
        setMessage(session.error || 'A separação falhou.')
        setPhaseSafe('error')
        return
      }
      // `idle`/`imported`/`running` sem processo vivo: portão de RAM e início.
      await startWithGate()
    })()

    return () => {
      aliveRef.current = false
      pollSeqRef.current += 1
      unsubscribe()
    }
    // A sessão é identificada pelo id; callbacks usam refs, não o render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id])

  // Retomada: a WebView pode ter sido destruída enquanto o serviço seguia.
  useEffect(() => {
    if (!session) return

    function check() {
      if (document.visibilityState !== 'visible') return
      void syncFromNative()
    }

    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id])

  // Relógio local: decorrido/ETA avançam mesmo sem eventos do nativo.
  useEffect(() => {
    if (phase !== 'running') return
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [phase])

  const deleteConfirm = confirmingDelete ? (
    <div
      className="separation-confirm"
      role="group"
      aria-label="Confirmar exclusão da sessão"
    >
      <p className="model-note">Apagar a fonte e os stems parciais desta sessão?</p>
      <div className="separation-actions">
        <button
          type="button"
          className="btn"
          onClick={() => setConfirmingDelete(false)}
          disabled={deleting}
        >
          Manter
        </button>
        <button
          type="button"
          className="btn delete-dialog-ok"
          onClick={() => void remove()}
          disabled={deleting}
        >
          {deleting ? 'Apagando…' : <><Icon icon={Trash2} />Apagar</>}
        </button>
      </div>
    </div>
  ) : null

  return (
    <main className="mobile-board separation-screen">
      <ScreenHeader title="Separação" onBack={onBack} />
      <section className="home-body" aria-label="Separação">
        {session ? (
          <>
            <div className="separation-heading">
              <p className="separation-name">{session.name}</p>
              <p className="separation-id mono">{session.id}</p>
            </div>

            {phase === 'checking' && gate === 'idle' ? (
              <p className="model-message" role="status">
                Verificando a separação…
              </p>
            ) : null}

            {gate === 'space' ? (
              <div className="separation-policy" role="alert">
                <p className="separation-policy-title">Espaço insuficiente</p>
                <p className="home-message">
                  Espaço insuficiente: faltam {spaceMissingMb} MB livres para separar esta
                  música.
                </p>
                <div className="separation-actions">
                  <button type="button" className="btn" onClick={onBack}>
                    Voltar
                  </button>
                  <button type="button" className="btn btn-primary" onClick={retry}>
                    <Icon icon={RotateCcw} />
                    Tentar de novo
                  </button>
                </div>
              </div>
            ) : null}

            {gate === 'model' ? (
              <div className="separation-policy" role="alert">
                <p className="separation-policy-title">Modelo necessário</p>
                <p className="home-message">{message ?? 'O modelo ainda não foi baixado.'}</p>
                <div className="separation-actions">
                  <button type="button" className="btn" onClick={onBack}>
                    Voltar
                  </button>
                  <button type="button" className="btn btn-primary" onClick={onOpenModel}>
                    <Icon icon={Download} />
                    Baixar modelo
                  </button>
                </div>
              </div>
            ) : null}

            {gate === 'warn' ? (
              <div className="separation-policy" role="group" aria-label="Aviso de memória">
                <p className="separation-policy-title">
                  <Icon icon={ShieldAlert} />
                  Memória limitada
                </p>
                <p className="home-message">
                  Este aparelho tem {deviceGbValue} GB; a separação pode falhar por
                  memória. Continuar?
                </p>
                <div className="separation-actions">
                  <button type="button" className="btn" onClick={declineWarning}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={acceptWarning}
                  >
                    Continuar
                  </button>
                </div>
              </div>
            ) : null}

            {gate === 'blocked' ? (
              <div className="separation-policy" role="alert">
                <p className="separation-policy-title">
                  <Icon icon={ShieldAlert} />
                  Separação indisponível
                </p>
                <p className="home-message">
                  Este aparelho tem {deviceGbValue} GB de RAM. A separação precisa de
                  3,5 GB ou mais para rodar com segurança. Você ainda pode importar e
                  ouvir outras músicas.
                </p>
                <div className="separation-actions">
                  <button type="button" className="btn btn-primary" onClick={onBack}>
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={deleting}
                  >
                    <Icon icon={Trash2} />
                    Apagar
                  </button>
                </div>
                {deleteConfirm}
              </div>
            ) : null}

            {gate === 'declined' ? (
              <div className="separation-policy">
                <p className="home-message" role="status">
                  Separação não iniciada.
                </p>
                <div className="separation-actions">
                  <button type="button" className="btn" onClick={onBack}>
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={retry}
                    disabled={deleting}
                  >
                    <Icon icon={RotateCcw} />
                    Tentar de novo
                  </button>
                </div>
              </div>
            ) : null}

            {phase === 'running' ? (
              <div className="separation-progress">
                <div className="separation-status">
                  <span className="separation-stage" role="status">
                    {stageLabel}
                  </span>
                  <span className="separation-percent mono">{Math.round(percent)}%</span>
                </div>

                <ProgressBar value={percent} label={`Progresso da separação: ${stageLabel}`} />

                <div className="separation-meta mono">
                  {progress && progress.chunks > 0 ? (
                    <span>
                      trecho {progress.chunk} de {progress.chunks}
                    </span>
                  ) : (
                    <span>—</span>
                  )}
                  <span>{formatClock(elapsedSec)}</span>
                  {eta !== null && eta > 0 ? <span>restam ~{formatClock(eta)}</span> : null}
                </div>

                <button
                  type="button"
                  className="btn separation-cancel"
                  onClick={() => void cancel()}
                  disabled={cancelling}
                >
                  {cancelling ? 'Cancelando…' : 'Cancelar'}
                </button>
              </div>
            ) : null}

            {phase === 'error' || phase === 'cancelled' ? (
              <div className="separation-failure">
                <p className="home-message" role="alert">
                  {message ?? 'A separação falhou.'}
                </p>

                <div className="separation-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={retry}
                    disabled={deleting}
                  >
                    <Icon icon={RotateCcw} />
                    Tentar de novo
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={deleting}
                  >
                    <Icon icon={Trash2} />
                    Apagar
                  </button>
                </div>

                {deleteConfirm}
              </div>
            ) : null}
          </>
        ) : (
          <p className="placeholder-note">Importe uma música para separar.</p>
        )}
      </section>
    </main>
  )
}
