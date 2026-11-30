#!/usr/bin/env python3
"""Referência Python do modelo htdemucs_6s (ONNX) para separação em 6 stems.

Uso:
    separate.py --synthetic --seconds 10 --verify SAIDA
    separate.py ENTRADA SAIDA --seconds 10 --verify

Gera/grava SAIDA/{drums,bass,other,vocals,guitar,piano}.wav
(44.1 kHz, estéreo, 16-bit PCM), um arquivo por stem, na ordem canônica
do modelo. Chama demucs_onnx.separate(..., model="htdemucs_6s",
precision="fp16weights", output_format="wav").
"""
from __future__ import annotations

import argparse
import math
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf

# Ordem canônica de saída do modelo htdemucs_6s.
STEMS: tuple[str, ...] = ("drums", "bass", "other", "vocals", "guitar", "piano")

SAMPLE_RATE = 44100
N_CHANNELS = 2
MODEL_NAME = "htdemucs_6s"
PRECISION = "fp16weights"
OUTPUT_FORMAT = "wav"
MODEL_REPO = "StemSplitio/htdemucs-6s-onnx"
MODEL_FILENAME = "htdemucs_6s_fp16weights.onnx"

# Requisitos de --verify.
SYNTHETIC_DEFAULT_SECONDS = 10.0
DURATION_TOLERANCE_S = 0.1
RMS_THRESHOLD_DBFS = -60.0

PROG = "separate.py"


# ---------------------------------------------------------------------------
# Entrada de áudio
# ---------------------------------------------------------------------------

def generate_synthetic_mix(seconds: float, sample_rate: int = SAMPLE_RATE,
                           seed: int = 20231129) -> np.ndarray:
    """Gera mistura estéreo 44.1 kHz com conteúdo broadband determinístico.

    Combina tons (baixo, médios, harmônicos estilo guitarra/piano, vibrato),
    rajadas de ruído branco (broadband) e transientes (clicks, kick,
    hi-hat), em canais L/R levemente diferentes, para que todos os seis
    stems recebam energia. Retorna float32 de forma (2, n_amostras).
    """
    n = max(1, int(round(seconds * sample_rate)))
    t = np.arange(n, dtype=np.float64) / sample_rate
    rng = np.random.default_rng(seed)
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)

    def add(component: np.ndarray, pan: float = 0.0) -> None:
        """Soma componente; pan -1 (só L) .. +1 (só R)."""
        gain_l = math.sqrt((1.0 - pan) / 2.0)
        gain_r = math.sqrt((1.0 + pan) / 2.0)
        left[: len(component)] += gain_l * component
        right[: len(component)] += gain_r * component

    # --- tons sustentados (baixo + médios + agudos, vibrato) ---
    add(0.22 * np.sin(2.0 * np.pi * 55.0 * t), pan=-0.15)          # baixo 55 Hz
    add(0.14 * np.sin(2.0 * np.pi * 110.0 * t + 0.4), pan=0.15)    # baixo 110 Hz
    add(0.10 * np.sin(2.0 * np.pi * 220.0 * t * (1.0 + 0.002 * np.sin(2.0 * np.pi * 5.0 * t))), pan=-0.2)
    add(0.09 * np.sin(2.0 * np.pi * 330.0 * t), pan=0.2)           # médios
    add(0.07 * np.sin(2.0 * np.pi * 440.0 * t + 0.9), pan=-0.1)
    add(0.05 * np.sin(2.0 * np.pi * 880.0 * t), pan=0.1)           # agudos
    add(0.04 * np.sin(2.0 * np.pi * 1760.0 * t + 1.7), pan=0.25)

    # --- "vocal" sintético: harmônicos modulados ~4 Hz sobre 196 Hz ---
    vocal = np.zeros(n, dtype=np.float64)
    for harmonic, weight in ((1, 0.5), (2, 0.25), (3, 0.12), (4, 0.08), (5, 0.05)):
        vocal += weight * np.sin(2.0 * np.pi * 196.0 * harmonic * t)
    add(0.08 * vocal * (0.6 + 0.4 * np.sin(2.0 * np.pi * 4.0 * t)), pan=0.0)

    # --- guitarra sintética: "dedilhados" com decaimento exponencial ---
    beat_s = 0.5
    pluck_len = min(int(0.35 * sample_rate), n)
    k = np.arange(pluck_len, dtype=np.float64) / sample_rate
    freqs = (246.94, 329.63, 392.00, 493.88)  # B3 E4 G4 B4
    for i, start in enumerate(np.arange(0.1, seconds, beat_s)):
        i0 = int(start * sample_rate)
        if i0 >= n:
            break
        freq = freqs[i % len(freqs)]
        pluck = (np.sin(2.0 * np.pi * freq * k) + 0.3 * np.sin(2.0 * np.pi * 2.0 * freq * k))
        pluck *= np.exp(-k / 0.12)
        chunk = pluck[: max(0, min(pluck_len, n - i0))]
        add_at = i0
        left[add_at: add_at + len(chunk)] += 0.09 * chunk * 0.9
        right[add_at: add_at + len(chunk)] += 0.09 * chunk * 1.1

    # --- piano sintético: acordes curtos com harmônicos ---
    chord_len = min(int(0.4 * sample_rate), n)
    kk = np.arange(chord_len, dtype=np.float64) / sample_rate
    chords = ((261.63, 329.63, 392.00), (220.00, 277.18, 329.63), (196.00, 246.94, 293.66))
    for i, start in enumerate(np.arange(0.0, seconds, 1.0)):
        i0 = int(start * sample_rate)
        if i0 >= n:
            break
        chord = np.zeros(chord_len, dtype=np.float64)
        for freq in chords[i % len(chords)]:
            chord += np.sin(2.0 * np.pi * freq * kk) + 0.25 * np.sin(2.0 * np.pi * 2.0 * freq * kk)
        chord /= len(chords[i % len(chords)])
        chord *= np.exp(-kk / 0.25) * (1.0 - np.exp(-kk / 0.005))
        chunk = chord[: max(0, min(chord_len, n - i0))]
        left[i0: i0 + len(chunk)] += 0.08 * chunk * 1.1
        right[i0: i0 + len(chunk)] += 0.08 * chunk * 0.9

    # --- rajadas de ruído branco (broadband) a cada 0.5 s ---
    burst_len = int(0.03 * sample_rate)
    for start in np.arange(0.25, seconds, 0.5):
        i0 = int(start * sample_rate)
        i1 = min(n, i0 + burst_len)
        if i1 <= i0:
            break
        env = np.hanning(i1 - i0)
        left[i0:i1] += 0.12 * env * rng.standard_normal(i1 - i0)
        right[i0:i1] += 0.12 * env * rng.standard_normal(i1 - i0)

    # --- transientes: kick + click a ~120 BPM, hi-hat nas contratempos ---
    beat = 0.5
    kick_len = min(int(0.08 * sample_rate), n)
    kkick = np.arange(kick_len, dtype=np.float64) / sample_rate
    kick = np.sin(2.0 * np.pi * 60.0 * kkick) * np.exp(-kkick / 0.02)
    for beat_index, start in enumerate(np.arange(0.0, seconds, beat)):
        i0 = int(start * sample_rate)
        if i0 >= n:
            break
        chunk = kick[: max(0, min(kick_len, n - i0))]
        left[i0: i0 + len(chunk)] += 0.45 * chunk
        right[i0: i0 + len(chunk)] += 0.45 * chunk
        # click transiente
        click_len = min(int(0.002 * sample_rate), n - i0)
        if click_len > 0:
            click = rng.standard_normal(click_len) * np.linspace(1.0, 0.0, click_len)
            left[i0: i0 + click_len] += 0.25 * click
            right[i0: i0 + click_len] += 0.25 * rng.standard_normal(click_len) * np.linspace(1.0, 0.0, click_len)
        # hi-hat no contratempo
        if beat_index % 2 == 1:
            hat_i0 = min(n - 1, i0 + int(0.25 * sample_rate))
            hat_len = min(int(0.02 * sample_rate), n - hat_i0)
            if hat_len > 0:
                hat = rng.standard_normal(hat_len) * np.exp(-np.arange(hat_len) / (0.005 * sample_rate))
                left[hat_i0: hat_i0 + hat_len] += 0.10 * hat
                right[hat_i0: hat_i0 + hat_len] += 0.10 * rng.standard_normal(hat_len) * np.exp(-np.arange(hat_len) / (0.005 * sample_rate))

    mix = np.stack([left, right]).astype(np.float32)
    peak = float(np.max(np.abs(mix))) if mix.size else 0.0
    if peak > 0.0:
        mix *= np.float32(0.7 / peak)
    return np.ascontiguousarray(mix, dtype=np.float32)


def load_input_audio(path: Path, seconds: float | None,
                     sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Lê arquivo de áudio -> float32 estéreo 44.1 kHz, corta do início.

    Mono é duplicado; >2 canais usa os 2 primeiros; taxas != 44100 Hz são
    reamostradas com soxr. Corte `seconds` a partir do início.
    """
    data, src_sr = sf.read(str(path), dtype="float32", always_2d=True)
    audio = np.ascontiguousarray(data.T, dtype=np.float32)  # (canais, n)
    if audio.shape[0] == 1:
        audio = np.tile(audio, (N_CHANNELS, 1))
    elif audio.shape[0] > N_CHANNELS:
        audio = audio[:N_CHANNELS]
    if audio.shape[1] == 0:
        raise ValueError(f"arquivo de áudio vazio: {path}")
    if src_sr != sample_rate:
        import soxr  # noqa: PLC0415 (dependência declarada em requirements.txt)

        audio = np.ascontiguousarray(
            soxr.resample(audio.T, src_sr, sample_rate, quality="HQ").T,
            dtype=np.float32,
        )
    if seconds is not None:
        max_samples = int(round(seconds * sample_rate))
        audio = audio[:, :max_samples]
    return np.ascontiguousarray(audio, dtype=np.float32)


# ---------------------------------------------------------------------------
# Separação
# ---------------------------------------------------------------------------

def model_cache_path() -> Path:
    """Caminho em cache do modelo ONNX (dispara o download da lib se preciso)."""
    try:
        from demucs_onnx._hub import download_single_model  # noqa: PLC0415
    except ImportError:
        from demucs_onnx import _hub  # noqa: PLC0415

        download_single_model = _hub.download_single_model
    return Path(download_single_model(MODEL_NAME, precision=PRECISION))


def run_separation(audio: np.ndarray, output_dir: Path) -> dict:
    """Escreve `audio` num WAV temporário e roda demucs_onnx.separate."""
    import demucs_onnx  # noqa: PLC0415

    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="apk-onnx-ref-") as tmp_dir:
        tmp_wav = Path(tmp_dir) / "mix.wav"
        sf.write(str(tmp_wav), audio.T, SAMPLE_RATE, subtype="FLOAT")
        return demucs_onnx.separate(
            str(tmp_wav),
            output_dir=str(output_dir),
            model=MODEL_NAME,
            precision=PRECISION,
            output_format=OUTPUT_FORMAT,
        )


# ---------------------------------------------------------------------------
# Verificação (--verify)
# ---------------------------------------------------------------------------

def rms_dbfs(samples: np.ndarray) -> tuple[float, float]:
    """RMS (linear) e RMS em dBFS (referência full scale = 1.0)."""
    if samples.size == 0:
        return 0.0, float("-inf")
    mean_square = float(np.mean(np.square(samples.astype(np.float64))))
    rms = math.sqrt(mean_square)
    if rms <= 0.0:
        return 0.0, float("-inf")
    return rms, 20.0 * math.log10(rms)


def verify_outputs(output_dir: Path, target_seconds: float) -> bool:
    """Verifica: exatamente 6 arquivos, 44.1 kHz, estéreo, duração ±0.1 s,
    RMS acima de -60 dBFS por stem. Imprime RMS medido por stem."""
    problems: list[str] = []
    output_dir = Path(output_dir)

    print(f"[verify] diretório: {output_dir}")
    print(f"[verify] duração esperada: {target_seconds:.3f} s "
          f"(tolerância ±{DURATION_TOLERANCE_S} s); "
          f"RMS mínimo: {RMS_THRESHOLD_DBFS} dBFS; 44100 Hz; estéreo; exatamente 6 arquivos")

    if not output_dir.is_dir():
        print(f"VERIFY FALHOU: diretório de saída inexistente: {output_dir}")
        return False

    files = sorted(p for p in output_dir.iterdir() if p.is_file())
    expected_names = sorted(f"{stem}.wav" for stem in STEMS)

    if len(files) != len(STEMS):
        problems.append(f"esperados exatamente 6 arquivos, encontrados {len(files)}: "
                        f"{[p.name for p in files]}")
    actual_names = sorted(p.name for p in files)
    if actual_names != expected_names:
        problems.append(f"nomes de arquivo inesperados: {actual_names}; "
                        f"esperado: {expected_names}")

    for stem in STEMS:
        wav_path = output_dir / f"{stem}.wav"
        if not wav_path.is_file():
            problems.append(f"{stem}: arquivo ausente: {wav_path}")
            continue
        try:
            info = sf.info(str(wav_path))
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{stem}: não foi possível ler cabeçalho WAV: {exc}")
            continue

        if info.samplerate != SAMPLE_RATE:
            problems.append(f"{stem}: taxa {info.samplerate} Hz != {SAMPLE_RATE} Hz")
        if info.channels != N_CHANNELS:
            problems.append(f"{stem}: {info.channels} canal(is) != 2 (estéreo)")

        duration = info.frames / float(info.samplerate) if info.samplerate else 0.0
        if abs(duration - target_seconds) > DURATION_TOLERANCE_S:
            problems.append(
                f"{stem}: duração {duration:.3f} s fora de ±{DURATION_TOLERANCE_S} s "
                f"da esperada {target_seconds:.3f} s"
            )

        try:
            data, _sr = sf.read(str(wav_path), dtype="float32", always_2d=True)
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{stem}: falha ao ler amostras: {exc}")
            continue
        rms, db = rms_dbfs(data)
        print(f"[verify] stem={stem} rms={rms:.6f} rms_dbfs={db:.2f} dBFS "
              f"duração={duration:.3f} s taxa={info.samplerate} canais={info.channels}")
        if not (db > RMS_THRESHOLD_DBFS):
            problems.append(
                f"{stem}: RMS {db:.2f} dBFS não está acima de {RMS_THRESHOLD_DBFS} dBFS "
                f"(rms={rms:.8f}); valor medido reportado, limiar não foi afrouxado"
            )

    if problems:
        print("VERIFY FALHOU")
        for problem in problems:
            print(f"  - {problem}")
        return False

    print("VERIFY OK")
    return True


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

class PtArgumentParser(argparse.ArgumentParser):
    """argparse com textos em português do Brasil."""

    def format_usage(self) -> str:  # type: ignore[override]
        return super().format_usage().replace("usage:", "uso:", 1)

    def format_help(self) -> str:  # type: ignore[override]
        help_text = super().format_help()
        for english, portuguese in (
            ("usage:", "uso:"),
            ("positional arguments:", "argumentos posicionais:"),
            ("options:", "opções:"),
        ):
            help_text = help_text.replace(english, portuguese)
        return help_text

    def error(self, message: str) -> None:  # type: ignore[override]
        translated = message
        if message.startswith("the following arguments are required: "):
            translated = "os seguintes argumentos são obrigatórios: " + message.split(": ", 1)[1]
        elif message.startswith("unrecognized arguments: "):
            translated = "argumentos não reconhecidos: " + message.split(": ", 1)[1]
        elif message.startswith("argument ") and ": invalid " in message:
            head, _, tail = message.partition(": invalid ")
            argument = head[len("argument "):]
            value = tail.split(": ", 1)[1] if ": " in tail else tail
            translated = f"argumento {argument}: valor inválido: {value}"
        elif message.startswith("argument ") and ": expected" in message:
            head, _, tail = message.partition(": expected")
            translated = f"argumento {head[len('argument '):]}: esperado{tail}"
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: erro: {translated}\n")


def build_parser() -> PtArgumentParser:
    parser = PtArgumentParser(
        prog=PROG,
        description=(
            "Separa uma música em 6 stems (drums, bass, other, vocals, guitar, piano) "
            "com o modelo htdemucs_6s (ONNX, precision=fp16weights). "
            "Um caminho = diretório de saída com entrada sintética; "
            "dois caminhos = arquivo de entrada + diretório de saída."
        ),
        epilog=(
            "Saída: OUT/{drums,bass,other,vocals,guitar,piano}.wav, 44.1 kHz, estéreo. "
            f"Modelo baixado em cache pela lib (repo {MODEL_REPO}, arquivo {MODEL_FILENAME})."
        ),
        add_help=False,
    )
    parser.add_argument("-h", "--help", action="help", help="mostrar esta ajuda e sair")
    parser.add_argument(
        "paths",
        nargs="+",
        metavar="CAMINHO",
        help="[ENTRADA] SAIDA — um caminho = só SAIDA (entrada sintética); "
             "dois caminhos = ENTRADA + SAIDA",
    )
    parser.add_argument(
        "--seconds",
        type=float,
        default=None,
        metavar="SEG",
        help="corta a entrada a partir do início; "
             f"com --synthetic define a duração da mistura sintética "
             f"(padrão {SYNTHETIC_DEFAULT_SECONDS:g} s); "
             "sem esta flag, entradas reais não são cortadas",
    )
    parser.add_argument(
        "--synthetic",
        action="store_true",
        help=f"gera mistura sintética estéreo 44.1 kHz broadband "
             f"(tons + rajadas de ruído + transientes; padrão {SYNTHETIC_DEFAULT_SECONDS:g} s "
             f"ou --seconds); com um único caminho a entrada sintética é implícita",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="verifica após a separação: exatamente 6 arquivos, 44.1 kHz, estéreo, "
             f"duração ±{DURATION_TOLERANCE_S} s dos segundos pedidos, "
             f"RMS acima de {RMS_THRESHOLD_DBFS} dBFS por stem; imprime VERIFY OK/VERIFY FALHOU",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    paths = [Path(p) for p in args.paths]
    if len(paths) > 2:
        parser.error(f"esperado no máximo 2 caminhos (ENTRADA SAIDA), recebido {len(paths)}")

    if args.seconds is not None and (not math.isfinite(args.seconds) or args.seconds <= 0):
        parser.error(f"--seconds deve ser um número positivo, recebido {args.seconds!r}")

    synthetic = bool(args.synthetic) or len(paths) == 1
    output_dir = paths[-1]

    if synthetic:
        n_seconds = args.seconds if args.seconds is not None else SYNTHETIC_DEFAULT_SECONDS
        audio = generate_synthetic_mix(n_seconds)
        source_desc = f"mistura sintética ({n_seconds:g} s, estéreo 44.1 kHz, broadband)"
    else:
        input_path = paths[0]
        if not input_path.is_file():
            print(f"{PROG}: erro: arquivo de entrada não encontrado: {input_path}", file=sys.stderr)
            return 2
        try:
            audio = load_input_audio(input_path, args.seconds)
        except Exception as exc:  # noqa: BLE001
            print(f"{PROG}: erro: falha ao ler '{input_path}': {exc}", file=sys.stderr)
            return 2
        if audio.shape[1] == 0:
            print(f"{PROG}: erro: entrada vazia após corte de {args.seconds} s: {input_path}",
                  file=sys.stderr)
            return 2
        source_desc = str(input_path)

    audio_seconds = audio.shape[1] / SAMPLE_RATE
    target_seconds = args.seconds if args.seconds is not None else audio_seconds

    print(f"entrada: {source_desc}")
    print(f"diretório de saída: {output_dir}")
    print(f"modelo: {MODEL_NAME} (precision={PRECISION}, output_format={OUTPUT_FORMAT})")
    print(f"ordem dos stems: {', '.join(STEMS)}")
    print(f"duração processada: {audio_seconds:.3f} s")

    # Garante o modelo em cache (a lib faz o download do Hugging Face se preciso)
    # e informa o caminho em cache.
    try:
        cached_model = model_cache_path()
        print(f"cache do modelo: {cached_model}")
    except Exception as exc:  # noqa: BLE001
        print(f"{PROG}: erro: não foi possível obter o modelo '{MODEL_REPO}/{MODEL_FILENAME}': {exc}",
              file=sys.stderr)
        return 2

    print("rodando separação...")
    started = time.perf_counter()
    try:
        run_separation(audio, output_dir)
    except Exception as exc:  # noqa: BLE001
        print(f"{PROG}: erro: separação falhou: {exc}", file=sys.stderr)
        return 1
    elapsed = time.perf_counter() - started

    rtf = elapsed / audio_seconds if audio_seconds > 0 else float("nan")
    print(f"tempo decorrido: {elapsed:.3f} s")
    print(f"áudio processado: {audio_seconds:.3f} s")
    print(f"RTF (fator de tempo real = tempo decorrido / áudio): {rtf:.4f}")
    print(f"6 stems escritos em: {output_dir}")

    if args.verify:
        ok = verify_outputs(output_dir, target_seconds)
        return 0 if ok else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
