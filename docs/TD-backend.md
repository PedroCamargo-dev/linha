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

### F3 — Modelos e stems extras — **catálogo + receita em dois estágios**

O motor hoje (`electron/separator.cjs`) fala dois backends atrás de um id só:

```
demucs:htdemucs_6s                                  -> CLI do demucs
as:MDX23C-DrumSep-aufr33-jarredou.ckpt              -> runner.py + audio-separator
```

Uma **receita** é um encadeamento: `banda completa` = `demucs:htdemucs_6s`, depois
`as:MDX23C-DrumSep` em cima do stem `drums`. O segundo estágio recebe os **bytes** do
primeiro via `sep:runBytes`, então nenhum arquivo intermediário precisa existir no disco
do usuário.

Medido nesta máquina (CPU, trecho de 24 s de uma música real):

| Estágio | Modelo | Tempo |
|---|---|---|
| 1 | `htdemucs_6s` | ~28 s |
| 2 | `MDX23C-DrumSep` | ~70 s |
| — | do cache | 2–3 s |

Resultado: 11 canais reais (5 stems + 6 peças de bateria), mais o arquivo de origem.

#### Back-vocal: o que funciona e o que não funciona

Medido em duas músicas com vocal de apoio (30 s cada):

| Caminho | Resultado |
|---|---|
| `htdemucs_6s` no mix → vocal → **karaokê MDX** no vocal | lead intacto, "resto" a −21 dB: **não funciona** |
| **UVR-BVE-4B** na mixagem original | camada de apoio a −7…−10 dB do lead, r≈0,44 com o vocal: **funciona** |

O BVE é o caminho adotado pela receita “Voz separada”. Custo: ~2× a duração em CPU (60 s
para 30 s de áudio).

#### O que não existe em open source

Consultado o registro do `audio-separator` 0.48 (132 modelos): só **5** têm mais de 2
stems, e o teto é 6. Não há `synth`, `keys`, `lead guitar`, `rhythm guitar` nem
`backing vocals` como stem — nenhum modelo do registro declara essas saídas. O Moises
faz esses cortes com modelo proprietário treinado em multitracks licenciados.

O caminho para chegar perto é composição: **re-separar um canal** com um modelo 2-stem.
A UI já expõe isso (`4 · re-separar um canal`). Um modelo de 8 stems de verdade
(CP-JKU MSR, BS-RoFormer com 8 cabeças) existe como pesquisa, precisa de GPU e não é pip.

### F3.1 — Modelos e stems extras — **6s é o padrão**

- `htdemucs_6s` é o modelo padrão: 6 stems (`piano` e `guitar` além dos quatro). O mapa
  de cores em `src/lib/project.ts` (`slotForStem`) já tem as duas entradas.
- `htdemucs` (4 stems) e `htdemucs_ft` continuam no seletor para quando a velocidade
  importa mais que o piano.
- `--shifts`, `--overlap` e `--float32` devem virar opções avançadas na folha.
- O `htdemucs_6s` alucina piano/guitarra em material que não tem nenhum dos dois; a UI
  deve sugerir mutar essas linhas quando o RMS delas ficar abaixo de −40 dBFS.

### F3.2 — Catálogo remoto

O catálogo vive em `src/lib/models.ts`, escrito à mão com os ids verificados. O próximo
passo é ler o `models.json` do `audio-separator` (que já está instalado) e montar a lista
em tempo de execução: `python -c "from audio_separator.separator import Separator;
print(Separator().list_supported_model_files())"` devolve 132 modelos com `stems` e
métricas, o suficiente para a UI mostrar “o que este modelo produz” antes de rodar.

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

### F6 — Exportação — **implementado (WAV)**

`OfflineAudioContext` no renderer, mesmo grafo de ganho/pan/mute/solo do motor, WAV 16-bit
na taxa do contexto. Falta MP3/FLAC e exportar stems em lote.

### F6.1 — Especificação original

`OfflineAudioContext` no renderer já basta para o mixdown (soma das faixas respeitando
mute/solo/gain/pan), mas o arquivo precisa do processo principal:

- `export:mixdown({ wav: Float32Array[] })` → escreve WAV com `ffmpeg` ou no Node;
- opcional MP3/FLAC via `ffmpeg -i in.wav out.mp3`;
- exportar stems individuais em lote.

### F7 — Persistência real de sessão — **implementado**

`.linha` (JSON) + `<nome>.audio/` com os WAVs, deduplicados por sha1. O que ainda falta:
salvar em FLAC (hoje WAV, ~46 MB por minuto por canal estéreo) e escritor atômico com
backup antes de sobrescrever.

### F7.1 — Especificação original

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

### F7.5 — Instalação do audio-separator

`pip install audio-separator` falha em máquinas sem o pacote `-devel` do Python, porque
`diffq` compila C. Duas saídas:

1. documentar `sudo dnf install python3.12-devel` (é o que o README faz hoje);
2. embarcar o motor no sidecar do F8, sem depender do Python do sistema.

Enquanto isso, o app **detecta e degrada**: sem `audio-separator`, a receita “Banda
completa” fica desabilitada com a explicação na folha, e as outras continuam.

### F35 — Item 2 (plugins) — **adiado por decisão do usuário**

Registrado em 28/11: o usuário pediu para anotar e **não** implementar agora. Não é um item
dropado; é adiado. O que falta, quando for retomado:

1. processo host nativo (C++/JUCE) carregando VST3 (e depois CLAP/AU no Mac), com o áudio
   atravessando por SharedArrayBuffer/IPC em blocos;
2. editor de parâmetros genérico no renderer (o editor do plugin não roda no Chromium);
3. PDC: cada plugin informa atraso e o motor desloca o material por amostras;
4. isolamento: se o host morrer, o app continua e oferece recarregar o plugin.

Nada disso é alcançável só com Web Audio; o README declara o limite e o fluxo alternativo
(exportar stems, processar fora, reimportar).

### F34 — Contador de falhas de áudio — **implementado**

O Chromium não expõe underrun, mas expõe o relógio de áudio. `GlitchMonitor` amostra
`performance.now()` e `ctx.currentTime` a cada 250 ms e conta episódios em que o relógio de
áudio ficou mais de 25 ms atrás do tempo de parede — que é o que um dropout provoca. O rodapé
mostra "sem falhas" ou o número, e `__health.report()` devolve `{glitches, maxLagMs, seconds,
perMinute}`.

Medido com o projeto sintético, 8 s por caso, página recarregada entre eles: 50 faixas →
**0 falhas**; 200 faixas → **0 falhas** (repetido, 0 nas duas); 500 faixas → **27 falhas**,
209/min, atraso máximo 146 ms. Isso dá ao item 1 um número verificável independente do backend
de áudio.

Falta: contador dentro do worklet (mais preciso que amostrar na thread principal), histórico
por sessão e um alerta quando passar de um limite.

### F33 — 5.1 discreto — **implementado**

`channelGroups` descreve o layout por canal em vez de pares genéricos: 5.1 segue a ordem WAV
(FL, FR, FC, LFE, Ls, Rs), com centro e LFE como canais mono que passam direto e apenas os
dois pares (frente e surrounds) passando por panner — cada um com o seu pan. O peso de
loudness já era `[1,1,1,0,1.41,1.41]`, então o LFE não conta.

Medido num arquivo de 6 canais com um tom por canal: canal 1 = 200 Hz, 2 = 300, 3 = 400,
4 (LFE) = 500, 5 = 600, 6 = 700 Hz, todos com RMS 0,2119 — o mapeamento é 1:1. Com o pan dos
surrounds em −1, o canal 5 soma 600+700 Hz (RMS 0,2996) e o canal 6 fica **zero**. Removendo o
tom do LFE, a loudness integrada não muda (−6,4968 LUFS nos dois casos), provando o peso zero.

Falta: pan dedicado por canal (hoje centro/LFE não têm pan, o que é o padrão), downmix 5.1→estéreo
com coeficientes escolhidos e um medidor por canal.

### F32 — Envios por par — **implementado**

`Send.toPair` escolhe o par do destino largo que recebe o envio. No motor e no render, quando
o destino tem mais de 2 canais e o par é > 0, o caminho é `ChannelSplitter(2)` do sinal de
origem → `ChannelMerger(N)` do destino, alimentando só `2·par` e `2·par+1`; o `sendPairOf`
limita o índice ao último par existente. O seletor aparece na linha do envio quando o destino
é largo, e o campo persiste no `.linha`.

Medido com um tom de 330 Hz num canal 4.0 alimentado só por envio pré-fader (origem muda):

| `toPair` | canal 1 | canal 2 | canal 3 | canal 4 |
|---|---|---|---|---|
| 1 (trás) | 0,0000 RMS | 0,0000 | **0,2826 (330 Hz)** | **0,2826** |
| 0 (frente) | **0,2826 (330 Hz)** | **0,2826** | 0,0000 | 0,0000 |

Ou seja: o par pedido recebe o sinal, o outro par fica em silêncio absoluto. Na UI, o envio
Bateria → Baixo 4.0 mostra `frente/trás`; escolhendo trás, o projeto passa a ter
`{"toPair":1}` e reabrir a sessão devolve o mesmo valor.

Falta: envio de mais de um par de uma vez, envio a partir de um par específico da origem e
ganho por par.

### F31 — True peak e LRA — **implementado**

`truePeakDb` interpola 4× com um sinc janelado polifásico (15 taps, comprimento ímpar para a
fase 0 ser exatamente a amostra) e devolve dBTP; `loudnessRange` monta a loudness de curto
prazo (janela de 3 s = 30 blocos de 400 ms com salto de 100 ms), aplica os gates −70 e −20 LU
e tira os percentis 10/95. `analyzeLoudness` junta integrado, LRA e TP, e o relatório de
exportação passou a mostrar os três.

Medido contra `ffmpeg -af ebur128=peak=true` no mesmo arquivo:

| arquivo | nosso I | ffmpeg I | nosso TP | ffmpeg TPK | nosso LRA | ffmpeg LRA |
|---|---|---|---|---|---|---|
| demo 0–8 s | −15,92 | −15,9 | −3,38 | −3,3 | 0,86 | 0,8 |
| seno fs/4, 45°, A=0,9 | 2,43 | 2,4 | −0,91 | −0,9 | 0,00 | 0,0 |
| 10 s a −20 dBFS + 10 s a −40 | −20,06 | −20,1 | −20,0 | −20,0 | **20,00** | **20,0** |

O caso fs/4 com fase de 45° é o teste de verdade do oversampling: o pico das amostras é
−3,92 dBFS e o true peak real é −0,92 dBTP; a medição devolveu −0,91. A primeira versão usava
15→16 taps (par), o que embutia meio sample de atraso e **perdia** justamente o pico
inter-amostra (dava −1,60); TAPS ímpar corrigiu.

Falta: true peak com mais taps para material acima de 20 kHz, LRA por canal e relatório no
arquivo (sidecar) em vez de só no toast.

### F30 — Perfil de atalhos/tema por projeto — **implementado**

Uma sessão pode trazer o seu próprio `keymap.json`/`theme.json` numa pasta irmã
`<nome>.profile/`. `settings:loadFor(path)` devolve o global com o perfil por cima e diz de
onde veio (`scope: 'project'`), `settings:saveFor(path, {keymap, theme})` grava no perfil
(atomicamente), e `settings:saveKeymap(keymap, sessionPath)` escreve no perfil quando o
usuário marca "neste projeto". `applySessionFile` passou a carregar o perfil ao abrir.

Medido: sessão A com "dividir" em **J**, sessão B com "dividir" em **U** (arquivos
`/tmp/projA.profile/keymap.json` e `/tmp/projB.profile/keymap.json`). Reabrindo A, o painel
mostra J e **J divide o clipe (1 → 2)** enquanto U não faz nada; reabrindo B, mostra U, J não
faz nada e **U divide (1 → 2)**. O `keymap.json` global continuou com `"split": "s"` em todo o
processo.

Falta: botão para apagar o perfil do projeto, exportar/importar perfis e perfil de tema na
mesma caixa de diálogo.

### F29 — Dither com noise shaping — **implementado**

`WavDither` ganhou `shaped`: o mesmo TPDF de 1 LSB, mas o erro total do quantizador
(dither incluído) realimenta por `1 − z⁻¹` antes de arredondar. O padrão continua `tpdf`.

Medido num WAV 16-bit de silêncio (ruído puro de quantização, 4 s):

| banda | tpdf | shaped | diferença |
|---|---|---|---|
| 50–500 Hz | 48,0 dB | 20,3 dB | **−27,7 dB** |
| 500–2k | 52,0 | 36,6 | −15,3 |
| 2k–4k | 54,3 | 46,3 | −8,0 |
| 4k–8k | 56,8 | 54,5 | −2,2 |
| 8k–12k | 57,1 | 58,8 | +1,7 |
| 12k–20k | 60,2 | 64,9 | **+4,7 dB** |

RMS: 0,501 LSB (tpdf) contra 0,708 LSB (shaped) — **1,41×**, que é exatamente o `√2` previsto
para `1 − z⁻¹` (dobra a potência do ruído). Correlação lag-1: +0,003 (branco) contra **−0,498**
(previsto −0,5). Num tom de −60 dBFS: shaped baixa a banda <4 kHz em −10,9 dB e sobe a >12 kHz
em +5,2 dB, com RMS 0,925 contra 0,780 LSB do tpdf.

Os testes cobrem decodificação, determinismo por seed, 24 bits e as duas assinaturas
(lag-1 negativo e razão de RMS entre 1,2× e 1,7×).

Falta: shaping de ordem superior com coeficientes psychoacoustic (SoX `-S`), true peak com
oversampling e dither por canal independente (hoje o PRNG é um só).

### F28 — Loudness LUFS e normalização — **implementado**

`src/lib/loudness.ts` implementa BS.1770: os dois biquads do K-weighting calculados para
qualquer taxa (shelf + high-pass de 38 Hz), blocos de 400 ms com salto de 100 ms, gate
absoluto em −70 LUFS e relativo 10 LU abaixo, pesos de canal da tabela 5.1 (LFE = 0).
`normalizeBuffer` mede, calcula o ganho para o alvo, limita pelo teto de −0,3 dBFS e devolve
`{measured, gainDb, appliedDb, achieved, limited}`.

Medido no trecho 1–9 s do demo: a mixagem sem normalizar fica em **−15,9 LUFS** pela nossa
conta e **−15,9 LUFS** no `ebur128` do ffmpeg. Normalizando para −23, o relatório diz
`−15,9 → −23,0 (ganho −7,1 dB)` e o ffmpeg mede **−23,0 LUFS** no arquivo; para −14 o ganho é
**+1,9 dB** e o arquivo mede **−14,0 LUFS**. O pico depois da normalização para −14 ficou em
−1,6 dBFS, abaixo do teto.

O teste unitário trava a referência: um tom de 1 kHz a −20 dBFS (mono) tem que dar −23,0 LUFS,
que é exatamente o que o `ebur128` do ffmpeg reporta para o mesmo arquivo; também cobre +3 LU
ao duplicar em estéreo, +6 LU ao subir 6 dB, gate de cauda, LFE ignorado e o limite de teto.

Falta: loudness range (LRA), true peak com oversampling, normalização por álbum (ganho comum
a vários stems) e medição em tempo real na saída.

### F27 — MP3 e OGG — **implementado (com fallback explícito)**

`audiofx.encode` cobre `flac`, `mp3` (`libmp3lame -b:a 320k`) e `ogg` (`libvorbis -q:a 6`),
com `audiofx.encoders()` lendo `ffmpeg -encoders` uma vez e cacheando. Se o encoder pedido não
existe, a resposta é um erro legível com o nome do encoder — e o menu desabilita a opção. O
`run()` passou a capturar **stdout** também: a lista de encoders vem no stdout, então a
primeira versão dizia "sem encoder" para tudo.

Medido (trecho 1–3 s do demo, fonte WAV 16-bit + TPDF): MP3 320k sai com `codec_name=mp3`,
48 kHz, 2 canais, 2,020 s, 320 kbps, 83 564 bytes; OGG com `codec_name=vorbis`, 48 kHz,
2 canais, 2,020 s, 192 kbps, 37 897 bytes (contra 387 884 do WAV). Decodificando de volta e
alinhando: **0 amostras de atraso**, mesma contagem (96 960 frames), **SNR 27,5 dB** e
correlação **0,9991** nos dois. Pedir um encoder inexistente devolve
`encoder "libmp3lame_ausente" não está disponível neste ffmpeg — exporte WAV/FLAC…`.

Falta: bitrate/qualidade configurável na UI, Ogg Opus e normalização LUFS antes de codificar.

### F26 — Capacidade e thread de áudio — **medido, com uma correção real**

Projeto sintético (`__perf` no modo dev): clipes de 8 s compartilhando um buffer, N faixas × 2
clipes. Medido: 100 faixas → sync 5,7 ms, play 9 ms, relógio 1,000×; 200 faixas → 12,6 ms,
16,7 ms, 1,000×, render offline 4 s em 0,92 s (4,3×); 500 faixas → 35,8 ms, 43 ms, **0,606×**
(limite da máquina); 50 faixas com compressor → 8,6 ms, 4,5 ms, 1,000×. `baseLatency` 10,7 ms,
`outputLatency` 32 ms.

A medição achou um problema de verdade: o compressor era instanciado em **toda** faixa, mesmo
desligado, então 200 worklets ociosos consumiam a thread de áudio (0,29× do tempo real). Agora
o worklet só entra quando `compressor.enabled`, e o grafo da faixa é remontado ao ligar/desligar.
Resultado: 0,29× → 1,00× com 200 faixas. O render offline tinha o mesmo custo e caiu de 8,6 s
para 0,92 s (4 s de áudio, 200 faixas).

Auditoria de alocação automatizada (`src/audio/worklet.test.ts`): extrai o corpo de `process()`
dos dois worklets e falha se aparecer `new`, `[]`, `{}`, `.map`, `.filter`, `.slice`, `.push`,
`Array.from`, `JSON.` ou `Object.`. O medidor do compressor passou a reutilizar um único objeto
de mensagem. O capturador aloca só no `flush`.

Falta: ASIO/JACK (limite da arquitetura), contador de underruns do Chromium (não exposto),
teste com 200 faixas *tocando áudio distinto* (aqui todas compartilham o mesmo buffer) e perfil
de CPU por nó.

### F25 — Multicanal por faixa — **implementado (1/2/4/6)**

`Track.channels` + `Track.pans` (um pan por par) e `Clip.channel` (índice de destino). Acima de
2 canais o grafo vira: fontes → `ChannelMerger(N)` → pré → gate → fader → `ChannelSplitter(N)`
→ por par um `ChannelMerger(2)` + `StereoPanner` → `ChannelMerger(N)` final → downmix de
monitoração. O compressor fica fora (worklet é estéreo). O render usa o mesmo desenho e um
`OfflineAudioContext(N)`, e o WAV passou a escrever até 8 canais.

Medido: faixa 4.0 com quatro clipes (um tom por canal) → WAV de 4 canais, 220/330/440/550 Hz
em cada canal, RMS 0,2473 nos quatro; com `pans = [0, -1]` o canal 4 fica **zero** e o canal 3
soma os dois tons (RMS 0,3496, pico 0,689 ≈ 2×0,35). O pan por par, o canal do clipe e a
contagem de canais persistem no `.linha` (reabrir devolveu `{channels:4, pans:[0,-0.6],
clipChannel:2}`).

Falta: layout 5.1 discreto (center/LFE), envios por par (`Send.toPair`), medidor por canal e
downmix com coeficientes escolhidos em vez do padrão do navegador.

### F24 — Gravação de MIDI por entrada — **implementado**

`navigator.requestMIDIAccess` com a permissão `midi` concedida no processo principal
(`setPermissionRequestHandler`), handlers em todas as entradas e re-ataque no `statechange`.
O evento é convertido para a timeline pelo **timeStamp** (mesma origem de `performance.now`)
via `ctx.currentTime + (e.timeStamp - performance.now())/1000` e `engine.positionAt`, então a
nota cai onde foi tocada, não onde o handler acordou.

`MidiRecorder` (`src/lib/midiRecorder.ts`, 8 testes) pareia note-on/note-off, re-dispara a
mesma altura em vez de sobrescrever, fecha o que ficou preso no fim e garante duração mínima.
O take entra no clipe aberto por um único `commit` (undo desfaz tudo), com quantização opcional
por `quantizeNotes` na grade do tempo map.

Medido: notas injetadas em 1,0 s e 2,0 s viraram `{p:60,s:1.000,d:0.500,v:0.787}` e
`{p:64,s:2.000,d:0.250,v:0.630}`; uma nota sem posição explícita foi carimbada em 0,441 s
(posição do playhead no evento) com duração 0,301 s; `Ctrl+Z` levou o clipe de 3 notas para 0
e o refazer trouxe de volta; com quantização ligada, 2,03 s virou **1,875 s** (batida de
0,469 s), e parar pelo `Espaço` fixou o take. Web MIDI lista os dispositivos reais da máquina
("Midi Through Port-0", "Matribox II PRO MIDI 1") e o botão mostra `MIDI in · 2`.

Falta: monitoração da entrada pelo sintetizador, gravação em loop, captura de CC/pitch bend e
filtro por canal MIDI (hoje todas as entradas, todos os canais).

### F23 — Export de trecho e FLAC — **implementado**

`renderProject` aceita `range{from,to}`: o áudio é agendado com `fromPos = from` e
`atTime = 0`, o MIDI é recortado à janela e a automação é deslocada (`applyAutomation` ganhou
o parâmetro `from`). `exportRangeOf` decide entre música inteira, loop e punch (com fallback
quando o range está desligado). FLAC é gerado por `audiofx.encode` (ffmpeg `-c:a flac`), com a
extensão certa no diálogo e nos stems.

Medido: mix inteira = 729 600 frames (15,20 s); trecho 1–3 s = 96 960 frames (2,020 s, sendo
2,000 s de áudio + 20 ms de cauda) e o corpo é idêntico à mix inteira na janela 1–3 s **a menos
de 1 LSB de 24 bits**, com a cauda em zero; trecho 5–5,5 s = 0,520 s. Loop 2–4 s exportado
pelo menu ("só o loop") = 2,020 s e bate com a mix em 2–4 s no mesmo 1 LSB. FLAC: 24 bits,
48 kHz, 2,020 s, 187 774 bytes contra 581 804 do WAV (~32%), e ao decodificar de volta é
**bit-idêntico** ao WAV de origem (0 amostras diferentes em 96 960 × 2).

Falta: MP3/OGG (dependem de encoder disponível), normalização LUFS e noise shaping no dither.

### F22 — Editor gráfico de atalhos — **implementado**

O painel de atalhos virou editor: cada linha é um botão que entra em modo de captura e
escuta o `keydown` em fase de captura (para a tecla não disparar a ação enquanto é gravada).
`assignBinding` recusa uma tecla já usada e devolve qual ação a ocupa; `keymapConflicts`
detecta duplicatas vindas de um arquivo editado à mão. `settings:saveKeymap` grava o JSON de
forma atômica (tmp + rename). Esc cancela, "Restaurar padrão" reescreve os padrões.

Medido: "dividir" reatribuído para **J** → painel mostra J, `keymap.json` fica `"split": "j"`,
e apertar J divide o clipe (1 → 2). Tentar dar **J** a "gravar" é recusado com
`J já é "dividir o clipe no playhead"` e o arquivo continua com `"split": "j"`. Esc cancela a
captura. "Recarregar" relê o disco e mantém J. "Restaurar padrão" volta para `"s"`. Um
arquivo com `duplicate: "s"` faz o painel mostrar `conflito no arquivo: S`.

Falta: captura de combinações com mouse, perfis por projeto e remapeamento das ações de
script.

### F21 — Fades configuráveis por clipe — **implementado**

`Clip.fadeIn`/`fadeOut` em segundos, limitados a metade da duração. `src/lib/fade.ts` expõe
`fadeLengths` (valor explícito > XFADE no comp > 4 ms de de-click) e `fadeGainAt`, o
envelope que `scheduleAudioClip` escreve no `GainNode` — inclusive quando a reprodução
começa no meio do fade, caso em que o ganho inicial é calculado, não zerado.

Medido num buffer constante de 0,5 exportado em 32f: com fade de 200 ms o áudio vale
0,0625 em 25 ms, 0,125 em 50 ms, 0,25 em 100 ms e 0,5 em 200 ms; o ajuste linear da rampa
dá desvio máximo **0,0** amostra. Com 50% (100 ms) o valor em 50 ms é 0,25; com 200%
(400 ms) é 0,0625 e 0,25 em 200 ms. O fade de saída de 400 ms desce a 0,25 em 1,8 s e
0,0625 em 1,95 s. Sem fade configurado o sinal é plano (0,5) após o de-click de 0,5 ms.

Alças no clipe mudam o campo (arrasto de 34 px = 1 s), `Ctrl+Z` desfaz um arrasto por vez e
o `.linha` guarda os valores.

Falta: curvas de fade (logarítmica/exponencial), fade entre clipes vizinhos por seleção e
edição numérica do tempo de fade.

### F20 — Lanes de CC e velocity — **implementado**

`Clip.cc[{controller, points[{time,value}]}]` para CC1 (modulação do filtro), CC7 (volume)
e CC11 (expressão). `src/lib/midi.ts` ganhou `ccValueAt` (interpolação linear com retenção
nas pontas), `ccGainAt` (produto de 7 e 11), `ccCutoff` (1 abre o filtro) e `ccGainCurve`,
que converte as mudanças de CC **dentro da nota** em rampas de envelope em tempo de
contexto. `scheduleNote` aceita essa curva e um corte alternativo, então o motor ao vivo e
o render offline usam exatamente o mesmo caminho.

No piano roll há uma lane inferior com abas VEL/CC1/CC7/CC11; a de velocity tem uma barra
por nota (arrasto vertical, ou `Alt` + arrasto na própria nota), a de CC desenha a
polilinha e permite criar/mover/apagar pontos. Tudo passa pelo `commit`, então `Ctrl+Z`
desfaz, e as lanes vão para o `.linha`.

Medido: CC7 de 127 em 0 s para 10 em 4,22 s — no render offline a primeira nota fica em
−22,36 dB e a segunda em −32,88 dB (−10,5 dB de diferença), enquanto sem CC as duas ficam
em −21,26 dB; CC11 fixo em 40/127 derruba as duas para −31,29 dB (20·log(40/127) = −10,0 dB).
Ao vivo o agendador registra ganho 1,0 na primeira nota e 0,386 na segunda. Velocity por
arrasto: 0,8 → 0,27. Salvar e reabrir preserva as lanes; `Ctrl+Z` remove o último ponto.

Falta: gravação de CC por entrada, curvas por seleção, histerese/thinning e automação de CC
por lane em vários clipes.

### F19 — Tom e time-stretch por clipe — **implementado**

`Clip.pitch` (semitons) e `Clip.stretch` (fator de duração). `electron/audiofx.cjs` ganhou
`transform()`: Rubber Band (`pitch=2^(n/12)`, `tempo=1/stretch`) com plano B
`asetrate → aresample → atempo` encadeado, cache em disco por hash dos bytes + parâmetros
(salgado com versão, para uma mudança de algoritmo não servir arquivo velho).

Onde o ffmpeg devolve alguns milissegundos a menos, `fitFrames` reescreve o RIFF com
exatamente `frames × stretch` de PCM — sem isso o clipe ficava 12 ms mais longo que o áudio
e o encaixe no compasso derrapava. A reescrita é chunk-aware (o ffmpeg emite `LIST/INFO`).

`Clip.offset/duration` vivem no buffer já esticado; `relengthClip` converte pelo buffer base
(5 testes), então esticar duas vezes não deriva. O `.linha` guarda o áudio base + parâmetros
e `applySessionFile` recria o processado ao abrir (medido: reabrir manteve 22,5 s e 195 Hz).

Medido com um tom de 2 s/440 Hz: +12 st → 881,11 Hz em 2,000 s; −12 st → 220,07 Hz em
2,000 s; 1,5× → 440,00 Hz em 3,000 s; +12 e 1,5× → 880,00 Hz em 3,000 s. No app: 12 cliques
seguidos em "tom +1" serializam e chegam a +12 (6,6 s); ×1,5 leva 15 s para 22,5 s; o stem
do baixo vai de 97,5 Hz para 195,0 Hz e de 15,15 s para 22,65 s, e continua assim depois de
salvar e reabrir.

Falta: transformação não destrutiva com waveform própria durante o arrasto, formantes
preservados como opção explícita, processamento em 32-bit e preview em tempo real.

### F18 — Sidechain — **implementado (compressor com detector externo)**

Web Audio não tem entrada lateral: `DynamicsCompressorNode` só mede o próprio sinal. A
solução foi um **AudioWorklet** (`src/lib/sidechain.ts`) com duas entradas — 0 = programa,
1 = detector —, seguidor de envelope com ataque/solta, computador de ganho por
limiar/razão e aplicação amostra a amostra. Nada é alocado dentro de `process`.

`Track.compressor{enabled,from,preFader,detGain,threshold,ratio,attack,release,makeup}`.
O nó do compressor fica sempre entre fader e pan (bypass = limiar 0/razão 1), então ligar e
desligar não muda a topologia nem quebra os envios. O detector vem de `pre` (pré-fader) ou
`input` (pós) da faixa escolhida. O worklet reporta a redução a cada 8 blocos, mostrada no
painel.

No render offline todo canal ganha cadeia mesmo quando não é audível — antes, uma fonte
muda (ou fora do solo) não existia no grafo e o "sidechain" virava autocompressão; o teste
pegou exatamente isso.

Medido (tom MIDI em 0.1489): com a fonte tocando, redução de **−26,7 dB** (mín.) / −21,5 dB
(média) e nível em 0.0215; com detector em silêncio (pós-fader, fader da fonte em 0),
redução **0,0 dB** e nível de volta a **0.1489** — ou seja, o compressor só reage ao detector
externo. Offline: −21,3 dB sem compressor, −36,8 dB com sidechain, −21,3 dB de novo com o
detector mudo; o trecho de silêncio do tom fica em silêncio nos dois casos (detector não
vaza para a saída). Configuração sobrevive a salvar e reabrir.

Falta: janela de lookahead, knee ajustável, gráfico de transferência, sidechain por envio
com ganho próprio e detector em vários canais.

### F17 — Render offline, formatos e dither — **implementado**

`src/lib/render.ts` monta o grafo num `OfflineAudioContext` (pré → gate → fader → pan →
master), com envios e a mesma guarda de ciclo, automação de volume/pan, e agendas áudio e
MIDI pelos módulos compartilhados com o motor (`lib/clip.ts`, `lib/synth.ts`, `lib/takes.ts`,
`lib/envelope.ts`) — o bounce usa o mesmo código do transporte, não uma cópia.

O refactor achou dois bugs reais no comping, agora corrigidos e cobertos por testes:
um take **mais baixo** nunca podia ser promovido numa região (era sombreado por inteiro), e
uma sobreposição **parcial** silenciava o take inteiro em vez de só o trecho coberto.

`src/lib/wav.ts` escreve 16/24 bit PCM e 32 bit float, com dither TPDF opcional (dois
uniformes somados = distribuição triangular, 1 LSB de largura, PRNG determinístico por seed).

Medido: 15,20 s → 0,12–0,16 s de render (arquivos 16/24/32f com 729 600 frames, pico
−3,42 dB e RMS −16,08 dB nos três); dither na cauda silenciosa dá apenas códigos {−1,0,1},
25 % das amostras mudadas, 0,5 LSB de RMS, enquanto sem dither é tudo zero; 32f x 24f
difere no máximo 2,2e−7. Paridade: automação 1→0,05 deu −17,6 dB (0–0,4 s) contra −35,2 dB
(2,6–3,0 s); envio pré-fader com fader em 0 manteve pico 0,431 e −19,2 dB, o mesmo envio
pós-fader ficou mudo; um stem só-MIDI tem −24 dB durante as notas e **zero** amostras depois.

Falta: MP3/FLAC/OGG (exigiria encoder nativo), dither com noise shaping, normalização por
LUFS e export de range (time selection).

### F16 — MIDI e piano roll — **implementado (mínimo tocável)**

`Clip.kind='midi'` com `notes[{pitch,start,duration,velocity}]` em tempo de clipe, e
`Track.instrument{wave,gain,attack,release,cutoff}`. O motor agenda as notas no mesmo
`scheduleWindow` do áudio: cada nota vira um oscilador com envelope de ataque/relase e um
low-pass, ligado no nó `pre` do canal, então ganho, pan, mute, solo, automação e envios
valem para o MIDI como para o áudio. Editar nota ou instrumento durante a reprodução
reagenda na hora.

Correção que o MIDI obrigou: a regra de takes empilhados sombreava qualquer clipe de take
menor que se sobrepusesse — agora só sombreia quem compartilha a passagem, então um clipe
MIDI convive com um take de áudio (e o comping continua mandando quando há região).

O piano roll (`src/components/PianoRoll.tsx`) usa a grade do tempo map: cria no clique,
move arrastando, redimensiona pela alça, apaga com clique direito, quantiza início ou
início+fim por `quantizeNotes` (`src/lib/midi.ts`, 9 testes).

Medido: movimento do mouse criou notas em 0 / 0.469 / 0.938 s (batida a 128 BPM); nota em
1.113 s quantizada para 0.938 s; agendamento `[{60,0,d 0.469},{64,0.469,0.469},{67,0.938,0.37}]`;
nível do canal só-MIDI 0.1053 → 0.105 → 0 ao fim das notas; arrasto mudou pitch 60→63 e
início 0→0.938; alça levou a duração 0.469→1.406; salvar e reabrir preserva notas e
instrumento; `Ctrl+Z` desfaz nota, arrasto e exclusão.

Falta: gravação de MIDI por entrada, lanes de CC, edição de velocity, seleção múltipla,
quantização com força (50–100%) e instrumentos além do oscilador.

### F15 — Tempo map — **implementado (andamento e compasso)**

`Project.tempoMap[{time,bpm,beatsPerBar}]`. O motor não agenda por batida (os clipes já estão
em segundos), mas tudo o que é musical consulta o mapa: `beatTicks` gera a grade e as batidas
do metrônomo, `snapStepAt` dá o passo de encaixe, `barsBeatsAt` alimenta o contador da
transporte. Cada marcador reinicia o compasso, então não há deriva de resto.

Medido: sessão a 128 BPM; marcador em 4 s levado a 60 BPM ⇒ batidas 0.469 s até 3.75 s e
1.000 s depois de 4 s; grade do primeiro trecho com compasso de 63.75 px e do segundo com
136 px; contador `1.1.1 → 3.1.2 → 4.1.1 → 5.1.1`. Com 96 BPM e 3/4 no mesmo ponto, os
compassos caem em 4 / 5.875 / 7.75 / 9.625 s. `tempoMap` sobrevive a salvar e reabrir.

Falta: andamento por seleção ("aplicar a320 marcador"), curva de aceleração/ritardando e
mudanças de fórmula quebradas (5/8, 7/8).

### F14 — Comping — **implementado (take ativo + regiões)**

`Track.comp[{from,to,clipId}]`. O motor resolve o dono de cada instante: a região, se houver,
senão o take de maior número. Só o dono é agendado, então takes empilhados não somam mais
(antes cinco takes tocavam juntos). Nas bordas cada trecho é estendido em 10 ms com fades
opostos — crossfade real, não corte.

Medido: takes 1–4 no loop 1–3 s; promover o take 2 em [2, 2.8] produz
`take2 1.99→2.81`, `take4 1→2.01`, `take4 2.79→2.977`; `Ctrl+Z` volta a um único segmento.

Falta: interface de faixas de take empilhadas (hoje os takes aparecem sobrepostos na mesma
lane) e promoção por seleção de trecho com o mouse.

### F13 — Atalhos e temas — **implementado (arquivos JSON)**

`userData/settings/keymap.json` mapeia ação → tecla; `theme.json` mapeia nome de variável →
valor CSS. O app cria os dois com os padrões, carrega no boot e aplica o tema como custom
properties no `:root`. O painel de atalhos renderiza as teclas efetivas. Medido: editar
`split: "j"` e reiniciar o processo → `j` divide, `s` não faz nada; `c1` trocado para
`#22cc88` aparece no CSS computado depois do reinício.

Falta: um editor gráfico de atalhos (hoje é arquivo) e validação de conflito entre teclas.

### F12 — Loop recording — **implementado (take por passada)**

Com `loop.enabled`, gravar entra em modo loop: o transporte começa no `loop.start`, a
captura é contínua e, ao parar, o buffer é fatiado em trechos do tamanho do loop. Cada
trecho vira um clipe com `start = loop.start` e offset próprio, e a numeração de take
continua a da faixa. Medido: loop 1–3 s, 9 s de gravação → **5 takes em 1.00 s** (4
completos de 2 s e o último parcial de 0.21 s).

Falta: mostrar cada take conforme a passada termina (hoje aparecem juntos ao parar) e
contagem regressiva de passada.

### F11 — Punch in/out — **implementado**

`Project.punch{enabled,in,out}`. Gravar com punch ligado reposiciona o transporte no `in`,
agenda a parada no `out` e corta o take na janela (o offset do buffer é ajustado para o
trecho que começa no `in`). O binário `currentFrame` do AudioWorklet vinha 0 nesta build;
a marcação de tempo passou a usar `currentTime`, com o tamanho do buffer como último
recurso — foi o que fez o take cair no lugar certo.

Falta: loop recording (vários takes por passada) e punch por seleção de vários trechos.

### F10 — Automação — **implementado (volume e pan)**

`Track.automation[{param, points[{time,value,curve}]}]`. O motor separou o mudo num nó
`gate`, então o fader é do envelope. Ao dar play, `scheduleAutomation` escreve
`setValueAtTime`/`linearRampToValueAtTime` no `GainNode` e no `StereoPanner`; ao parar,
`restoreStaticParams` devolve o valor do canal. Falta: curvas bezier, automação de
qualquer parâmetro (só volume e pan), e gravar automação movendo o fader.

### F9 — Roteamento — **implementado (envios)**

`Track.sends[{to, gain, preFader}]`. No motor cada faixa ganhou um nó `pre` antes do fader,
e os envios saem de `pre` (pré) ou do fader (pós) direto para o `pre` do destino. Um teste
de alcance recusa arestas que fechariam ciclo. Falta: envios multicanal, sidechain com
chave, e "receber de" (o inverso) na UI.

### F8 — Sidecar empacotado — **caminho pronto, binário não gerado**

`separator.cjs` procura `resources/linha-sep/linha-sep` (ou `.exe`) antes de qualquer
Python do sistema. Basta gerar o binário com PyInstaller e colocá-lo ali:

```bash
pyinstaller --onefile --name linha-sep --collect-all demucs runner.py
```

O binário fica grande (torch + CUDA ≈ 1,5 GB); a alternativa adotada agora é o
**instalador embutido** (`sep:install`): o app roda `pip install` com progresso e detecta
o resultado, sem exigir terminal.

### F8.1 — Sidecar empacotado (especificação)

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
