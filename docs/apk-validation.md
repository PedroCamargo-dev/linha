# Validação do APK — Linha APK v1

Validação do port Kotlin do motor de separação contra a referência Python
(`demucs-onnx`, `htdemucs_6s`), mais o fluxo E2E no emulador e o estado do
teste em aparelho físico.

- **Aparelho usado:** AVD `linha` (Android 16/API 36, x86_64, 6 GB de RAM).
  `MemTotal` medido: 6.072.048 kB (~6,07 GB).
- **App:** `app.linha.mobile` 0.3.0 (debug), instalado de
  `release/linha-0.3.0-debug.apk` com `adb install -r`.
- **Modelo:** `htdemucs_6s_fp16weights.onnx`, 136.428.532 bytes, com SHA
  verificado pelo app no download.
- **Nenhum aparelho físico conectado** durante esta validação (`adb devices`
  listou apenas `emulator-5554`); a tabela de aparelho real no fim está
  **pendente**, sem números inventados.

## Teste golden (Kotlin × Python)

### 1. WAV de entrada

Um clipe de 10 s, 44,1 kHz, estéreo, PCM16 — assim nenhum dos dois lados
reamostra:

```bash
ffmpeg -y -i /tmp/opencode/dreams.wav -t 10 -ar 44100 -ac 2 \
  -c:a pcm_s16le /tmp/opencode/golden-10s.wav
```

`ffprobe` confirmou `Duration: 10.000000`, `44100 Hz`, `2 channels`,
`pcm_s16le` (1.764.044 bytes).

### 2. Referência Python

```bash
tools/onnx-reference/.venv/bin/python tools/onnx-reference/separate.py \
  /tmp/opencode/golden-10s.wav tools/onnx-reference/out/golden --verify
```

Resultado: 6 stems escritos em **12,416 s** (RTF 1,2416), todos 44,1 kHz,
estéreo, 441.000 frames (10,000000 s). O `--verify` terminou com exit 1
**apenas** pelo limiar de RMS de 4 stems quase silenciosos nesta faixa real
CC0 — não por formato, duração ou arquivos ausentes:

| stem | RMS medido | duração | taxa | canais |
|---|---:|---:|---:|---:|
| drums | −27,96 dBFS | 10,000 s | 44100 | 2 |
| bass | −82,98 dBFS | 10,000 s | 44100 | 2 |
| other | −24,65 dBFS | 10,000 s | 44100 | 2 |
| vocals | −85,72 dBFS | 10,000 s | 44100 | 2 |
| guitar | −80,99 dBFS | 10,000 s | 44100 | 2 |
| piano | −83,93 dBFS | 10,000 s | 44100 | 2 |

O limiar de −60 dBFS foi feito para a mistura sintética de `--verify`; na
faixa real o modelo devolve stems com pouca energia nesses canais. O limiar
**não foi afrouxado** e a comparação abaixo usa os arquivos como estão. Como
as amplitudes são baixas, a diferença também é baixa; o que prova a
equivalência é o `max_abs_diff` de no máximo 2 LSB em todos os stems.

### 3. App (emulador)

O WAV foi enviado e indexado no MediaStore:

```bash
adb push /tmp/opencode/golden-10s.wav /sdcard/Download/
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE \
  -d file:///sdcard/Download/golden-10s.wav
```

Importação pela folha SAF real (`DocumentsUI → Downloads`), separação
automática e espera pelo estado `done`. Sessão:
`cd689876-4516-4468-8544-f53ec203c1db`. O `session.json` registrou
`elapsedSec = 21,615000201` (6 GB, 10 s de áudio).

### 4. Comparação

```bash
adb exec-out run-as app.linha.mobile tar -cf - \
  files/sessions/cd689876-4516-4468-8544-f53ec203c1db/stems \
  > /tmp/opencode/golden-app.tar
mkdir -p /tmp/opencode/golden-app
tar -xf /tmp/opencode/golden-app.tar -C /tmp/opencode/golden-app

tools/onnx-reference/.venv/bin/python tools/onnx-reference/compare.py \
  /tmp/opencode/golden-app/files/sessions/cd689876-4516-4468-8544-f53ec203c1db/stems \
  tools/onnx-reference/out/golden
```

Saída (A = app, B = referência):

| stem | max_abs_diff | duration_a | duration_b | resultado |
|---|---:|---:|---:|---|
| drums | 0,000061035 | 10,000000 | 10,000000 | PASS |
| bass | 0,000061035 | 10,000000 | 10,000000 | PASS |
| other | 0,000061035 | 10,000000 | 10,000000 | PASS |
| vocals | 0,000061035 | 10,000000 | 10,000000 | PASS |
| guitar | 0,000061035 | 10,000000 | 10,000000 | PASS |
| piano | 0,000061035 | 10,000000 | 10,000000 | PASS |

Tolerâncias pedidas: duração dentro de 0,1 s e `max_abs_diff < 1e-2` por
stem. Todas as durações são idênticas e a maior diferença é **6,1035e-5**.
Os dois lados são PCM16: 638.940 amostras diferem 1 LSB (3,05e-5) e 52
diferem 2 LSB (6,10e-5), o que é quantização de ida e volta, não desvio de
algoritmo. O port Kotlin reproduz a referência amostra a amostra, sem
desvio de janela, chunk ou normalização.

## MP3 (caminho `AudioDecoder.decodeWithCodec`) — E2E no emulador

O golden cobre WAV 44,1 kHz; o caminho comprimido (MP3/M4A/FLAC/OGG) só
tinha revisão de código. Este teste exercita `audio/mpeg` de verdade,
incluindo reamostragem 48 kHz → 44,1 kHz e mono → estéreo.

```bash
ffmpeg -y -i /tmp/opencode/dreams.wav -t 10 -ar 48000 -ac 2 \
  -c:a libmp3lame -b:a 192k /tmp/opencode/mp3-stereo-10s.mp3
ffmpeg -y -i /tmp/opencode/dreams.wav -t 10 -ar 48000 -ac 1 \
  -c:a libmp3lame -b:a 128k /tmp/opencode/mp3-mono-10s.mp3
ffprobe -v error -show_entries format=duration,size \
  -show_entries stream=sample_rate,channels,codec_name \
  -of default=nw=1 /tmp/opencode/mp3-stereo-10s.mp3   # 10.000000 s, 48000 Hz, 2 canais, mp3
ffprobe -v error -show_entries format=duration,size \
  -show_entries stream=sample_rate,channels,codec_name \
  -of default=nw=1 /tmp/opencode/mp3-mono-10s.mp3     # 10.000000 s, 48000 Hz, 1 canal, mp3
```

Os dois arquivos foram enviados para `/sdcard/Download`, indexados no
MediaStore e importados pela folha SAF real (`Escolher música → Downloads`).
A separação começou automaticamente e terminou em `done`:

| arquivo | sessão | `durationSec` da fonte | `elapsedSec` | os 6 stems |
|---|---|---:|---:|---|
| `mp3-stereo-10s.mp3` | `167cf06e-a2db-4d20-bbd9-9d22070dd45b` | 10,032 | 23,687 | 44.100 Hz, 2 canais, 10,000000 s cada |
| `mp3-mono-10s.mp3` | `db0687df-699f-4031-a68f-c8abb40e7291` | 10,032 | 23,152 | 44.100 Hz, 2 canais, 10,000000 s cada |

O `probeAudio` lê 10,032 s no MP3 por causa do padding do encoder; os WAVs
saem com 10,000000 s. A diferença é **0,032 s**, dentro da tolerância de
0,1 s, e todos os stems saem 44,1 kHz estéreo — inclusive o arquivo mono,
que é duplicado para os dois canais. Nenhuma correção em `AudioDecoder` foi
necessária; o caminho por `MediaCodec` passou de ponta a ponta.

Depois do teste instrumentado (`:app:connectedDebugAndroidTest` reinstala o
app e limpa os dados), o APK final foi revalidado com uma nova importação do
MP3 estéreo: sessão `9d5f6d11-dab6-4704-aa02-3e9fd7a5eb3c`, `elapsedSec`
23,182, estado `done`, os 6 stems gravados.

## E2E no emulador

Sessão `golden-10s` (`cd689876-4516-4468-8544-f53ec203c1db`), clipe de 10 s:

| Passo | Resultado |
|---|---|
| Importar pelo SAF | `Escolher música` → DocumentsUI/Downloads → `golden-10s.wav`; sessão criada, tela de Separação abriu |
| Separar | automático; `done` em **21,6 s**; Mixer abriu com os 6 stems |
| Tocar | `Tocar` → `Pausar`; os 6 `<audio>` em `currentTime = 6,46 s`, todos `paused = false`, desvio 0 ms |
| Mute | `M` de Vocal: `aria-pressed=true`, lane com opacidade 0,35; desmutar volta a opacidade 1 |
| Solo | `S` de Bateria: Bateria em opacidade 1, as outras 5 em 0,35; `aria-pressed=true`; liberar restaura todas |
| Seek na timeline | tap a 50 %: os 6 stems em **5,003 s**, playhead em **50,03 %**; tap a 70 % tocando: stems em 7,725 s (77,25 % após o tempo de leitura) |
| Compartilhar mix | folha Android abriu com **“Sharing 1 file” / `mix.wav`**; sem erro "Failed to find configured root" |
| Reiniciar | `force-stop` + `am start`: Home voltou com `golden-10s` no topo como **Pronta**; tocar na linha reabriu o Mixer com os 6 stems |

Prints: `/tmp/opencode/t16-home-start.png`,
`/tmp/opencode/t16-imported.png`, `/tmp/opencode/t16-e2e-playing.png`,
`/tmp/opencode/t16-e2e-seek.png`, `/tmp/opencode/t16-e2e-mutesolo.png`,
`/tmp/opencode/t16-e2e-share.png`, `/tmp/opencode/t16-reopen-mixer.png`,
`/tmp/opencode/t16-final-home.png`.

## Serviço, wakelock e backup

- **`allowBackup`**: o manifesto do APK construído diz
  `android:allowBackup(0x01010280)=false`
  (`aapt2 dump xmltree --file AndroidManifest.xml
  release/linha-0.3.0-debug.apk | grep allowBackup`). Nada de áudio do
  usuário ou modelo no Auto Backup.
- **Wakelock durante a separação**: com a separação do MP3 estéreo rodando,
  `dumpsys power` mostrou
  `PARTIAL_WAKE_LOCK 'Linha:separation' ACQ=-15s304ms (uid=10222 pid=5627)`.
  No fim, `REL Linha:separation` e `Wake Locks: size=0`.
- **Cancelamento**: a run foi cancelada no meio; o `native-state.json`
  ficou `{"state":"error","error":"Separação cancelada"}` e o log mostrou
  `REL Linha:separation` (20:13:10.173), com `Wake Locks: size=0`.
- Os prints do cold start e do launcher estão em
  `/tmp/opencode/v2-coldstart.png` e `/tmp/opencode/v2-launcher.png`.

## Primeiro uso sem modelo

Com o modelo renomeado para `.onnx.bak` e o app reiniciado:

| Passo | Resultado |
|---|---|
| Home | ação primária **“Baixar modelo (136 MB)”**, “Escolher música” como secundária e a nota “O modelo é necessário para separar…” |
| Importar sem modelo | `mp3-stereo-10s.mp3` importou; a tela Separação mostrou **“Modelo necessário”** com **“Baixar modelo”** |
| Estado da sessão | `session.json` permaneceu `status: "imported"`, sem `error`; nenhum `native-state.json` foi gravado |
| “Baixar modelo” | abriu a tela **Modelo** (com a atribuição MIT do Demucs/modelo) |
| Depois | modelo restaurado e a sessão de teste apagada |

## Pré-checagem de disco antes de separar

Simulado no AVD com uma sessão `space-test` de `durationSec` 600 (10:00):

```bash
# sessão imported com duração de 10 min
adb shell run-as app.linha.mobile dd if=/dev/zero \
  of=files/space-fill bs=1M count=3200
adb shell df -k /data/user/0   # 803.328 KB livres
```

Ao abrir a sessão, a tela mostrou **“Espaço insuficiente: faltam 232 MB
livres para separar esta música.”** e o serviço não foi iniciado (não há
`native-state.json`). O arquivo de enchimento foi apagado e o espaço voltou
a 4.080.160 KB; a sessão simulada também foi removida. A regra de cálculo
(`spaceShortfall`, em `mobile/src/lib/limits.ts`) tem teste unitário.

## Tempos no emulador

| Cenário | Tempo | Observação |
|---|---:|---|
| 10 s no AVD de 6 GB | **21,6 s** | esta execução, `elapsedSec` da sessão |
| 10 s no AVD de 6 GB | **22,7 s** | medição da tela Diagnóstico (Task 15): 2 chunks, ~11,4 s por chunk |
| 10 s no AVD de 4 GB | não conclui | `lmkd` encerrou o app durante o ONNX com RSS ~3 GB |
| 10 min no AVD de 6 GB | não medido | limite de importação é 600 s; ver checklist de aparelho real |

> ⚠️ **Atenção:** em 4 GB o app avisa que a memória pode não bastar e deixa
> continuar; a separação pode ser encerrada pelo `lmkd` (OOM observado). O
> piso recomendado é **6 GB**.

Referência Python no host: 12,4 s para o mesmo clipe (RTF 1,24).

## Desempenho: threads e execution providers

Configuração implementada em `OnnxInfer` (Task 17):

- **Threads**: `Runtime.availableProcessors()` limitado a **1..6** (o AVD tem 4
  núcleos, então mediu 4; um aparelho de 8 núcleos usa 6, sem os little cores).
  `setIntraOpNumThreads(threads)`, `setInterOpNumThreads(1)`,
  `ALL_OPT`, `ExecutionMode.SEQUENTIAL`, `setMemoryPatternOptimization(true)`
  e `setCPUArenaAllocator(true)`.
- **EPs**: o código registra `addNnapi()` (NPU/GPU) e `addXnnpack(...)` (CPU)
  antes do CPU, mas ambos ficam **desligados por padrão** (`ENABLE_NNAPI` e
  `ENABLE_XNNPACK` em `OnnxInfer`), porque as medições abaixo regrediram. Se
  qualquer EP falhar na criação, a sessão é recriada só com CPU — nunca há
  falha dura.
- `provider` e `threads` viajam do `OnnxInfer` até `session.json` e aparecem em
  Diagnóstico (`threads · provider`) junto com o padrão da tela (`ONNX`).

### Medição (clipe real de 60 s, 44,1 kHz estéreo)

Fonte `bench-60s.wav` (corte de 60 s de `dreams.wav`, PCM16 44,1 kHz),
importada para `sessions/bench60a1-…`, separada pela UI real (Home → sessão),
`elapsedSec` lido de `session.json`. 11 trechos (`chunkCount(60) = 11`).

| Configuração | `elapsedSec` | s por trecho | s por segundo de áudio | `provider` | Resultado |
|---|---:|---:|---:|---|---|
| **CPU (final)** | **65,27 s** | **5,93** (≈4,8 só inferência) | **1,09** | `CPU` | ok, 6 stems |
| NNAPI + XNNPACK + CPU | 487,67 s | 44,3 | 8,13 | `NNAPI,XNNPACK,CPU` | ok, mas **7,4x mais lento** |
| XNNPACK + CPU | — | — | — | `XNNPACK,CPU` (tentativa) | **OOM**: `lmkd` matou o processo |
| CPU, antes (Task 12/15) | 22,7 s (10 s) | ~11,4 | 2,27 | `CPU` | baseline |

Comparação direta com o baseline: **1,09 s por segundo de áudio contra 2,27**
(~2,1x mais rápido), e ~4,8 s por trecho contra ~11,4 s. O `elapsedSec` inclui
a carga do modelo (~12,5 s no AVD), o que pesa mais nos clipes curtos: o golden
de 10 s fechou em 22,8 s (24,0 s em outra execução) com ~11 s de inferência.

### NNAPI: serviu nós, mas com o driver de referência

O logcat do AVD mostra `ExecutionPlan::SimpleBody::finish: compilation
finished successfully on nnapi-reference` e o aviso do ORT de que alguns nós
(shape) ficam no CPU. Ou seja, **o NNAPI participou da partição do grafo**, mas
no emulador x86_64 ele usa o driver **`nnapi-reference`** (CPU), sem NPU/GPU
real — daí o tempo 7,4x pior. No aparelho físico com acelerador de verdade o
resultado pode ser outro; por isso os EPs ficaram atrás de flags e a medição
real segue pendente.

### XNNPACK: estoura a memória no AVD de 6 GB

Com `addXnnpack(mapOf("intra_op_num_threads" to "4", "allow_spinning" to "0"))`
a sessão sobe a **RSS ≈ 4,8 GiB** (contra ~3 GiB do CPU) e o `lmkd` encerra
`app.linha.mobile` antes do segundo trecho, tanto no clipe de 10 s quanto no de
60 s, mesmo após reiniciar o AVD. Não é lentidão: é OOM, então o XNNPACK não
pode ser o padrão no piso de 6 GB. Ficou desligado; reativar é trocar
`ENABLE_XNNPACK` para `true` depois de medir em aparelho com mais RAM.

### Portão de qualidade (golden 10 s)

Com a configuração final (CPU, 4 threads) os stems continuam idênticos à
referência Python dentro de 1 LSB:

| stem | max_abs_diff | duração app | duração ref | resultado |
|---|---:|---:|---:|---|
| drums | 0,000061035 | 10,000000 | 10,000000 | PASS |
| bass | 0,000061035 | 10,000000 | 10,000000 | PASS |
| other | 0,000061035 | 10,000000 | 10,000000 | PASS |
| vocals | 0,000061035 | 10,000000 | 10,000000 | PASS |
| guitar | 0,000061035 | 10,000000 | 10,000000 | PASS |
| piano | 0,000061035 | 10,000000 | 10,000000 | PASS |

Tolerância de **1e-2**: o maior desvio é **6,1e-5**, igual ao da validação
anterior. Nenhum ajuste de qualidade foi necessário (o NNAPI, que usa fp16,
não está no caminho padrão).

## APK

- Caminho: `release/linha-0.3.0-debug.apk` (gerado por `npm run apk`)
- Tamanho: **139.861.450 bytes (133,4 MiB)**
- SHA-256: `e908100edb85851e96d828b33c45e22843f723f12a8d14d9ce6d995c6ac8da6f`
- Instalação: `adb install -r release/linha-0.3.0-debug.apk` → **Success**

## Checklist de aparelho físico — PENDENTE

Nenhum aparelho físico estava conectado. Medir no aparelho do usuário, com o
APK acima, e preencher sem estimar:

| Teste | Alvo | Resultado |
|---|---|---|
| MP3 estéreo 48 kHz de 3 min | ≤ 5 min de separação | **PENDENTE** |
| Mesma música com o novo `ONNX` | registrar `threads` e `provider` reais | **PENDENTE** |
| Arquivo mono | separa e toca os 6 stems | **PENDENTE** |
| Pico de RAM durante a separação | registrar (`dumpsys meminfo`); 6 GB recomendado | **PENDENTE** |
| Temperatura da bateria | registrar antes/depois (`dumpsys battery`) | **PENDENTE** |
| Tela apagada durante a separação | termina com `done` | **PENDENTE** |
| Processo encerrado no meio | reabrir e retomar/terminar sem corromper a sessão | **PENDENTE** |
| Arquivo de 10 min | aceita no limite de 600 s; registrar tempo e RAM | **PENDENTE** |

## Ressalvas

- O `--verify` da referência falha no RMS de stems quase silenciosos desta
  faixa real; isso é esperado para o limiar sintético e está registrado acima.
- O golden cobre exatamente o caminho de 44,1 kHz estéreo. MP3 e 48 kHz
  também foram exercitados de ponta a ponta (seção MP3), mas a comparação
  com a referência Python não é amostra-a-amostra porque os reamostradores
  (Python/soxr × Kotlin) diferem; a conferência desses casos é de duração,
  taxa e canais.
- O `AudioDecoderTest` instrumentado cobre só o caminho `audio/raw`; o
  caminho `audio/mpeg` está coberto pelo E2E manual acima, não por um
  fixture instrumentado.
- O emulador não mede bateria, temperatura nem tela apagada de forma
  representativa; por isso o checklist real fica pendente.
- A medição de desempenho acima é do **AVD x86_64**, com CPU emulada e sem
  NPU/GPU: os 1,09 s por segundo de áudio não valem como previsão para o
  aparelho do usuário. A medição no aparelho físico (com `threads` e
  `provider` do Diagnóstico) ainda é do usuário.
