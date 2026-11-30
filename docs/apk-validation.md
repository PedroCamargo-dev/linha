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

## E2E no emulador

Sessão `golden-10s` (`cd689876-4516-4468-8544-f53ec203c1db`), clipe de 10 s:

| Passo | Resultado |
|---|---|
| Importar pelo SAF | `Escolher música` → DocumentsUI/Downloads → `golden-10s.wav`; sessão criada, tela de Separação abriu |
| Separar | automático; `done` em **21,6 s**; Mixer abriu com os 6 stems |
| Tocar | `Tocar` → `Pausar`; os 6 `<audio>` em `currentTime = 6,46 s`, todos `paused = false`, desvio 0 ms |
| Mute | `M` de Vocal: `aria-pressed=true`, lane com opacidade 0,35; desmutar volta a opacidade 1 |
| Solo | `S` de Bateria: Bateria em opacidade 1, as outras 5 em 0,35; `aria-pressed=true`; liberar restaura todas |
| Seek na timeline | tap a 50 %: os 6 stems em **5,003 s**, playhead em **50,03 %**; tap a 70 % tocando: stems em 7,725 s (75,4 % após o tempo de leitura) |
| Compartilhar mix | folha Android abriu com **“Sharing 1 file” / `mix.wav`**; sem erro "Failed to find configured root" |
| Reiniciar | `force-stop` + `am start`: Home voltou com `golden-10s` no topo como **Pronta**; tocar na linha reabriu o Mixer com os 6 stems |

Prints: `/tmp/opencode/t16-home-start.png`,
`/tmp/opencode/t16-imported.png`, `/tmp/opencode/t16-e2e-playing.png`,
`/tmp/opencode/t16-e2e-seek.png`, `/tmp/opencode/t16-e2e-mutesolo.png`,
`/tmp/opencode/t16-e2e-share.png`, `/tmp/opencode/t16-reopen-mixer.png`,
`/tmp/opencode/t16-final-home.png`.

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

## APK

- Caminho: `release/linha-0.3.0-debug.apk` (gerado por `npm run apk`)
- Tamanho: **138.584.865 bytes (133 MiB)**
- SHA-256: `fb3e31ec04ff3df9bbc070f241fd62c37924913de821dceb99f1a7252a176676`
- Instalação: `adb install -r release/linha-0.3.0-debug.apk` → **Success**

## Checklist de aparelho físico — PENDENTE

Nenhum aparelho físico estava conectado. Medir no aparelho do usuário, com o
APK acima, e preencher sem estimar:

| Teste | Alvo | Resultado |
|---|---|---|
| MP3 estéreo 48 kHz de 3 min | ≤ 5 min de separação | **PENDENTE** |
| Arquivo mono | separa e toca os 6 stems | **PENDENTE** |
| Pico de RAM durante a separação | registrar (`dumpsys meminfo`); 6 GB recomendado | **PENDENTE** |
| Temperatura da bateria | registrar antes/depois (`dumpsys battery`) | **PENDENTE** |
| Tela apagada durante a separação | termina com `done` | **PENDENTE** |
| Processo encerrado no meio | reabrir e retomar/terminar sem corromper a sessão | **PENDENTE** |
| Arquivo de 10 min | aceita no limite de 600 s; registrar tempo e RAM | **PENDENTE** |

## Ressalvas

- O `--verify` da referência falha no RMS de stems quase silenciosos desta
  faixa real; isso é esperado para o limiar sintético e está registrado acima.
- O teste golden cobre exatamente o caminho de 44,1 kHz estéreo. MP3 e 48 kHz
  não são amostra-a-amostra porque os reamostradores (Python/soxr × Kotlin)
  diferem; a comparação desses casos é aproximada.
- O emulador não mede bateria, temperatura nem tela apagada de forma
  representativa; por isso o checklist real fica pendente.
