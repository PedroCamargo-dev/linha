#!/usr/bin/env python3
"""Compara dois diretórios com os 6 stems WAV e imprime diferenças.

Uso:
    compare.py A B

Para cada stem (drums, bass, other, vocals, guitar, piano) imprime:
    stem=<nome> max_abs_diff=<x> duration_a=<s> duration_b=<s>

Usa `soundfile`; **sem reamostragem** — se as taxas de amostragem
diferirem, avisa explicitamente (amostras não são comparáveis entre si).
max_abs_diff é sempre numérico, calculado sobre a região sobreposta
em amostras brutas; se durações/amostras/canais diferirem, avisa.
"""
from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

# Ordem canônica de saída do modelo htdemucs_6s.
STEMS: tuple[str, ...] = ("drums", "bass", "other", "vocals", "guitar", "piano")

PROG = "compare.py"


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
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: erro: {translated}\n")


def read_stem(directory: Path, stem: str) -> tuple[np.ndarray, int, float]:
    """Lê `<directory>/<stem>.wav` -> (amostras float32 (n, canais), taxa, duração s)."""
    wav_path = directory / f"{stem}.wav"
    if not wav_path.is_file():
        raise FileNotFoundError(f"arquivo ausente: {wav_path}")
    data, sample_rate = sf.read(str(wav_path), dtype="float32", always_2d=True)
    duration = data.shape[0] / float(sample_rate) if sample_rate else 0.0
    return data, sample_rate, duration


def max_abs_diff(a: np.ndarray, b: np.ndarray) -> float:
    """Máx |a-b| sobre a região sobreposta (amostras e canais; sem padding)."""
    n_samples = min(a.shape[0], b.shape[0])
    n_channels = min(a.shape[1], b.shape[1])
    if n_samples == 0 or n_channels == 0:
        return float("nan")
    diff = np.abs(a[:n_samples, :n_channels].astype(np.float64)
                  - b[:n_samples, :n_channels].astype(np.float64))
    return float(np.max(diff)) if diff.size else float("nan")


def main(argv: list[str] | None = None) -> int:
    parser = PtArgumentParser(
        prog=PROG,
        description=(
            "Compara dois diretórios com os 6 stems WAV "
            "(drums, bass, other, vocals, guitar, piano). "
            "Imprime por stem: max_abs_diff, duration_a, duration_b. "
            "Sem reamostragem: se as taxas diferirem, avisa explicitamente."
        ),
        add_help=False,
    )
    parser.add_argument("-h", "--help", action="help", help="mostrar esta ajuda e sair")
    parser.add_argument("a", metavar="A", help="diretório A com os 6 WAVs")
    parser.add_argument("b", metavar="B", help="diretório B com os 6 WAVs")
    args = parser.parse_args(argv)

    dir_a = Path(args.a)
    dir_b = Path(args.b)
    for directory in (dir_a, dir_b):
        if not directory.is_dir():
            print(f"{PROG}: erro: diretório inexistente: {directory}", file=sys.stderr)
            return 2

    had_errors = False
    for stem in STEMS:
        try:
            audio_a, rate_a, duration_a = read_stem(dir_a, stem)
        except (FileNotFoundError, RuntimeError) as exc:
            print(f"stem={stem} erro={exc}", file=sys.stderr)
            had_errors = True
            continue
        try:
            audio_b, rate_b, duration_b = read_stem(dir_b, stem)
        except (FileNotFoundError, RuntimeError) as exc:
            print(f"stem={stem} erro={exc}", file=sys.stderr)
            had_errors = True
            continue

        notes: list[str] = []
        rates_differ = rate_a != rate_b
        if rates_differ:
            notes.append(
                f"AVISO: taxas de amostragem diferentes (a={rate_a} Hz, b={rate_b} Hz); "
                "sem reamostragem — amostras não são comparáveis entre si; "
                "max_abs_diff calculado só sobre a região sobreposta em amostras brutas"
            )

        lengths_differ = audio_a.shape[0] != audio_b.shape[0]
        if lengths_differ:
            notes.append(
                f"AVISO: número de amostras diferente (a={audio_a.shape[0]}, b={audio_b.shape[0]}); "
                "max_abs_diff calculado só sobre a região sobreposta"
            )

        if audio_a.shape[1] != audio_b.shape[1]:
            notes.append(
                f"AVISO: número de canais diferentes (a={audio_a.shape[1]}, b={audio_b.shape[1]}); "
                "max_abs_diff calculado só sobre os canais comuns"
            )

        diff = max_abs_diff(audio_a, audio_b)
        diff_str = "nan" if math.isnan(diff) else f"{diff:.9f}"

        print(f"stem={stem} max_abs_diff={diff_str} "
              f"duration_a={duration_a:.6f} duration_b={duration_b:.6f}")
        for note in notes:
            print(f"  {note}")

    return 1 if had_errors else 0


if __name__ == "__main__":
    sys.exit(main())
