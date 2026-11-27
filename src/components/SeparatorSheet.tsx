import { trackHex } from '../lib/project'
import { fmtShort } from '../lib/format'

export type DemucsStatus = {
  checked: boolean
  available: boolean
  python?: string
  version?: string
  torch?: string
}

export type StemResult = { stem: string; name: string; duration?: number }

type Props = {
  open: boolean
  onClose: () => void
  status: DemucsStatus
  onCheck: () => void
  source: { name: string; path?: string; duration?: number } | null
  onPickSource: () => void
  model: string
  onModel: (m: string) => void
  running: boolean
  progress: { phase: string; percent: number } | null
  error: string | null
  stems: StemResult[] | null
  onSeparate: () => void
  onCancel: () => void
  onAddStems: () => void
  onImportStems: () => void
  cacheMb: number
  onClearCache: () => void
}

const MODELS = [
  { id: 'htdemucs_6s', label: 'htdemucs_6s — 6 stems (padrão)' },
  { id: 'htdemucs', label: 'htdemucs — 4 stems, mais rápido' },
  { id: 'htdemucs_ft', label: 'htdemucs_ft — 4 stems, mais lento e melhor' },
  { id: 'mdx_extra', label: 'mdx_extra — alternativa' },
]

export function SeparatorSheet(p: Props) {
  const { status } = p
  const ready = status.available && !!p.source && !p.running

  return (
    <aside className={`sheet${p.open ? ' open' : ''}`} aria-hidden={!p.open} aria-label="Separar stems">
      <header>
        <b>Separar stems</b>
        <button className="btn ghost" onClick={p.onClose} aria-label="Fechar">
          Fechar
        </button>
      </header>

      <div className="body">
        <section>
          <h4>1 · arquivo de origem</h4>
          {p.source ? (
            <div className="file">
              <span title={p.source.path ?? p.source.name}>{p.source.name}</span>
              <b>{p.source.duration ? fmtShort(p.source.duration) : 'pronto'}</b>
            </div>
          ) : (
            <p>Escolha uma música no computador. O Demucs roda local e devolve vocal, bateria, baixo, outros, piano e guitarra — nada sai da máquina.</p>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button className="btn" onClick={p.onPickSource}>
              {p.source ? 'Trocar arquivo' : 'Escolher arquivo'}
            </button>
            <button className="btn ghost" onClick={p.onImportStems}>
              Importar stems prontos
            </button>
          </div>
        </section>

        <section>
          <h4>2 · modelo</h4>
          <select value={p.model} onChange={(e) => p.onModel(e.target.value)} disabled={p.running}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </section>

        <section>
          <h4>3 · motor</h4>
          <div className={`status ${status.checked ? (status.available ? 'ok' : 'warn') : ''}`}>
            <span className="dot" />
            {!status.checked
              ? 'verificando Demucs…'
              : status.available
                ? `Demucs ${status.version ?? ''} · ${status.python} · torch ${status.torch ?? ''}`
                : 'Demucs não encontrado neste computador'}
          </div>
          {status.checked && !status.available && (
            <>
              <p style={{ marginTop: 10 }}>
                A separação acontece num processo Python local. Instale uma vez e o botão funciona:
              </p>
              <code className="code" style={{ marginTop: 8 }}>
                pip install demucs
              </code>
              <p style={{ marginTop: 10 }}>
                Sem isso, você ainda pode importar os arquivos que já tenha separado.
              </p>
              <button className="btn ghost" style={{ marginTop: 10 }} onClick={p.onCheck}>
                Verificar de novo
              </button>
            </>
          )}
        </section>

        {p.running && (
          <section>
            <h4>{p.progress?.phase === 'loading' ? 'carregando stems' : 'separando'}</h4>
            <div className="progress">
              <i style={{ width: `${p.progress?.percent ?? 2}%` }} />
            </div>
            <div className="status" style={{ marginTop: 8 }}>
              <span className="dot" />
              {p.progress?.percent ?? 0}% · pode levar alguns minutos em CPU
            </div>
            <button className="btn ghost" style={{ marginTop: 12 }} onClick={p.onCancel}>
              Cancelar
            </button>
          </section>
        )}

        {p.error && (
          <section>
            <h4>erro</h4>
            <p style={{ color: 'var(--danger)' }}>{p.error}</p>
          </section>
        )}

        {p.stems && p.stems.length > 0 && (
          <section>
            <h4>stems prontos</h4>
            <div className="stems">
              {p.stems.map((s, i) => (
                <div className="stemrow" key={s.stem}>
                  <i style={{ background: trackHex(i) }} />
                  <span>{s.stem}</span>
                  <em>{s.duration ? fmtShort(s.duration) : s.name}</em>
                </div>
              ))}
            </div>
            <button className="btn primary" style={{ marginTop: 12, width: '100%' }} onClick={p.onAddStems}>
              Adicionar {p.stems.length} canais à sessão
            </button>
          </section>
        )}

        {p.cacheMb > 0.1 && (
          <section>
            <h4>4 · cache</h4>
            <p>
              {p.cacheMb.toFixed(1)} MB de stems já separados. O mesmo arquivo com o mesmo modelo
              nunca passa pelo Python duas vezes.
            </p>
            <button className="btn ghost" style={{ marginTop: 10 }} onClick={p.onClearCache}>
              Limpar cache
            </button>
          </section>
        )}

        {!p.stems && (
          <button
            className="btn primary"
            style={{ width: '100%', height: 34 }}
            disabled={!ready}
            onClick={p.onSeparate}
            title={!status.available ? 'Instale o Demucs para separar aqui' : !p.source ? 'Escolha um arquivo' : ''}
          >
            {p.running ? 'separando…' : 'Separar agora'}
          </button>
        )}
      </div>
    </aside>
  )
}
