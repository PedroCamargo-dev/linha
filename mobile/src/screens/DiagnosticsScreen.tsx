// Tela de diagnóstico: aparelho, modelo e última separação.
//
// RAM/núcleos/low-RAM vêm do plugin (`deviceInfo`, Task 15); o status do
// modelo vem de `modelStatus`; a última separação concluída sai da lista de
// sessões (`elapsedSec` persistido pela Task 12). Nenhum campo novo no
// `session.json`: os trechos são derivados de `durationSec` por `chunkCount`.

import { useEffect, useState } from 'react'
import ScreenHeader from '../components/ScreenHeader'
import {
  APP_VERSION,
  chunkCount,
  classifyDevice,
  formatBytes,
  onnxThreads,
  ONNX_PROVIDER_LABEL,
  secondsPerChunk,
  type DeviceClass,
} from '../lib/device'
import {
  LinhaSeparator,
  type DeviceInfo,
  type ModelStatus,
} from '../lib/native'
import { listSessions } from '../lib/sessions'

export interface DiagnosticsScreenProps {
  /** Volta para a Home. */
  onBack: () => void
}

/** Última separação concluída, só com o que a tela mostra. */
interface LastSeparation {
  durationSec: number
  elapsedSec: number
  threads?: number
  provider?: string
}

/** Rótulo da política de memória para o aparelho. */
const POLICY_LABEL: Record<DeviceClass, string> = {
  ok: 'Separação liberada',
  warn: 'Aviso de memória',
  blocked: 'Separação bloqueada',
}

/** Segundos com uma casa, pt-BR. Pura. */
function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  return `${seconds.toFixed(1).replace('.', ',')} s`
}

export default function DiagnosticsScreen({ onBack }: DiagnosticsScreenProps) {
  const [device, setDevice] = useState<DeviceInfo | null>(null)
  const [model, setModel] = useState<ModelStatus | null>(null)
  const [last, setLast] = useState<LastSeparation | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function load() {
      const [deviceResult, modelResult, sessionsResult] = await Promise.allSettled([
        LinhaSeparator.deviceInfo(),
        LinhaSeparator.modelStatus(),
        listSessions(),
      ])
      if (!active) return

      if (deviceResult.status === 'fulfilled') setDevice(deviceResult.value)
      if (modelResult.status === 'fulfilled') setModel(modelResult.value)
      if (sessionsResult.status === 'fulfilled') {
        const done = sessionsResult.value.find(
          (session) =>
            session.status === 'done' &&
            typeof session.elapsedSec === 'number' &&
            Number.isFinite(session.elapsedSec),
        )
        setLast(
          done && typeof done.elapsedSec === 'number'
            ? {
                durationSec: done.durationSec,
                elapsedSec: done.elapsedSec,
                threads: done.threads,
                provider: done.provider,
              }
            : null,
        )
      }
      setLoading(false)
    }

    void load()
    return () => {
      active = false
    }
  }, [])

  const deviceClass = device ? classifyDevice(device.totalRamBytes) : null

  return (
    <main className="mobile-board diagnostics-screen">
      <ScreenHeader title="Diagnóstico" onBack={onBack} />

      <section className="home-body" aria-label="Diagnóstico" aria-busy={loading}>
        <div className="diagnostics-group">
          <h2 className="section-title">Aparelho</h2>
          <dl className="model-meta">
            <div>
              <dt>Memória RAM</dt>
              <dd className="mono">{device ? formatBytes(device.totalRamBytes) : '—'}</dd>
            </div>
            <div>
              <dt>Núcleos</dt>
              <dd className="mono">{device ? device.cores : '—'}</dd>
            </div>
            <div>
              <dt>Aparelho low-RAM</dt>
              <dd>{device ? (device.isLowRam ? 'Sim' : 'Não') : '—'}</dd>
            </div>
            <div>
              <dt>Política</dt>
              <dd>{deviceClass ? POLICY_LABEL[deviceClass] : '—'}</dd>
            </div>
            <div>
              <dt>ONNX</dt>
              <dd className="mono">
                {device
                  ? `${onnxThreads(device.cores)} threads · ${ONNX_PROVIDER_LABEL}`
                  : '—'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="diagnostics-group">
          <h2 className="section-title">Modelo</h2>
          <dl className="model-meta">
            <div>
              <dt>Status</dt>
              <dd>{model ? (model.present ? 'Pronto' : 'Não baixado') : '—'}</dd>
            </div>
            <div>
              <dt>Tamanho</dt>
              <dd className="mono">{model ? formatBytes(model.bytes) : '—'}</dd>
            </div>
            <div>
              <dt>Versão</dt>
              <dd className="mono">{model ? model.version : '—'}</dd>
            </div>
          </dl>
        </div>

        <div className="diagnostics-group">
          <h2 className="section-title">Última separação</h2>
          {last ? (
            <dl className="model-meta">
              <div>
                <dt>Tempo total</dt>
                <dd className="mono">{formatSeconds(last.elapsedSec)}</dd>
              </div>
              <div>
                <dt>Trechos</dt>
                <dd className="mono">{chunkCount(last.durationSec)}</dd>
              </div>
              <div>
                <dt>Segundos por trecho</dt>
                <dd className="mono">
                  {formatSeconds(secondsPerChunk(last.elapsedSec, last.durationSec))}
                </dd>
              </div>
              <div>
                <dt>Threads · provider</dt>
                <dd className="mono">
                  {last.threads !== undefined || last.provider
                    ? `${last.threads ?? '—'} threads · ${last.provider ?? '—'}`
                    : '—'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="model-note">Nenhuma separação concluída ainda.</p>
          )}
        </div>

        <div className="diagnostics-group">
          <h2 className="section-title">Aplicativo</h2>
          <dl className="model-meta">
            <div>
              <dt>Versão do app</dt>
              <dd className="mono">{APP_VERSION}</dd>
            </div>
          </dl>
        </div>
      </section>
    </main>
  )
}
