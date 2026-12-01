// Tela do modelo: instala/retoma/apaga o htdemucs 6s fp16 (~136 MB).
// Progresso em MB, cancelamento com `.part` preservado e confirmação de remoção.

import { CheckCircle2, Download, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import Icon from '../components/Icon'
import ScreenHeader from '../components/ScreenHeader'
import { MODEL, formatMB } from '../lib/model'
import {
  LinhaSeparator,
  onDownloadProgress,
  type DownloadProgress,
} from '../lib/native'

export interface ModelScreenProps {
  /** Volta para a Home sem interromper nada por conta própria. */
  onBack: () => void
  /** Avisa que o status do modelo mudou (baixou ou foi apagado). */
  onChanged: () => void
}

export default function ModelScreen({ onBack, onChanged }: ModelScreenProps) {
  const [present, setPresent] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    LinhaSeparator.modelStatus()
      .then((info) => {
        if (active) setPresent(info.present)
      })
      .catch(() => {
        // sem plugin (navegador): segue como "não baixado"
      })
      .finally(() => {
        if (active) setLoaded(true)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(
    () =>
      onDownloadProgress((event) => {
        setProgress(event)
      }),
    [],
  )

  async function download() {
    if (busy) return
    setMessage(null)
    setConfirming(false)
    setBusy(true)
    setCancelling(false)
    setProgress({ received: 0, total: MODEL.bytes })
    try {
      await LinhaSeparator.downloadModel()
      setPresent(true)
      setProgress(null)
      onChanged()
    } catch (err) {
      setProgress(null)
      const text = err instanceof Error ? err.message : String(err)
      if (/cancel/i.test(text)) {
        setMessage('Download cancelado — o progresso foi salvo; toque em Baixar modelo para retomar.')
      } else {
        setMessage(`Falha no download: ${text}`)
      }
    } finally {
      setBusy(false)
      setCancelling(false)
    }
  }

  async function cancel() {
    if (!busy || cancelling) return
    setCancelling(true)
    try {
      await LinhaSeparator.cancelDownload()
    } catch (err) {
      setCancelling(false)
      const text = err instanceof Error ? err.message : String(err)
      setMessage(`Falha ao cancelar: ${text}`)
    }
  }

  async function remove() {
    try {
      await LinhaSeparator.deleteModel()
      setPresent(false)
      setProgress(null)
      setConfirming(false)
      setMessage('Modelo apagado.')
      onChanged()
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err)
      setMessage(`Falha ao apagar: ${text}`)
    }
  }

  const total = progress && progress.total > 0 ? progress.total : null
  const receivedLabel = formatMB(progress?.received ?? 0)
  const totalLabel = total === null ? '—' : formatMB(total)

  return (
    <main className="mobile-board model-screen">
      <ScreenHeader title="Modelo" onBack={onBack} />

      <section className="home-body" aria-label="Modelo do separador">
        <h2 className="model-title">htdemucs 6s · fp16</h2>

        <p className="model-status" role="status">
          {present ? (
            <>
              <Icon icon={CheckCircle2} />
              Modelo pronto
            </>
          ) : (
            'Modelo ainda não baixado'
          )}
        </p>

        <dl className="model-meta">
          <div>
            <dt>Arquivo</dt>
            <dd className="mono">{MODEL.fileName}</dd>
          </div>
          <div>
            <dt>Tamanho</dt>
            <dd>136 MB</dd>
          </div>
          <div>
            <dt>SHA-256</dt>
            <dd className="mono">{MODEL.sha256.slice(0, 8)}…</dd>
          </div>
          <div>
            <dt>Versão</dt>
            <dd>{MODEL.version}</dd>
          </div>
        </dl>

        {progress ? (
          <div className="model-progress" aria-live="polite">
            <p>
              {cancelling ? 'Cancelando… ' : 'Baixando '}
              {receivedLabel} de {totalLabel}
            </p>
            <progress
              value={total === null ? undefined : progress.received}
              max={total === null ? undefined : total}
              aria-label="Progresso do download"
            />
            <button
              type="button"
              className="btn"
              onClick={() => void cancel()}
              disabled={cancelling}
            >
              <Icon icon={X} />
              {cancelling ? 'Cancelando…' : 'Cancelar'}
            </button>
          </div>
        ) : null}

        {!present && !progress ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void download()}
            disabled={busy || !loaded}
          >
            <Icon icon={Download} />
            Baixar modelo
          </button>
        ) : null}

        {present ? (
          confirming ? (
            <div className="model-delete-confirm" role="group" aria-label="Confirmar remoção do modelo">
              <p>Apagar o modelo? Será preciso baixar de novo para separar.</p>
              <div className="model-actions">
                <button type="button" className="btn" onClick={() => setConfirming(false)}>
                  Manter
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void remove()}>
                  <Icon icon={Trash2} />
                  Apagar
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn" onClick={() => setConfirming(true)}>
              <Icon icon={Trash2} />
              Apagar modelo
            </button>
          )
        ) : null}

        {message ? (
          <p className="model-message" role="status">
            {message}
          </p>
        ) : null}

        <p className="model-note">
          O download pode ser interrompido e retomado; o arquivo parcial fica no aparelho.
        </p>
        <p className="model-note">
          Demucs e o modelo htdemucs_6s (distribuído por StemSplitio) são MIT.
        </p>
      </section>
    </main>
  )
}
