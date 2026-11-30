# Linha APK — design do v1

**Data:** 2026-11-29
**Status:** aguardando aprovação

## Intenção

Um APK Android funcional onde a pessoa escolhe um MP3 (ou WAV/FLAC/OGG), o
aparelho separa a música em **6 stems** — vocal, bateria, baixo, outros,
guitarra e piano — com o mesmo modelo Demucs do desktop, e ela ouve/mixa essas
stems ali mesmo. Sem servidor, sem conta, sem upload: a separação acontece no
telefone.

O desktop continua sendo o produto principal e não muda. O APK é a porta de
entrada móvel do Linha, com o escopo reduzido ao gesto que define o produto:
**a música entra, as seis linhas saem.**

## Objetivos

1. APK instalável em Android 8.0+ (API 26), assinado em debug para o v1.
2. Importar áudio pelo seletor do Android (SAF), copiando para o armazenamento
   privado do app.
3. Separar em 6 stems no aparelho com `htdemucs_6s` exportado para ONNX,
   usando overlap-add de 25%, progresso, cancelamento e serviço em primeiro
   plano.
4. Persistir sessões (fonte + 6 WAVs + metadados) e listar/reabrir/apagar.
5. Tocar as 6 stems em sincronia, com mute, solo, volume e pan por stem, e
   transporte play/pause/seek.
6. Exportar: compartilhar uma stem individual ou o mix renderizado (WAV) pela
   folha de compartilhamento do Android.
7. UI em português, na linguagem visual do Linha, adaptada a toque.

## Não-objetivos (v1)

- Timeline com clipes, edição, corte, fade, automação.
- Gravação de áudio, instrumentos virtuais, MIDI, efeitos, metrônomo.
- Compatibilidade com o formato de sessão do desktop (`.linha`).
- Separação em nuvem ou qualquer chamada de rede depois do download do modelo.
- iOS, tablet dedicado, paisagem obrigatória.
- Reprodução em segundo plano depois que o app é encerrado.

## Anti-objetivos

- Separação simulada, demo ou "fake". O resultado tem de ser o Demucs de
  verdade, com qualidade comparável à do desktop.
- Subir o áudio do usuário para terceiros.
- Embutir o modelo de 258 MB no APK; ele é baixado uma vez, sob consentimento.
- Quebrar ou reescrever o app desktop para acomodar o mobile.

## Restrições

- Electron não existe no Android. A ponte nativa vira Capacitor + plugins.
- O grafo ONNX tem forma fixa: entrada `mix` `(1, 2, 343980)` float32 a
  44,1 kHz; saída `stems` `(1, 6, 2, 343980)` na ordem
  `[drums, bass, other, vocals, guitar, piano]`.
- Segmento de 7,8 s, sobreposição de 25% (85.995 amostras), stride de 257.985.
- Memória de inferência: ~1,1 GB. O app precisa avisar em aparelhos com pouca
  RAM, decodificar e reamostrar em disco e escrever as stems em streaming, sem
  segurar a música nem as seis stems na memória.
- Modelo: 258 MB fp32 ou 136 MB `fp16weights` (mesma RAM e latência). O v1 usa
  o `fp16weights`.
- Download do modelo exige internet uma vez; depois o app é offline.
- Web Audio dentro do WebView serve para reprodução e mix; latência de
  gravação não é requisito do v1.
- Build local exige JDK 21 + Android SDK 36 (a máquina hoje tem só Java 25).
- O app é non-commercial; o modelo ONNX é MIT e precisa de atribuição na tela
  "Sobre".

## Decisões de produto (2026-11-29)

1. **Piso de aparelho.** Alvo: 6 GB de RAM ou mais. Em aparelhos de 4 GB o app
   abre com aviso explícito de que a separação pode falhar por memória; abaixo
   de 4 GB a separação é bloqueada com explicação (importar e ouvir continua
   permitido). Critério de viabilidade: **música de 3 minutos separada em até
   ~5 minutos** no aparelho alvo. O aparelho físico do usuário será confirmado
   na validação; a tela "Diagnóstico" registra RAM, threads e segundos/chunk.
2. **Duração máxima.** Teto de **10 minutos por música**, com mensagem clara
   acima disso. Pré-checagem de disco antes de importar e antes de separar
   (fórmula abaixo). A home mostra o espaço usado pelas sessões e permite
   apagar. Cada 3 min ≈ 190 MB em stems; 10 min ≈ 630 MB.
3. **Segundo plano.** A separação continua com a tela apagada ou o app em
   segundo plano (foreground service + wakelock + notificação). Se o Android
   matar o processo, a sessão falha de forma limpa na próxima abertura e os
   arquivos parciais são apagados — **sem retomar do meio no v1**. O download
   do modelo roda só em primeiro plano, com arquivo `.part` e retomada por
   `Range`.

## Abordagens consideradas

**A. Casca Capacitor + UI mobile própria + plugin nativo ONNX (escolhida).**
Reaproveita o React, os tokens e as bibliotecas de áudio; a separação roda em
Kotlin com ONNX Runtime. Offline de verdade, sem servidor. Custo: UI mobile
nova e o plugin de inferência. É o único caminho que entrega o objetivo
"APK que separa 6 stems" sem infraestrutura externa.

**B. App nativo em Kotlin/Compose + Oboe + ONNX.** Melhor latência e sensação
nativa, mas reescrever timeline, mixer, projeto e motor de áudio leva meses.
Só se justifica se o celular virar o produto principal. Rejeitada para o v1.

**C. Casca Capacitor + separação em servidor.** Sai mais rápido e a qualidade
é a mesma, mas exige hospedagem, internet e custo por uso, e quebra o
princípio "offline para sempre". Fica como plano B atrás da mesma interface
`Separator` se a inferência local se mostrar inviável em aparelhos reais.

## Arquitetura

```
┌──────────────────────────────────────────────────────────┐
│ APK Android (Capacitor)                                  │
│                                                          │
│ WebView — mobile/ (React + Vite, entrada própria)        │
│   Home        → escolher arquivo, lista de sessões       │
│   Separação   → download do modelo, progresso, cancelar  │
│   Mixer       → 6 stems, mute/solo/volume/pan, transporte│
│                                                          │
│ Plugins Capacitor                                        │
│   FilePicker (SAF) · Filesystem · Share                  │
│   LinhaSeparator (custom, Kotlin)                        │
│     ├─ importAudio: content:// → filesDir/sessions/<id>  │
│     ├─ decode: MediaExtractor + MediaCodec → PCM16 em disco│
│     ├─ resample: polyphase FIR → 44,1 kHz stereo         │
│     ├─ ONNX Runtime Android (CPU/XNNPACK)                │
│     ├─ overlap-add em streaming + WAV PCM16              │
│     ├─ peaks.json para as formas de onda                 │
│     ├─ renderMix: soma com ganhos → mix.wav              │
│     └─ SeparationService (foreground + wakelock)         │
└──────────────────────────────────────────────────────────┘
```

### Por que a separação é nativa, e não em JS

O modelo tem 136 MB, a sessão ORT ocupa ~1,1 GB e cada chunk gera 6×2×343.980
floats. Passar PCM pelo bridge do Capacitor (JSON/base64) seria lento e
duplicaria a memória. O plugin Kotlin mantém tudo em memória nativa, roda em
thread de background e sobrevive à tela apagada via foreground service.

## Fluxo do usuário

1. **Primeira abertura.** Tela inicial explica o que o app faz e mostra
   "Baixar modelo (136 MB)". Só baixa com toque explícito; mostra progresso,
   espaço livre e botão cancelar. Sem internet, explica e deixa tentar de novo.
2. **Importar.** "Escolher música" abre o SAF. O arquivo é copiado para
   `filesDir/sessions/<id>/source.<ext>` com progresso. Antes de copiar, o
   plugin lê a duração: acima de 10 minutos, recusa com mensagem clara. Também
   faz a pré-checagem de disco. Formato não decodificável recebe mensagem
   própria.
3. **Separar.** A tela mostra as etapas (decodificar, carregar modelo, separar
   chunk i/N, gravar stems) com percentual e ETA. Pode cancelar; o parcial é
   apagado. Notificação persistente com o mesmo progresso. Em aparelho de
   4 GB, um aviso aparece antes de começar.
4. **Mixer.** As 6 stems aparecem como cartões na ordem e nas cores do Linha:
   vocal (clay, c1), bateria (ochre, c2), baixo (moss, c3), outros (slate, c4),
   piano (mauve, c5), guitarra (bone, c6). Cada cartão tem M/S, volume e pan; o
   transporte toca tudo em sincronia, com seek e tempo.
5. **Compartilhar.** "Compartilhar stem" e "Compartilhar mix" gravam o WAV e
   abrem a folha do Android.
6. **Sessões.** A home lista as separações com nome, duração e data; toque
   reabre, menu apaga (com confirmação).

## Plugin nativo `LinhaSeparator`

Contrato TypeScript (wrapper em `mobile/src/lib/native.ts`):

```ts
type Stem = 'drums' | 'bass' | 'other' | 'vocals' | 'guitar' | 'piano'

interface LinhaSeparatorPlugin {
  modelStatus(): Promise<{ present: boolean; bytes: number; version: string }>
  downloadModel(): Promise<void>            // emite 'downloadProgress'
  cancelDownload(): Promise<void>
  importAudio(opts: { uri: string; name: string; sessionId: string }):
    Promise<{ path: string; durationSec: number; sampleRate: number }>
  separate(opts: { sessionId: string; threads?: number }):
    Promise<{ stems: { stem: Stem; path: string; bytes: number }[];
              elapsedSec: number }>
  cancelSeparation(): Promise<void>
  sessionState(opts: { sessionId: string }): Promise<{
    state: 'idle' | 'running' | 'done' | 'error'
    error?: string
  }>
  renderMix(opts: {
    sessionId: string
    gains: Record<Stem, number>       // 0..1
    mutes: Record<Stem, boolean>
    solos: Record<Stem, boolean>
    pans: Record<Stem, number>        // -1..1
  }): Promise<{ path: string }>
  deleteSession(opts: { sessionId: string }): Promise<void>
  addListener(event: 'progress', cb: (p: ProgressEvent) => void): Promise<PluginListenerHandle>
  addListener(event: 'downloadProgress', cb: (p: { received: number; total: number }) => void): Promise<PluginListenerHandle>
}

interface ProgressEvent {
  stage: 'decode' | 'model' | 'separate' | 'write'
  chunk: number
  chunks: number
  percent: number
  elapsedSec: number
  etaSec: number | null
}
```

Eventos são emitidos no thread principal; o trabalho pesado fica em
`Dispatchers.Default`/thread própria. O plugin guarda um `Job` cancelável.

O plugin é dono de `native-state.json` em cada sessão (`running|done|error`),
escrito no início e no fim da separação. A UI reconcilia `session.json` com
esse arquivo na abertura: se a WebView morreu no meio, o nativo ainda sabe o
desfecho e a sessão é marcada como erro, com parciais apagados.

## Pipeline de separação (fonte da verdade)

Referência: `StemSplit/demucs-onnx` (`inference.py`) e `infer.py` do modelo.
Portar exatamente, sem "melhorias":

1. **Decodificar** com `MediaExtractor` + `MediaCodec` para PCM 16-bit,
   gravando em streaming em `tmp/source.pcm`. Mono → duplicar; >2 canais →
   primeiros dois. A memória não cresce com a duração.
2. **Reamostrar** para 44.100 Hz se necessário, com FIR polyphase (32 taps,
   janela Kaiser, cutoff 0,9× Nyquist), lendo e gravando em streaming em
   `tmp/source-44k.pcm` (PCM 16-bit). Se a fonte já for 44,1 kHz, o arquivo é
   reaproveitado. Saída sempre em 44,1 kHz no v1.
3. **Converter por chunk** para float planar em [-1, 1] (`amostra / 32768`).
   O grafo já espera essa faixa e a referência não aplica normalização extra.
4. **Chunking**: `N = 343980`, `overlap = N/4 = 85995`, `stride = 257985`,
   `nChunks = ceil(total / stride)`. Último chunk completado com zeros.
5. **Janela triangular**: `ones(N)`; primeiras e últimas `overlap` amostras
   recebem `linspace(0, 1, overlap)` e sua reversão. O peso acumulado é a soma
   das janelas; no fim, dividir por `max(peso, 1e-8)`.
6. **Inferência**: tensor `(1, 2, N)` float32; saída `(6, 2, N)`.
7. **Streaming**: ler cada chunk do PCM em disco; manter por stem um buffer
   de cauda do tamanho da sobreposição; somar a saída janelada, gravar no WAV
   a região já fechada e carregar a cauda. Memória constante (~alguns MB), não
   6×música. Os temporários `source.pcm` e `source-44k.pcm` são apagados ao
   fim — e também em erro ou cancelamento.
8. **WAV**: PCM 16-bit, 44,1 kHz, estéreo, header corrigido no fim
   (`RandomAccessFile`). Nomes: `drums.wav`, `bass.wav`, `other.wav`,
   `vocals.wav`, `guitar.wav`, `piano.wav`.
9. **Peaks**: durante a gravação, acumular min/max por bucket de 10 ms e
   escrever `peaks.json` (6 stems × buckets) para a UI desenhar waveforms.

O `renderMix` lê os seis WAVs em streaming, aplica ganho/mute/solo e pan
constante-potência, soma e grava `mix.wav` no mesmo formato.

## Modelo

- Arquivo: `htdemucs_6s_fp16weights.onnx` (136 MB), do repositório
  `StemSplitio/htdemucs-6s-onnx` no Hugging Face.
- URL fixada em código, download com `Range` (retomável), progresso e
  SHA-256 verificado ao final. Checksum pinado depois do primeiro download
  validado.
- Destino: `filesDir/models/htdemucs_6s_fp16weights.onnx`.
- Tela "Modelo" mostra tamanho, versão, botão baixar/apagar e atribuição MIT.
- Sem modelo, o app abre e explica; não trava.

## Sessões e armazenamento

```
filesDir/
  models/htdemucs_6s_fp16weights.onnx
  sessions/<uuid>/
    session.json
    source.mp3
    stems/{drums,bass,other,vocals,guitar,piano}.wav
    peaks.json
```

`session.json` (dono: JS): `id`, `name`, `createdAt`, `sourceName`,
`durationSec`, `sampleRate`, `model`, `status` (`imported|separating|done|error`),
`error?`.

A UI lê/escreve JSON e lista diretórios pelo plugin Filesystem
(`Directory.Data`). Áudio toca via `Capacitor.convertFileSrc(path)`.

**Pré-checagem de disco:** `livre ≥ minutos × 85 MB + 200 MB` (e mais 136 MB
se o modelo ainda não existe). São os dois PCMs temporários em PCM16 mais as
seis stems, com folga. Para 3 min ≈ 455 MB; para 10 min ≈ 1,05 GB (1,2 GB sem
o modelo). Abaixo disso, o app recusa antes de começar e diz quanto falta.

## Reprodução e mixer

- Seis elementos `<audio>` (um por stem), cada um passando por
  `MediaElementAudioSourceNode → GainNode → StereoPannerNode → master`.
  Isso mantém o arquivo em streaming, sem decodificar 6×84 MB na RAM.
- O elemento da primeira stem é o relógio; a cada 500 ms corrigir deriva
  acima de 30 ms nos demais.
- Ganho efetivo: `mute ? 0 : (temSolo && !solo ? 0 : volume)`.
- Play/pause/seek aplicados a todos; o seek usa `currentTime` e espera
  `seeked` antes de tocar.
- Analisador por stem para o medidor de nível; peaks.json para a forma de onda.
- UI: três telas (Home, Separação, Mixer), alvos de toque ≥ 44 px, tipografia
  e cores do `DESIGN.md`, versão de toque do cartão de canal.

## Build e empacotamento

- `mobile/` é uma raiz Vite própria (`vite.mobile.config.ts`), com
  `index.html` e entrada React separada. O build desktop não é tocado.
- `capacitor.config.ts`: `webDir: 'dist-mobile'`, `appId: 'app.linha.mobile'`,
  `androidScheme: 'https'`.
- `android/` gerado por `npx cap add android` e commitado.
- `minSdk 26`, `targetSdk 36`, `compileSdk 36`, `largeHeap=true`.
- Dependências: `com.microsoft.onnxruntime:onnxruntime-android:1.29.0`,
  AndroidX (foreground service, notification), Kotlin 2.2.20 + coroutines.
  Capacitor 8.6.3 (AGP 8.13.0, Gradle 8.14.3).
- Permissões: `INTERNET`, `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`.
  Sem permissão de armazenamento (SAF resolve).
- Debug APK universal (arm64-v8a + x86_64 para emulador) em
  `release/linha-0.3.0-debug.apk`. Release futuro usa ABI split arm64.
- JDK 21 Temurin instalado localmente e apontado só para o Gradle; o Java 25
  do sistema não é alterado.

## Validação

1. **Spike desktop (antes do Kotlin).** Rodar `demucs-onnx` em Python com o
   modelo fp16 num trecho de 15 s e conferir 6 WAVs, ordem e qualidade contra
   o Demucs atual do projeto. Se o modelo não corresponder, parar e reavaliar.
2. **Teste unitário Kotlin.** Decode/resample/overlap-add com seno sintético:
   duração, canais, picos e continuidade nas emendas.
3. **Golden test.** Mesmo trecho de 10 s passado pelo Python e pelo plugin no
   emulador; comparar stems com tolerância (max abs diff < 1e-2).
4. **Emulador.** Separar 10 s, conferir 6 arquivos, sessão reabrindo, play,
   mute/solo, seek e compartilhamento. Testar também importação acima de
   10 min (recusa), disco insuficiente (recusa) e cancelamento no meio.
5. **Aparelho real.** Instalar o APK, separar uma música de 3 min e medir
   tempo, RAM e temperatura; meta: **≤ 5 min**. Testar tela apagada (serviço
   continua), morte de processo (sessão vira erro limpo) e uma música perto
   do teto de 10 min. Tela "Diagnóstico" mostra RAM do aparelho, threads e
   segundos por chunk.
6. **Build limpo.** `npm run build:mobile`, `npx cap sync android`,
   `./gradlew assembleDebug` do zero.

## Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Inferência lenta demais no telefone | fp16weights, 4 threads, progresso honesto com ETA; medir no aparelho real antes de otimizar; plano B é o caminho C atrás da mesma interface |
| OOM em aparelhos de 4 GB | decode e resample em disco, escrita em streaming, aviso em 4 GB e bloqueio abaixo disso, cancelar limpo, testar em aparelho modesto |
| Processo morto no meio da separação | estado nativo em `native-state.json`, reconciliação no boot, parciais apagados, sem retomada no v1 |
| Música longa demais | teto de 10 min com recusa clara, pré-checagem de disco e uso visível por sessão |
| `<audio>` + Web Audio no WebView com quirks | validar cedo no emulador; fallback é decodificar as stems em `AudioBuffer` (mais RAM) ou plugin nativo de player |
| Download do modelo instável | Range/resume, retry, checksum, botão apagar/baixar de novo |
| Modelo ONNX não bater com o Demucs do desktop | spike desktop e golden test antes de investir no Kotlin |
| JDK/SDK ausentes na máquina | instalar Temurin 21 + cmdline-tools; documentar no README |
| APK debug não instalar | documentar "instalar apps desconhecidos"; opcional keystore release |

## O que fica para o builder

- Layout exato das três telas e dos cartões (seguindo `DESIGN.md`, com
  adaptação de toque).
- Versões exatas de Capacitor, ONNX Runtime e AGP no momento da implementação.
- Formato fino do `peaks.json` e desenho da waveform.
- Estratégia de correção de deriva do transporte (relógio mestre, tolerância).
- Textos de erro e estados vazios em português.
- ABI splits e assinatura de release (fora do v1, mas deixar o caminho pronto).

## Fora de escopo / futuro

Timeline e edição, gravação, instrumentos, MIDI, efeitos, metrônomo, loop por
região, sessões compartilhadas com o desktop, iOS, separação em nuvem como
padrão, tradução para outros idiomas.
