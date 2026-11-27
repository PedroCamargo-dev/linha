# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Electron desktop shell shipped for Windows and Linux. The interface is HTML/CSS/Canvas
inside Chromium; native capability arrives through the Electron main process.

## Stack

delegated: Electron + React + TypeScript + Vite, Web Audio API for the engine, Canvas for
waveforms and the meter. The Demucs separator is a seam (`Separator` interface) with a
working import path and a simulated adapter in v1; a local Python sidecar
(`python -m demucs`) is documented, not implemented, in `docs/TD-backend.md`.

## Users

Bedroom producers, instrumentalists and students on Windows or Linux who want to practise
or write on top of a real recording but cannot justify a paid DAW. They already have a song
file and headphones. They are comfortable installing a Python package, not comfortable
with a server.

## Product Purpose

A free DAW built around one move: a song goes in, Demucs (htdemucs_6s) splits it into
vocals, drums, bass, other, piano and guitar, and those six lines land on the timeline
ready to be played, muted, looped and recorded against. Success is a musician opening a song and being inside the arrangement in
under a minute, with no export-then-import round trip.

## Positioning

Separation is the first step of the session, not an errand performed in another tool. The
stem split lives in the same transport as the instrument tracks, so the reference recording
and the part you are learning share one clock.

## Operating Context

Long evening sessions at a desk or with a laptop on the knees, headphones on, room light
low, screen doing most of the lighting. Sources are local files (wav, mp3, flac, ogg).
Sessions are interrupted and resumed. Users reach for the space bar, not the mouse. Demucs
is a `pip install` away and runs locally on CPU; a 4-minute song takes minutes, not
seconds, so waiting has to be legible.

## Capabilities and Constraints

- Unlimited audio tracks; each track holds any number of clips.
- Import audio by file picker or drag and drop.
- Stem separation against a `Separator` implementation: `ImportAdapter` (works today, the
  user supplies already-separated files) and `DemucsAdapter` (local `python -m demucs`,
  default model `htdemucs_6s`).
- Record from the default input device into an armed track.
- Per track: gain, pan, mute, solo, arm, colour, rename, delete.
- Transport: play, stop, seek, loop region, metronome, master level meter.
- No server, no account, no telemetry. Fully offline.
- Demucs itself is not bundled in v1: it is a documented seam and an optional local
  dependency.

## Brand Commitments

Name: **Linha**. Interface language: Brazilian Portuguese. Licence: free and open source.
Voice: plain, technical, unexcited — a studio assistant, not a mascot.

## Evidence on Hand

None. No customers, benchmarks, or press exist and none may be invented. Demo sessions and
stem names in the interface are synthetic and must read as demonstration material.

## Product Principles

1. Separation is the front door: the split is the session's first act, not a menu detour.
2. The clock never lies: what the playhead shows is what the ear hears.
3. Density over decoration: every pixel earns its place with information, not ornament.
4. Works offline, forever: no network call stands between a user and their own audio.
5. Keyboard first: every frequent action is reachable without the mouse.
