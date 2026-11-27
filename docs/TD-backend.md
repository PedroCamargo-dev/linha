# TD — Back-end do Linha

> **Estado:** especificação. Nada aqui está implementado além do contrato descrito em
> "O que já existe". O app funciona hoje com áudio importado e com sessão de exemplo
> sintetizada. Esta é a planta para plugar o resto.

## 1. Por que não existe servidor

O Linha é um app de mesa, offline, para Windows e Linux. Tudo o que ele precisa é de
arquivos locais e de uma placa de áudio local. Um servidor só acrescentaria latência,
dependência de rede e uma superfície de ataque.

O "back-end" do Linha é, portanto, **um processo filho local**: o Electron é o processo
principal (dono de janela, diálogos, disco) e o Demucs roda em Python, iniciado por ele.
Nenhum pacote sai da máquina.

```
┌──────────────────────────────────────────────────────────────┐
│ Electron main (electron/main.cjs)                            │
│  · dialog  · fs  · spawn(python -m demucs)  · progresso IPC  │
└───────────────▲──────────────────────────────┬───────────────┘
                │ contextBridge (preload)      │ spawn
┌───────────────┴──────────────┐        ┌──────▼───────────────┐
│ Renderer (React + Web Audio) │        │ Python 3 + PyTorch   │
│  · transporte  · mix  · UI   │        │  · demucs htdemucs   │
└──────────────────────────────┘        └──────────────────────┘
```

## 2. O que já existe (contrato pronto)

### 2.1 Preload — `electron/preload.cjs`

```ts
window.linha = {
  isDesktop: true,
  openAudio(): Promise<NativeFile[]>          // diálogo + leitura de bytes
  readFile(p): Promise<NativeFile>
  appInfo(): Promise<{ platform, version, electron, userData }>
  saveProject(payload): Promise<string | null>
  openProject(): Promise<unknown | null>
  demucs: {
    check(): Promise<{ available: boolean; python?: string; version?: string; torch?: string }>
    separate({ filePath, model? }): Promise<{ ok: true; stems: Stem[] } | { ok: false; error: string }>
    cancel(): Promise<boolean>
    onProgress(cb): () => void                 // assinatura/desassinatura
  }
}
```

`NativeFile = { name, path?, size?, data: Uint8Array }`

### 2.2 Main — `electron/main.cjs`

| Handler | O que faz hoje |
|---|---|
| `dialog:openAudio` | `showOpenDialog` com filtros de áudio, lê os bytes de cada arquivo |
| `demucs:check` | tenta `python3`/`python`/`py` com `-c "import demucs, torch"` |
| `demucs:separate` | `spawn(python, ['-m','demucs','--out',tmp,'-n',modelo,arquivo])`, parseia `NN%` do stderr, devolve os 4 WAVs |
| `demucs:cancel` | `SIGTERM` no processo |
| `demucs:progress` | evento main → renderer com `{ phase, percent }` |
| `project:save` / `project:open` | JSON via diálogo (UI ainda não usa) |

### 2.3 Renderer — a costura

`src/components/SeparatorSheet.tsx` fala só com `window.linha.demucs`. Quando
`window.linha` não existe (build web/dev), a folha mostra instruções e o caminho de
importação. É essa fronteira que qualquer back-end novo precisa respeitar.

## 3. O que falta construir

Em ordem de valor. Cada item é independente o suficiente para virar uma release.

### F1 — Fila de separação com estado

Hoje uma separação por vez e sem persistência. Falta:

- fila serial de jobs (`status: queued|running|done|failed|cancelled`);
- retomada: se o app fechar, o job morre e o usuário recomeça;
- `demucs:list` para o renderer desenhar o histórico da sessão.

**Onde plugar:** `electron/jobs.cjs` novo, mantendo os nomes de canal IPC atuais.

### F2 — Cache por hash — **implementado**

Separar o mesmo arquivo duas vezes é o erro mais comum de UX. Chave do cache:
`sha256(arquivo) + modelo`. Saída em `userData/cache/<hash>/<modelo>/`. Um acerto no
cache nunca chama o Python: medido em 2,3 s contra 15,8 s de uma separação real de 18 s
de áudio em CPU.

```
userData/
  cache/
    <sha256>/
      htdemucs/{vocals,drums,bass,other}.wav
  projects/
    <id>/session.json
           audio/<sha256>.wav
```

`demucs:separate` devolve `{ cached: true }` e pula o spawn quando a pasta existe.

### F3 — Modelos e stems extras — **6s é o padrão**

- `htdemucs_6s` é o modelo padrão: 6 stems (`piano` e `guitar` além dos quatro). O mapa
  de cores em `src/lib/project.ts` (`slotForStem`) já tem as duas entradas.
- `htdemucs` (4 stems) e `htdemucs_ft` continuam no seletor para quando a velocidade
  importa mais que o piano.
- `--shifts`, `--overlap` e `--float32` devem virar opções avançadas na folha.
- O `htdemucs_6s` alucina piano/guitarra em material que não tem nenhum dos dois; a UI
  deve sugerir mutar essas linhas quando o RMS delas ficar abaixo de −40 dBFS.

### F4 — GPU

CPU leva minutos. Detectar e oferecer:

| Plataforma | Backend | Checagem |
|---|---|---|
| Linux NVIDIA | CUDA | `torch.cuda.is_available()` |
| Windows NVIDIA | CUDA | idem |
| Windows AMD/Intel | DirectML | `torch_directml` instalado |
| Linux AMD | ROCm | build específico do torch |

`demucs:check` deve devolver `{ device: 'cuda'|'mps'|'cpu' }` e a folha mostrar
"CPU — cerca de 2× a duração da música" ou "GPU — cerca de 40 s".

### F5 — Análise da faixa

Um job Python curto (`librosa`/`essentia`) devolvendo `{ bpm, key, beats[] }`.
O resultado popula `project.bpm` e o grid da timeline, e permite o snap por compasso
que hoje assume BPM fixo.

### F6 — Exportação

`OfflineAudioContext` no renderer já basta para o mixdown (soma das faixas respeitando
mute/solo/gain/pan), mas o arquivo precisa do processo principal:

- `export:mixdown({ wav: Float32Array[] })` → escreve WAV com `ffmpeg` ou no Node;
- opcional MP3/FLAC via `ffmpeg -i in.wav out.mp3`;
- exportar stems individuais em lote.

### F7 — Persistência real de sessão

O `project:save` atual grava só metadados; os `AudioBuffer`s vivem em memória. Falta:

1. no save, copiar cada buffer para `projects/<id>/audio/<sha>.wav`;
2. no open, reler e redescodificar (ou usar `decodeAudioData` de novo);
3. gravar `session.json` com tracks, clips, loop, bpm, versão do schema.

Formato sugerido:

```json
{
  "schema": 1,
  "name": "Nada a Perder — ensaio",
  "bpm": 128, "beatsPerBar": 4,
  "loop": { "enabled": true, "start": 0, "end": 8 },
  "tracks": [
    { "id": "trk_1", "name": "Vocal", "color": 0, "volume": 0.78, "pan": 0,
      "mute": false, "solo": false, "source": "demucs",
      "clips": [{ "file": "audio/ab12….wav", "start": 0, "offset": 0, "duration": 15, "take": 1 }] }
  ]
}
```

### F8 — Sidecar empacotado

Distribuir Python é o maior atrito. Dois caminhos:

- **PyInstaller**: congelar um binário `linha-demucs` (torch é grande: ~1,5 GB com CUDA,
  ~400 MB em CPU) e colocá-lo em `resources/`. `demucs:check` passa a procurar primeiro
  `resources/linha-demucs --version`.
- **Instalação guiada**: manter `pip install demucs` e um botão "instalar agora" que roda
  `pip install --user demucs` com progresso. Simples, mas exige Python no PATH.

Recomendação: **F8 só depois de F1–F4**, e com o binário em download separado (o
instalador base fica leve).

### F9 — Ponte HTTP opcional (modo web)

Para rodar o mesmo front no navegador (sem Electron), um servidor local mínimo:

```
POST /separate  { path }  -> { jobId }
GET  /jobs/:id            -> { status, percent, stems[] }
GET  /file/:hash          -> audio bytes
```

Reaproveita `jobs.cjs`. Não é necessário para a versão desktop; existe só para
desenvolvimento e para um eventual "Linha Web".

## 4. Segurança e limites

- **Nunca** montar comando por string: sempre `spawn(cmd, args[])` (já é o caso).
- Validar que o caminho vem de um diálogo do próprio app ou de `fs:read` autorizado.
- Limite de política: arquivos > 20 min devem avisar antes ("~40 min de CPU").
- Timeout padrão de 30 min por job, com kill e mensagem clara.
- Modelos Demucs são MIT; o áudio do usuário não sai da máquina — isso deve estar escrito
  na folha de separação, não escondido.
- Nunca executar `pip install` silenciosamente.

## 5. Testes

| Nível | O que testar |
|---|---|
| unit (vitest) | `projectDuration`, `slotForStem`, snap de clipe, mapeamento de dB |
| integração | `demucs:check` com/sem Python; job cancelado mata o processo |
| e2e (playwright-electron) | importar 4 WAVs → play → loop → gravar → exportar |
| manual em áudio | latência de gravação (offset medido), vazamento entre stems |

## 6. Ordem sugerida

1. **F2** cache + **F1** fila (destrava o uso repetido)
2. **F7** persistência (destrava sessões)
3. **F5** BPM/key (destrava o grid musical)
4. **F3/F4** modelos e GPU (destrava qualidade e tempo)
5. **F6** export
6. **F8** sidecar empacotado
7. **F9** ponte web, só se houver demanda
