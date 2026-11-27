---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface brief — Linha (app shell)

**Scope:** the whole application screen (`src/App.tsx` and the components it mounts). One
surface: transport, patch column, timeline, inspector, separator sheet.

**Visitor mode:** operate. The user completes a task — import, separate, play, record, mix —
under low room light, in sessions of one to three hours.

**Audience and job:** a bedroom producer or instrumentalist on Windows/Linux. They arrive
with a song file and leave with a part recorded over it. They already know what a DAW does;
they must never hunt for the transport, the playhead, or a track's mute.

**Action:** drop audio, split it, arm a channel, record. **Proof/content:** four stems from
Demucs plus one recorded take, all on one clock. **Constraints:** offline, keyboard-first,
5+ tracks without scrolling tricks, no server.

**Chosen direction:** the chalkboard patch diagram. A rehearsal-room board where each
channel's signal path is chalked jack-to-jack. The world gives four things and no more:
type, palette, density, and the cable.

**Memorable moment:** the cable. Arming a channel makes its wire draw itself jack to jack in
one continuous stroke, and the take that lands is already outlined in that channel's chalk.

**Unresolved:** whether the Demucs sidecar ships enabled or opt-in on first run.

## Direction contract

**THESIS:** Linha is a patch bay you can hear. The session is drawn the way an engineer
chalks a signal path on the rehearsal-room board, and it refuses the category default of
neon glow on pure black.

**OWN-WORLD:** chalkboard green ground (`#1b241e`) under a faint overhead wash; chalk white
(`#e8e5d9`) type; five chalk sticks — clay `#dd6f55`, ochre `#d9b44a`, moss `#7fa06a`, slate
`#6f96b5`, mauve `#b48fb0`; 1px rules at 16% white, dotted beat grid at 68px; every control
a plain rectangle with a 1px stroke and no radius past 2px; the transport is a physical bar
at the bottom; a patch legend at the top binds color to instrument.

**STORY:** the visitor opens a song, sees four stems already patched in, arms their own
channel, hits space, and hears the reference underneath while their part records into a
fifth line.

**FIRST VIEWPORT:** top strip with the session name and the patch legend; left 196px patch
column drawing jack—cable—jack for each channel with its level; the timeline as a chalk
grid with clips outlined in their channel color, a 16px header, and a chalk waveform;
playhead a 1px chalk line with a triangular head; loop as dashed vertical rules; the
transport bar anchored at the bottom with 44px keys and a 24px mono position.

**FORM:** chosen form 1 of 7 (chalkboard patch diagram), seed:16e88d845b346731.

**FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish
review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
