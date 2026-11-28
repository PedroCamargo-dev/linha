import { useEffect, useRef, useState } from 'react'
import type { SepCheck, Track } from '../types'
import { MODELS, RECIPES, slotForStem, type ModelDef, type RecipeId } from '../lib/models'
import { fmtShort } from '../lib/format'
import { trackHex } from '../lib/project'

export type StemResult = { stem: string; name: string; duration?: number }

type Props = {
  open: boolean
  onClose: () => void
  engines: SepCheck
  enginesChecked: boolean
  availableModels: ModelDef[]
  source: { name: string; path?: string } | null
  onPickSource: () => void
  recipe: RecipeId
  onRecipe: (r: RecipeId) => void
  model: string
  onModel: (m: string) => void
  running: boolean
  stage: { stage: number; total: number } | null
  progress: { phase: string; percent: number } | null
  error: string | null
  stems: StemResult[] | null
  onRun: () => void
  onCancel: () => void
  onAddStems: () => void
  adding: { done: number; total: number } | null
  onImportStems: () => void
  tracks: Track[]
  onReSeparate: (trackId: string, model: string) => void
  cacheMb: number
  onClearCache: () => void
  onInstall: (target: 'demucs' | 'audio') => void
  installLog: string
  installing: boolean
}

const DEEP_MODELS = MODELS.filter((m) => m.group !== 'base')

export function SeparatorSheet(p: Props) {
  const [now, setNow] = useState(Date.now())
  const startedAt = useRef<number | null>(null)
  useEffect(() => {
    if (p.running) {
      startedAt.current = startedAt.current ?? Date.now()
      const t = window.setInterval(() => setNow(Date.now()), 1000)
      return () => window.clearInterval(t)
    }
    startedAt.current = null
  }, [p.running])

  const pct = p.progress?.percent ?? 0
  let eta = ''
  if (p.running && pct > 4 && startedAt.current) {
    const elapsed = (now - startedAt.current) / 1000
    const left = Math.max(0, elapsed / (pct / 100) - elapsed)
    eta = left > 90 ? `~${Math.round(left / 60)} min restantes` : `~${Math.round(left)} s restantes`
  }

  const demucsReady = !!p.engines.demucs
  const asReady = !!p.engines.audioSeparator
  const needsAs = p.recipe === 'moises' || p.recipe === 'drumsep'
  const engineReady = needsAs ? demucsReady && asReady : p.recipe === 'modelo' ? true : demucsReady
  const ready = engineReady && !!p.source && !p.running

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
              <b>pronto</b>
            </div>
          ) : (
            <p>Escolha uma música no computador. Tudo roda local, nada sai da máquina.</p>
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
          <h4>2 · receita</h4>
          <div className="recipes">
            {RECIPES.map((r) => (
              <button
                key={r.id}
                className={`recipe${p.recipe === r.id ? ' on' : ''}`}
                onClick={() => p.onRecipe(r.id)}
                aria-pressed={p.recipe === r.id}
              >
                <span className="rt">
                  {r.title}
                  <em>{r.stems}</em>
                </span>
                <span className="rd">{r.detail}</span>
                <span className="rc">{r.cost}</span>
              </button>
            ))}
          </div>

          {p.recipe === 'modelo' && (
            <select value={p.model} onChange={(e) => p.onModel(e.target.value)} style={{ marginTop: 10 }}>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          )}

          {needsAs && !asReady && (
            <p style={{ marginTop: 10, color: 'var(--chalk-2)' }}>
              Esta receita usa o <code>audio-separator</code> no segundo estágio. Sem ele, use “Seis
              stems”.
            </p>
          )}
        </section>

        <section>
          <h4>3 · motor</h4>
          <div className={`status ${p.enginesChecked ? (demucsReady ? 'ok' : 'bad') : ''}`}>
            <span className="dot" />
            {!p.enginesChecked
              ? 'verificando…'
              : demucsReady
                ? `Demucs ${p.engines.demucs?.version} · ${p.engines.demucs?.python}`
                : 'Demucs não encontrado'}
          </div>
          <div className={`status ${p.enginesChecked ? (asReady ? 'ok' : 'warn') : ''}`} style={{ marginTop: 6 }}>
            <span className="dot" />
            {!p.enginesChecked
              ? ''
              : asReady
                ? `audio-separator ${p.engines.audioSeparator?.version}`
                : 'audio-separator não encontrado (receitas extras)'}
          </div>

          {p.enginesChecked && !demucsReady && (
            <>
              <p style={{ marginTop: 10 }}>A separação roda num processo Python local. Instale uma vez:</p>
              <code className="code" style={{ marginTop: 8 }}>
                pip install demucs
              </code>
            </>
          )}
          {p.enginesChecked && !asReady && (
            <>
              <p style={{ marginTop: 10 }}>Para bateria em peças e modelos RoFormer:</p>
              <code className="code" style={{ marginTop: 8 }}>
                pip install audio-separator
              </code>
            </>
          )}
        </section>

        {p.running && (
          <section>
            <h4>
              {p.stage && p.stage.total > 1 ? `estágio ${p.stage.stage} de ${p.stage.total}` : 'separando'}
            </h4>
            <div className="progress">
              <i style={{ width: `${p.progress?.percent ?? 2}%` }} />
            </div>
            <div className="status" style={{ marginTop: 8 }}>
              <span className="dot" />
              {p.progress?.phase === 'cached' ? 'veio do cache' : `${pct}%`}
              {eta && <span style={{ marginLeft: 8, opacity: 0.8 }}>{eta}</span>}
            </div>
            <button className="btn ghost" style={{ marginTop: 12 }} onClick={p.onCancel}>
              Cancelar
            </button>
          </section>
        )}

        {p.error && (
          <section>
            <h4>erro</h4>
            <p style={{ color: 'var(--danger)', whiteSpace: 'pre-wrap' }}>{p.error}</p>
          </section>
        )}

        {p.adding && (
          <section>
            <h4>adicionando canais</h4>
            <div className="progress">
              <i style={{ width: `${Math.round((p.adding.done / p.adding.total) * 100)}%` }} />
            </div>
            <div className="status" style={{ marginTop: 8 }}>
              <span className="dot" />
              {p.adding.done} de {p.adding.total} decodificados
            </div>
            <p style={{ marginTop: 10 }}>Pode fechar a folha; a sessão continua recebendo os canais.</p>
          </section>
        )}

        {!p.adding && p.stems && p.stems.length > 0 && (
          <section>
            <h4>{p.stems.length} canais prontos</h4>
            <div className="stems">
              {p.stems.map((s) => (
                <div className="stemrow" key={s.stem}>
                  <i style={{ background: trackHex(slotForStem(s.stem)) }} />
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

        {!p.stems && !p.adding && (
          <button
            className="btn primary"
            style={{ width: '100%', height: 34 }}
            disabled={!ready}
            onClick={p.onRun}
            title={!p.source ? 'Escolha um arquivo' : !engineReady ? 'Instale o motor primeiro' : ''}
          >
            {p.running ? 'separando…' : 'Separar agora'}
          </button>
        )}

        {p.tracks.length > 0 && (
          <section>
            <h4>4 · re-separar um canal</h4>
            <p style={{ marginBottom: 10 }}>
              Aplica outro modelo em cima de um canal que já existe — é assim que se chega a mais
              stems do que os seis de uma vez.
            </p>
            <ReSeparate tracks={p.tracks} models={p.availableModels.length ? p.availableModels : DEEP_MODELS} onRun={p.onReSeparate} disabled={p.running} />
          </section>
        )}

        {p.cacheMb > 0.1 && (
          <section>
            <h4>5 · cache</h4>
            <p>
              {p.cacheMb.toFixed(1)} MB de stems já separados. O mesmo arquivo com o mesmo modelo
              nunca passa pelo Python duas vezes.
            </p>
            <button className="btn ghost" style={{ marginTop: 10 }} onClick={p.onClearCache}>
              Limpar cache
            </button>
          </section>
        )}
      </div>
    </aside>
  )
}

function ReSeparate({
  tracks,
  models,
  onRun,
  disabled,
}: {
  tracks: Track[]
  models: ModelDef[]
  onRun: (trackId: string, model: string) => void
  disabled: boolean
}) {
  const first = tracks[0]?.id ?? ''
  const usable = models.filter((m) => m.group !== 'base')
  const list = usable.length ? usable : models
  return (
    <div className="resep">
      <select defaultValue={first} id="resep-track">
        {tracks.map((t) => (
          <option key={t.id} value={t.id} disabled={!t.sourcePath}>
            {t.name}
            {t.sourcePath ? '' : ' (sem arquivo)'}
          </option>
        ))}
      </select>
      <select defaultValue={list[0]?.id} id="resep-model">
        {list.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
      <button
        className="btn"
        disabled={disabled}
        onClick={() => {
          const t = document.getElementById('resep-track') as HTMLSelectElement | null
          const m = document.getElementById('resep-model') as HTMLSelectElement | null
          if (t?.value && m?.value) onRun(t.value, m.value)
        }}
      >
        Re-separar
      </button>
    </div>
  )
}
