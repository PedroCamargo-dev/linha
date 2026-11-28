---
name: Linha
description: DAW livre onde a separação de stems é o primeiro gesto da sessão.
colors:
  board: '#1b241e'
  board-raised: '#212c24'
  board-sheet: '#26312a'
  chalk: '#e8e5d9'
  chalk-muted: '#b9c2b6'
  chalk-dim: '#8b968b'
  chalk-line: 'rgba(232, 229, 217, 0.14)'
  chalk-line-strong: 'rgba(232, 229, 217, 0.28)'
  chalk-clay: '#dd6f55'
  chalk-ochre: '#d9b44a'
  chalk-moss: '#7fa06a'
  chalk-slate: '#6f96b5'
  chalk-mauve: '#b48fb0'
  chalk-bone: '#c9c0a4'
  chalk-teal: '#74a3a0'
  chalk-copper: '#b8745a'
  chalk-olive: '#8f9a5f'
  chalk-steel: '#6e7f9e'
  chalk-rose: '#c08a7a'
  chalk-sage: '#7d9c8a'
  chalk-lavender: '#9a8fb5'
typography:
  display:
    fontFamily: 'Archivo, system-ui, sans-serif'
    fontSize: '22px'
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: '-0.035em'
  title:
    fontFamily: 'Archivo, system-ui, sans-serif'
    fontSize: '14px'
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: '-0.01em'
  body:
    fontFamily: 'Archivo, system-ui, sans-serif'
    fontSize: '13px'
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: '0em'
  label:
    fontFamily: '"Archivo Narrow", sans-serif'
    fontSize: '9.5px'
    fontWeight: 600
    lineHeight: 1
    letterSpacing: '0.16em'
  data:
    fontFamily: '"Azeret Mono", ui-monospace, monospace'
    fontSize: '9px'
    fontWeight: 400
    lineHeight: 1
    letterSpacing: '0.04em'
rounded:
  flat: '0px'
  hair: '1px'
  chip: '2px'
  pill: '999px'
spacing:
  hair: '3px'
  tight: '6px'
  base: '9px'
  loose: '16px'
  gutter: '20px'
components:
  button:
    backgroundColor: 'transparent'
    textColor: '{colors.chalk}'
    rounded: '{rounded.hair}'
    padding: '0 12px'
    height: '28px'
  button-hover:
    backgroundColor: 'rgba(232, 229, 217, 0.08)'
  button-primary:
    backgroundColor: 'rgba(232, 229, 217, 0.06)'
    textColor: '{colors.chalk}'
    rounded: '{rounded.hair}'
    padding: '0 12px'
    height: '28px'
  transport-key:
    backgroundColor: 'transparent'
    textColor: '{colors.chalk}'
    rounded: '{rounded.hair}'
    size: '42px'
  transport-key-hover:
    backgroundColor: 'rgba(232, 229, 217, 0.06)'
  channel-key:
    backgroundColor: 'transparent'
    textColor: '{colors.chalk-dim}'
    rounded: '{rounded.hair}'
    size: '18px'
  channel-key-active:
    backgroundColor: '{colors.chalk}'
    textColor: '{colors.board}'
---

# Design System: Linha

## Overview

**Creative North Star: "The Chalkboard Patch Bay"**

Linha is drawn the way an engineer chalks a signal path on the rehearsal-room board. The
screen is a board, not a dashboard: a dark chalk-green ground, chalk-white type, and five
chalk sticks that identify instruments. Nothing glows. Depth comes from tone and from the
one-pixel rule, never from light.

The interface is dense because the work is dense. A channel shows its number, name,
source, signal path, level, mute/solo/arm and panorama in 208 by 112 pixels, and every one
of those is readable at a glance from a metre away. Decoration was cut in favour of
measurement: the ruler, the grid, the meters and the waveform are all information.

The world enters through exactly four things — type, palette, density, and the cable — and
never through the layout. Transport stays where a DAW user expects it, clips behave like
clips, and the one piece of theatre is the chalk cable that draws itself when a channel is
armed.

**Key Characteristics:**
- Chalkboard green ground (#1b241e) with a faint overhead wash and half-visible grain.
- Chalk-white type (#e8e5d9); a five-stick instrument palette; no second accent.
- 1px strokes, 0–2px radii, no drop shadows on working surfaces.
- Measurement as ornament: tabular numerals, dB values, bar beats, take numbers.
- One authored motion: the chalk cable drawing jack to jack, with a shallow sag so it reads as
  a wire lying on the board and never as a second fader.

## Colors

A restrained chalk palette: one ground, three grades of white, and five instrument sticks
that are only ever used as data.

### Primary
- **Calibration Clay** (#dd6f55): the recording and armed state, the vocal channel, the
  error border. It is the only warm signal in the interface.
- **Ochre Stick** (#d9b44a): the drums channel and the solo key. Never both at once.
- **Moss Stick** (#7fa06a): the bass channel; also the healthy status dot and the meter
  fill, where it means "signal present".
- **Slate Stick** (#6f96b5): the "other" stem channel.
- **Mauve Stick** (#b48fb0): the fifth and any further channel.
- **Bone Stick** (#c9c0a4): the guitar channel.
- **Teal Stick** (#74a3a0): a second vocal line (lead, backing, or a duplicated take).
- **Copper, Olive, Steel, Rose, Sage, Lavender** (#b8745a, #8f9a5f, #6e7f9e, #c08a7a,
  7d9c8a, #9a8fb5): the six drum pieces, one each — kick, snare, toms, hi-hat, ride,
  crash. They only appear when a drum stem has been split.

### Neutral
- **Board** (#1b241e): the ground of the whole application.
- **Board Raised** (#212c24): the separator sheet and floating panels.
- **Board Sheet** (#26312a): toast and transient surfaces.
- **Chalk** (#e8e5d9): primary text, playhead, transport position.
- **Chalk Muted** (#b9c2b6): secondary text, legend labels, body copy on the sheet.
- **Chalk Dim** (#8b968b): labels, source lines, disabled glyphs. Lowest legal value;
  never use a darker grey for text.
- **Chalk Line** (rgba(232,229,217,.14) / .28): every divider, border, and grid rule.

### Named Rules
**The One Stick Rule.** A channel's colour identifies the channel and nothing else. It may
appear on the chip, the cable, the clip outline, the waveform and the meter — never on a
button, a background fill, or an unrelated icon.

**The Split Stick Rule.** A session may hold twelve channels, so the stick palette is
thirteen wide: six for base stems, one for a second vocal line, six for drum pieces. A
sub-stem never borrows its parent's stick — once the drums are opened into six pieces,
every piece must be countable at a glance.

**The No Glow Rule.** Nothing emits light. No text-shadow, no coloured halo, no gradient
on a stroke. Emphasis is weight, size and position.

## Typography

**Display Font:** Archivo (with system-ui, sans-serif)
**Body Font:** Archivo (with system-ui, sans-serif)
**Label Font:** Archivo Narrow, uppercase, tracked
**Data Font:** Azeret Mono, tabular numerals

**Character:** A workhorse grotesque with an engineer's condensed voice for labels and a
squared mono for anything that will be compared column to column. The pairing is
functional: Archivo states, Narrow labels, Azeret measures.

### Hierarchy
- **Display** (500, 22px, 1.15, −0.035em): the first-run statement only. Never a page title
  inside a working session.
- **Title** (500, 14px, 1.1): the session name and the sheet header.
- **Channel** (500, 12.5px, 1, −0.01em): channel names in the patch column.
- **Body** (400, 13px, 1.6): sheet copy, constrained to 46ch.
- **Label** (600, 9.5px, 0.16em, uppercase): section labels, corner counts, button text.
- **Data** (400, 9px, 0.04em, tabular): timecode, bar beats, dB, sample rate, percentages.

### Named Rules
**The Tabular Rule.** Every number that can change is set in Azeret Mono with tabular
figures. Numbers never shift position when they change.

**The Nine Rule.** Labels never go below 9.5px and data never below 8.5px. There is no
ninth size.

## Layout

Three rows: a 60px header strip, a flexible work area, a 92px transport bar. The work area
is two columns: a 208px patch column that sticks to the left edge and a scrolling timeline.
Rows are 112px, the ruler 38px. The patch column and the ruler are both sticky, so a
session can be scrolled in both axes without losing the channel names or the clock.

Density is the point. Between 1024 and 1600px the timeline grows horizontally and nothing
reflows; below 1024 the patch column keeps its width and the legend truncates first. The
app targets desktop only — there is no phone layout, because a DAW without a pointer and a
timeline is a different product.

The board continues past the last channel: the grid, the patch column's rule and the
playhead run all the way to the transport bar, so the session never ends in a grey void.
The ruler counts bars (1, 3, 5 …); timecode belongs to the transport, where it is exact.

Spacing runs on a 3px hairline, 6px tight, 9px base scale. Anything larger is a section
break, not a preference.

## Elevation & Depth

Flat by default. Working surfaces have no shadow; depth is tonal — a hovered channel is
one step lighter (#1e2822), a selected channel one more (#202b24), an armed channel warmer
still (#232b22). The only shadow in the system is the separator sheet's directional cast
(`-28px 0 48px -24px rgba(0,0,0,.65)`), which exists to separate a sliding panel from the
timeline behind it.

### Named Rules
**The Flat Board Rule.** If a surface needs to feel "above" another, lighten it by one step.
A shadow on a working surface means something is broken.

## Shapes

Rectangles with a 1px stroke, radius 0 to 2px. Keys are 18×16 or 42×42. Chips are 6px
squares. The cable's jacks are the only circles in the working surface. Nothing is
pill-shaped except the "keeper" mark on a take.

Borders carry meaning: a clip's border is its channel colour at 56% and its fill is that
colour at 7%; the difference between a clip and its lane is a line, not a volume.

## Components

### Buttons
- **Shape:** 1px stroke, 1px radius, 28px tall, 12px padding.
- **Primary:** a 6% chalk wash inside the stroke — "the important one among equals", never
  a filled colour block.
- **Hover / Focus:** background to 8% chalk, border to 28%; focus is a 1px dashed chalk
  ring at 2px offset.
- **Ghost:** no stroke until hover. Used for "Fechar", "Verificar de novo", "Importar".

### Transport Keys
- **Shape:** 42×42, 1px stroke. Play is the one inverted key: chalk fill, board glyph.
- **States:** record is clay at 55% stroke when idle, clay fill when recording; loop and
  metronome fill at 12% chalk when on; disabled drops to 35% opacity with no cursor.

### Channel Key (M / S / ●)
- **Shape:** 18×16, 1px stroke, 8.5px Archivo Narrow 700.
- **States:** mute fills chalk with board text; solo fills ochre; arm fills clay and draws
  the cable.

### Patch Cell (signature)
The channel strip. Number, colour chip, editable name, source line, the chalk cable, the
three keys, fader with dB, panorama with L/C/R. 208×112. Hover lightens the surface by one
step; the channel number takes the channel colour on hover and when armed.

### Clip
Outlined in the channel colour, filled at 7%. A 16px header carries `T{take}`, the clip name
and the channel's dB. The body is a canvas waveform drawn from a min/max envelope with an
RMS core, so level reads as density and not only as height. Dragging snaps to the beat.

### Meter
Two 3px horizontal bars with a −6 dB tick at 78%. Moss fill. The empty track is 7% chalk —
present enough to be a scale, quiet enough to disappear.

### Master Group
Three labelled columns at the right of the transport — SAÍDA (stereo meter with a −6 dB
reference), ZOOM (− / +) and ENTRADA (audio interface select, sample rate, latency). Each
column carries a 9.5px caps label; nothing floats unlabelled.

### Help Popover
A 300px panel under the header, opened by "Atalhos". Keys are set as bordered mono caps,
the action in body text. It is the only place the shortcut vocabulary is taught, and it is
available at any time, not just on first run.

### First-run Schematic
The empty session pairs the statement with one file jack, a chalk trunk and six branches in
the six stick colours, each branch numbered 01–06 in Azeret Mono like the patch column. It
sits on a hairline frame, is a diagram and not a card, and never carries a caption: the copy
beside it is the only explanation.

### Separator Sheet
A 396px panel that slides in from the right over the timeline, board-raised, with a
directional shadow. Steps are labelled 1–3 (arquivo, modelo, motor) and it degrades
honestly: without Demucs it shows the `pip install demucs` command and the import path.

## Do's and Don'ts

### Do:
- **Do** keep every working surface flat, one step lighter for state.
- **Do** set every changing number in tabular mono, 8.5px or larger.
- **Do** use the channel colour only for that channel's identity.
- **Do** draw state as a line or a fill change, never as a glow.
- **Do** name the real thing in Portuguese: "Separar stems", "Arme um canal primeiro".

### Don't:
- **Don't** add a second accent colour; five sticks plus clay-as-state is the budget.
- **Don't** round a corner past 2px, except the keeper pill on a take.
- **Don't** use a drop shadow on the timeline, a clip, a channel or a button.
- **Don't** put a number below 8.5px, or a label below 9.5px.
- **Don't** colour text with a stick on a surface that is not that channel's row.
