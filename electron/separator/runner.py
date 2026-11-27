#!/usr/bin/env python3
"""Linha separator runner.

One JSON object on argv[1]:

    {"input": "/path/song.wav",
     "model": "mel_band_roformer_karaoke_gabox_v2.ckpt",
     "out": "/path/out",
     "modelDir": "/path/models"}

Emits one JSON object per line on stdout:

    {"type":"status","message":"..."}
    {"type":"files","files":["/path/out/vocals.wav", ...]}
    {"type":"error","message":"..."}

Output files are renamed to "<stem>.wav" so the renderer never has to parse
audio-separator's decorated filenames.
"""
import json
import os
import re
import sys

NICE = {
    'lead vocals': 'lead_vocals',
    'backing vocals': 'backing_vocals',
    'lead_vocal': 'lead_vocals',
    'back_vocal': 'backing_vocals',
    'hi hat': 'hh',
    'hi-hat': 'hh',
    'kick drum': 'kick',
}


def emit(obj):
    print(json.dumps(obj), flush=True)


def stem_from_filename(name):
    m = re.search(r'_\((.+?)\)_', name)
    if not m:
        base = os.path.splitext(os.path.basename(name))[0]
        m2 = re.match(r'(.+?)_\(', base)
        return (m2.group(1) if m2 else base).strip().lower().replace(' ', '_')
    raw = m.group(1).strip().lower()
    return NICE.get(raw, raw.replace(' ', '_'))


def main():
    if len(sys.argv) < 2:
        emit({'type': 'error', 'message': 'missing arguments'})
        return 2
    try:
        args = json.loads(sys.argv[1])
    except Exception as exc:
        emit({'type': 'error', 'message': 'bad arguments: %s' % exc})
        return 2

    try:
        import audio_separator  # noqa: F401
    except Exception as exc:
        emit({'type': 'error', 'message': 'audio-separator not installed: %s' % exc})
        return 3

    from audio_separator.separator import Separator

    out_dir = args['out']
    os.makedirs(out_dir, exist_ok=True)

    try:
        sep = Separator(
            output_dir=out_dir,
            model_file_dir=args.get('modelDir') or None,
            output_format='WAV',
            output_single_stem=None,
        )
        emit({'type': 'status', 'message': 'loading %s' % args['model']})
        sep.load_model(args['model'])
        produced = sep.separate(args['input'])
    except Exception as exc:  # noqa: BLE001
        import traceback
        emit({'type': 'error', 'message': str(exc), 'trace': traceback.format_exc()[-1200:]})
        return 4

    files = []
    for f in produced or []:
        src = f if os.path.isabs(f) else os.path.join(out_dir, f)
        if not os.path.exists(src):
            continue
        stem = stem_from_filename(os.path.basename(src))
        dst = os.path.join(out_dir, stem + os.path.splitext(src)[1].lower())
        try:
            if os.path.abspath(src) != os.path.abspath(dst):
                os.replace(src, dst)
        except OSError:
            dst = src
        files.append(dst)

    if not files:
        emit({'type': 'error', 'message': 'modelo não produziu arquivos'})
        return 5

    emit({'type': 'files', 'files': files})
    return 0


if __name__ == '__main__':
    sys.exit(main())
