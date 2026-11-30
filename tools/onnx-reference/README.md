# Referência Python do modelo ONNX (`htdemucs_6s`)

Referência Python para validar a porte Kotlin (Linha APK v1) contra o
**mesmo modelo** `htdemucs_6s`, usando `demucs-onnx` 0.3.4 +
`onnxruntime` — **não é mock**: o spike baixa e roda o modelo ONNX real
(~136 MB, variante `fp16weights`).

**Ordem canônica dos stems:** `drums, bass, other, vocals, guitar, piano`.
**Formato de saída:** `OUT/<stem>.wav`, 44.1 kHz, estéreo, 16-bit PCM.

## Ambiente

Python **3.12** (o Python padrão do sistema não tem wheels de
`onnxruntime`). Crie o venv e instale as dependências:

```bash
/usr/bin/python3.12 -m venv tools/onnx-reference/.venv
tools/onnx-reference/.venv/bin/pip install -r tools/onnx-reference/requirements.txt
```

`requirements.txt`: `demucs-onnx==0.3.4`, `onnxruntime`, `soundfile`, `soxr`.

## Modelo em cache

Na primeira execução a lib baixa o modelo do Hugging Face
(repo `StemSplitio/htdemucs-6s-onnx`, arquivo `htdemucs_6s_fp16weights.onnx`)
para o cache do `huggingface_hub` — por padrão `~/.cache/huggingface/hub`
(respeita `HF_HOME`/`HF_HUB_CACHE`). O script imprime `cache do modelo: <caminho>`.
Execuções seguintes reutilizam o cache.

## Uso

### Separar (`separate.py`)

Um caminho = só diretório de saída (entrada sintética); dois caminhos =
arquivo de entrada + diretório de saída:

```bash
# mistura sintética estéreo 44.1 kHz broadband (tons + ruído + transientes), 10 s
tools/onnx-reference/.venv/bin/python tools/onnx-reference/separate.py \
  --synthetic --seconds 10 --verify tools/onnx-reference/out/synthetic

# música real; corta 30 s a partir do início; verifica a saída
tools/onnx-reference/.venv/bin/python tools/onnx-reference/separate.py \
  musica.mp3 tools/onnx-reference/out/musica --seconds 30 --verify
```

Flags:

- `--seconds SEG` — corta a entrada a partir do início;
  com `--synthetic`, define a duração da mistura sintética (padrão 10 s);
  sem a flag, entradas reais não são cortadas;
- `--synthetic` — gera mistura sintética (com um único caminho é implícita);
- `--verify` — verifica a saída (ver abaixo).

Imprime: entrada, saída, duração processada, caminho do cache do modelo,
**tempo decorrido (s)**, **RTF** (fator de tempo real = tempo decorrido /
áudio processado; < 1 = mais rápido que tempo real) e `VERIFY OK`/`VERIFY FALHOU`.

Entradas reais são normalizadas para estéreo 44.1 kHz antes da inferência
(mono duplicado; >2 canais → 2 primeiros; outras taxas reamostradas com
`soxr`), garantindo saída 44.1 kHz.

Chama `demucs_onnx.separate(..., model="htdemucs_6s", precision="fp16weights",
output_format="wav")`.

### Verificação (`--verify`)

Checa exatamente:

1. **exatamente 6 arquivos** no diretório de saída, nomeados
   `drums.wav`, `bass.wav`, `other.wav`, `vocals.wav`, `guitar.wav`, `piano.wav`;
2. **44.1 kHz**;
3. **estéreo** (2 canais);
4. **duração** dentro de ±0.1 s dos segundos pedidos (`--seconds`;
   sem a flag, duração efetiva da entrada / 10 s sintéticos);
5. **RMS acima de −60 dBFS por stem** (referência full scale = 1.0;
   silêncio → `-inf` → falha).

O **RMS medido por stem** (linear e dBFS) é sempre impresso. Se um stem
ficar legitimamente quase silencioso, reportamos os valores medidos —
o limiar −60 dBFS **não** é afrouxado. Sucesso imprime `VERIFY OK`
(exit 0); falha imprime `VERIFY FALHOU` + lista de problemas (exit 1).

### Comparar (`compare.py`)

```bash
tools/onnx-reference/.venv/bin/python tools/onnx-reference/compare.py DIR_A DIR_B
```

Lê dois diretórios com os 6 WAVs e imprime, por stem (ordem canônica):

```
stem=<nome> max_abs_diff=<x> duration_a=<s> duration_b=<s>
```

- `max_abs_diff`: máximo de |a − b| sobre a região sobreposta (sem padding);
- `duration_a` / `duration_b`: duração em segundos;
- usa `soundfile`; **sem reamostragem** — se as taxas de amostragem
  diferirem, avisa explicitamente (`AVISO: taxas de amostragem
  diferentes...`; amostras não são comparáveis entre si); `max_abs_diff`
  é sempre numérico sobre a região sobreposta em amostras brutas;
  se durações/amostras/canais diferirem, avisa e compara só a região sobreposta.

## Rodar o spike

```bash
tools/onnx-reference/.venv/bin/python tools/onnx-reference/separate.py \
  --synthetic --seconds 10 --verify tools/onnx-reference/out/synthetic
```

Esperado: `VERIFY OK` e seis WAVs em `tools/onnx-reference/out/synthetic/`.

## O que não é versionado

`.venv/`, `out/` e o modelo em cache não são versionados (ver `.gitignore`).
