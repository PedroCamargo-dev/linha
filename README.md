# Linha

DAW livre para tocar por cima. Uma música entra, o Demucs separa em vocal, bateria, baixo,
outros, piano e guitarra (`htdemucs_6s`), e as seis linhas caem na timeline prontas para
tocar, mutar, repetir e gravar contra elas.

- **Grátis e offline.** Nenhum servidor, nenhuma conta, nenhuma telemetria.
- **Windows e Linux.** Electron + React, interface em Canvas.
- **Demucs local.** A separação roda em Python na sua máquina (ver
  [`docs/TD-backend.md`](docs/TD-backend.md)).

## Rodar

```bash
npm install
npm run dev        # Vite + Electron
```

Só o front, no navegador (sem Demucs, sem diálogos nativos):

```bash
npm run dev:web    # http://localhost:5173
```

Build:

```bash
npm run build
npm run dist:linux # AppImage + deb
npm run dist:win   # nsis + portable
```

## Receitas de separação

| Receita | O que sai |
|---|---|
| **Voz separada** | vocal e **back-vocal** em canais próprios, mais guitarra, piano, baixo, bateria e outros |
| **Seis stems** | vocal, guitarra, piano, baixo, bateria, outros (`htdemucs_6s`) |
| **Bateria em peças** | os seis acima + bateria aberta em bumbo, caixa, tons, hi-hat, ataque e prato |
| **Um modelo só** | qualquer modelo do catálogo, sozinho |

Além disso, **qualquer canal pode ser re-separado**: escolha o canal, escolha um modelo 2-stem
e o Linha troca o canal pelos pedaços. É assim que se chega a mais stems do que os seis de
uma vez — e é o mecanismo que vai receber os modelos novos que aparecerem.

## Separar stems

O app procura o Demucs no Python do sistema (aceita `LINHA_PYTHON` para apontar um
interpretador específico):

```bash
pip install demucs
```

Para o back-vocal, a bateria em peças e os modelos RoFormer:

```bash
pip install audio-separator onnx onnx2torch
```

O back-vocal vem do **UVR-BVE** rodando na mixagem original: ele extrai a camada de vozes de
apoio, que fica 7–10 dB abaixo do vocal principal. Testado em duas músicas — a correlação
com o lead é baixa (r≈0,44) e a dinâmica é independente, ou seja, é uma camada de verdade e
não vazamento. Ele entra na sessão já com +1,6 dB de ganho.

> O caminho “karaokê no stem de vocal” **não** funciona: medido, devolve o lead inteiro e
> silêncio no resto (−21 dB abaixo). Está descartado.

> ⚠️ **Atenção:** em algumas distribuições o `audio-separator` pede `diffq`, que compila C e
> exige o pacote `-devel` do Python (`sudo dnf install python3.12-devel` no Fedora,
> `sudo apt install python3.12-dev` no Debian/Ubuntu).

Sem Demucs instalado o Linha continua útil: **Importar stems prontos** traz os arquivos
que você já separou, e **Sessão de exemplo** gera um take sintético para testar
transporte, loop e gravação.

## Interface de áudio

O seletor no canto inferior direito lista as entradas que o sistema oferece
(`enumerateDevices`). Escolha a interface antes de armar um canal; a gravação usa
exatamente essa entrada, sem cancelamento de eco nem ganho automático.

## Sessão em disco

**Salvar** (`Ctrl+S`) grava um arquivo `.linha` mais uma pasta `<nome>.audio/` ao lado, com
o áudio que a sessão usa. Buffers idênticos são gravados uma vez só e referenciados por
hash, então duplicar um canal não dobra o projeto. **Abrir** (`Ctrl+O`) devolve canais,
níveis, pan, loop, BPM e a posição dos clipes.

## Tocar mais devagar

O seletor **VEL** desce até 50% sem mudar o tom: o `ffmpeg atempo` re-renderiza cada buffer
e a timeline inteira é reescalada (BPM e clipes junto). Voltar a 100% sempre parte do áudio
original, então não acumula degradação. 15 s em 75% levam ~2 s para ficarem prontos.

## Exportar

**Exportar** abre as opções e renderiza **offline** — mais rápido que o tempo real, sem
depender do transporte. O grafo é o mesmo da reprodução: mute/solo (com grupos), fader,
pan, automação, envios pré/pós-fader e clipes de áudio e MIDI, com os mesmos fades e
crossfades de comp.

- **formato**: 16 bits PCM, 24 bits PCM ou 32 bits float
- **arquivo**: WAV, **FLAC** (lossless), **MP3 320k** ou **OGG Vorbis** (via ffmpeg; o menu
  desabilita o que o build não tiver e explica na hora de exportar)
- **trecho**: música inteira, **só o loop** ou **só o punch**
- **dither**: TPDF de 1 LSB (padrão), **TPDF + noise shaping** (realimentação de erro
  `1 − z⁻¹`, que empurra o ruído para as altas) ou nenhum; float não precisa
- **loudness**: sem normalizar, ou **−14 / −16 / −23 LUFS** (ITU-R BS.1770 com K-weighting e
  gating). O ganho é aplicado antes de codificar e limitado pelo teto de −0,3 dBFS; se o alvo
  exigir mais que isso, o relatório mostra a loudness realmente alcançada
- o relatório de exportação traz **LUFS integrado, true peak (dBTP, 4× oversampling) e LRA**
  (faixa de loudness, percentis 10–95 das loudness de curto prazo)
- **Mixagem**: um arquivo estéreo
- **Todos os canais**: um arquivo por canal, em lote, na mesma pasta

O trecho é recortado no motor de render: o material é agendado a partir do ponto pedido, a
automação é deslocada junto e o resultado começa exatamente no instante escolhido.

Medido nesta máquina: 15,2 s de áudio renderizados em **0,12–0,16 s** (~100× o tempo real),
com pico de −3,42 dB idêntico nos três formatos.

## Gravação

Com um canal armado, a entrada da interface é aberta para **medir nível** e, se você
quiser, para **monitorar** (`MON`). A monitoração vem desligada para não dar microfonia.

## Mapa de andamento

A régua aceita mudanças de andamento e de compasso ao longo da música:

- `Y` marca uma mudança **no playhead** — o marcador aparece na régua com o BPM
- o campo **BPM** edita exatamente o andamento que ele mostra: o marcador vigente no
  playhead; se nenhum marcador começou ainda, a sessão. O seletor **x/4**, na posição de um
  marcador, edita aquele marcador
- arraste o marcador para mover; clique direito remove
- a **grade**, o **metrônomo**, o **snap** e o contador `compasso.batido.tick` seguem o
  andamento vigente na posição, não o da sessão

Cada marcador começa um **compasso novo**, então a régua nunca acumula resto de batida.

### Sincronizar com a música

O botão **sinc**, ao lado do BPM, escuta as faixas (priorizando bumbo/caixa) e detecta o
andamento e onde cai o primeiro tempo. Ele só altera a sessão com **pelo menos 80% de
confiança** — abaixo disso avisa no rodapé e deixa o BPM como está, porque um andamento
errado moveria toda a grade, o metrônomo e o snap. Quando aceita, grava o BPM e um marcador
no primeiro tempo num único passo de desfazer.

Na primeira vez que o metrônomo é ligado numa sessão ainda em 128 BPM, a detecção roda
sozinha, com a mesma exigência de 80%; um andamento já ajustado à mão nunca é sobrescrito.

## Fades por clipe

Cada clipe tem fade de entrada e de saída configuráveis, com **alças nos cantos superiores**:
arraste para dentro para abrir o fade, para fora para fechar. O valor é em segundos, some no
cabeçalho gráfico (o triângulo escurecido) e vale igual na reprodução e no render offline.

Sem fade configurado, um corte continua com **4 ms** de de-click e uma emenda de comp com
**10 ms** de crossfade — o padrão não piora.

## Tom e duração por clipe

Com um clipe selecionado, a barra de edição tem:

- **tom −1 / tom +1** — muda o tom em semitons, mantendo a duração
- **esticar ÷1,5 / ×1,5** — muda a duração, mantendo o tom
- **original** — volta ao áudio de origem

O processamento é feito pelo ffmpeg com **Rubber Band** (queda para `asetrate` +`atempo`
quando o build não tem o filtro), sempre a partir do **áudio base**: mudar de novo não
acumula artefato. O clipe mostra `+3st 1.50×` no cabeçalho. O `.linha` guarda só o áudio
base mais `pitch`/`stretch` — o processado é recriado ao abrir.

Medido: 440 Hz → **881,1 Hz** com +12 st (2,000 s), **220,1 Hz** com −12 st (2,000 s),
**440,0 Hz em 3,000 s** com 1,5×, e **880,0 Hz em 3,000 s** com os dois.

Limites: o áudio entregue ao ffmpeg é 16-bit; o esticado só existe em estéreo; sem
Rubber Band a qualidade cai para o encadeamento asetrate/atempo.

## Multicanal

Cada faixa pode ser **mono/estéreo, 4.0 ou 5.1**, no painel **envios e dinâmica → multicanal**:

- os clipes da faixa são distribuídos por canal. Em **4.0**: 1/2 frente, 3/4 trás. Em **5.1**
  (ordem WAV): 1 FL, 2 FR, 3 FC, 4 LFE, 5 Ls, 6 Rs — centro e LFE são canais próprios, e o
  LFE não entra no cálculo de loudness
- cada par tem o **seu pan** (frente usa o pan do strip, traseiro tem controle próprio)
- o fader e o mudo/solo valem para os N canais; o compressor fica de fora em faixas largas
  (ele é estéreo)
- um envio para um destino largo pode escolher **qual par recebe**: frente (1/2), trás (3/4) ou
  o terceiro par no layout de 6 canais — o seletor aparece na linha do envio
- a monitoração passa pelo downmix do navegador; o render offline grava o arquivo com o
  número de canais da maior faixa

Medido: uma faixa 4.0 com quatro clipes, um tom por canal, gera um WAV de **4 canais** com
220/330/440/550 Hz em cada um (RMS 0,2473 igual); com o pan traseiro em L, o quarto canal fica
**silencioso** e o terceiro recebe os dois tons (RMS 0,3496).

## Sidechain (ducking)

Cada canal tem um **compressor de insert** com detector externo. No painel **C** do canal:

- **detector**: o próprio canal, ou *sidechain de outra faixa*
- **pré/pós**: o detector escuta a fonte antes ou depois do fader dela
- **limiar**, **razão**, **ataque**, **solta** e **saída** (makeup)

O sinal do detector **só abre o compressor** — ele não vai para a saída. O medidor no topo
do painel mostra a redução de ganho em tempo real, e isso vale também no render offline.

## MIDI e piano roll

`N` cria um clipe MIDI no canal selecionado (ou no último), com 4 compassos a partir do
playhead, e abre o **piano roll**:

- clique no grid cria uma nota na altura do clique, já encaixada na grade
- arraste a nota move tempo e altura; a alça da direita muda a duração
- clique direito apaga
- **quantizar** encaixa só o início; **quantizar fins** encaixa início e fim
- **velocity**: arraste a barra na lane **VEL** (ou `Alt` + arraste vertical na nota)
- **lanes de CC**: `CC1` abre o filtro, `CC7` é volume e `CC11` é expressão — clique cria um
  ponto, arraste move tempo/valor, clique direito apaga
- a grade é a do **mapa de andamento**: batida/compasso valem na posição do clipe

Cada canal tem um sintetizador simples (triângulo/serra/quadrada/seno) com corte de filtro.
As notas são agendadas pelo mesmo lookahead do áudio, então loop, punch e automação valem
igual. Duplo clique num clipe MIDI reabre o piano roll; `Esc` fecha.

### Gravar MIDI de um controlador

No cabeçalho do piano roll: **MIDI in** abre o Web MIDI e lista os dispositivos (a permissão é
concedida pelo app), **● gravar** começa a capturar e **quantizar** encaixa as notas na parada.

- o canal precisa estar **armado** (● no strip) e um clipe MIDI aberto
- cada nota é posicionada pelo carimbo de tempo do evento convertido para a timeline, não
  pelo momento em que o handler rodou
- parar pelo botão, pelo `Espaço` ou pelo fim do transporte fixa o take; tudo entra num
  único `commit`, então `Ctrl+Z` desfaz a gravação inteira
- sem quantizar, o take fica exatamente onde você tocou

Limites honestos: o instrumento é um oscilador por nota, não um sampler; não há monitoração
da entrada MIDI pelo sintetizador, nem gravação em loop.

## Atalhos

| Tecla | Ação |
|---|---|
| `Espaço` | tocar / pausar |
| `R` | gravar no canal armado |
| `L` | ligar/desligar o loop |
| `K` | metrônomo |
| `T` | novo canal |
| `S` | dividir o clipe no playhead |
| `D` | duplicar o canal |
| `C` | comp: promover o take selecionado na janela |
| `P` | ligar/desligar o punch |
| `[` / `]` | marcar punch in / out |
| `M` | marcador no playhead |
| `Y` | mudança de andamento no playhead |
| `N` | novo clipe MIDI no canal |
| `Esc` | fechar piano roll e painéis |
| `Ctrl+S` | salvar a sessão |
| `Ctrl+O` | abrir uma sessão |
| `Home` | voltar ao início |
| `Delete` | apagar o clipe selecionado |
| `+` / `−` | zoom horizontal |
| `Ctrl` + roda | zoom horizontal |
| arrastar no ruler | mover o playhead |
| `Shift` + arrastar no ruler | marcar o trecho do loop |

Clicar num clipe o seleciona; arrastar move, com encaixe no tempo (batida).

Para desenvolvimento, `?demo=1` abre a sessão sintética sem precisar de arquivo:

```bash
npm run dev:web
# http://localhost:5173/?demo=1
```

## Atalhos e temas (JSON)

Dois arquivos em `~/.config/Linha/settings/`, criados com os padrões na primeira abertura:

`keymap.json` — só precisa das linhas que você muda:

```json
{ "split": "j", "record": "ctrl+r", "zoomIn": "]" }
```

`theme.json` — qualquer variável de cor do sistema:

```json
{ "c1": "#22cc88", "board": "#141a16", "chalk": "#f2efe6" }
```

Na prática você não precisa editar à mão: o painel **Atalhos** é um editor. Clique na tecla,
pressione a nova, e ela é gravada no arquivo na hora. Se a tecla já pertence a outra ação, o
editor recusa e mostra qual é — duas ações na mesma tecla deixariam uma inalcançável. `Esc`
cancela, **Restaurar padrão** reescreve os padrões e **Recarregar** relê o disco. Se você
editar o arquivo e criar um conflito, o painel avisa qual tecla está duplicada.

O tema vale para o app inteiro (`--board`, `--chalk`, `--c1`…`--c5`, `--line`, `--danger`) e é
aplicado como custom property no `:root`.

### Perfil por projeto

Com uma sessão salva, o painel ganha **"neste projeto"**: ligado, as mudanças de atalho vão
para `<sessão>.profile/keymap.json` (e o tema para `theme.json` ao lado), em vez de irem para
`~/.config/Linha/settings/`. Ao abrir a sessão, o perfil do projeto é lido antes do global —
dois projetos podem ter a mesma tecla em ações diferentes. Desligar a caixa volta a gravar no
global, mas não apaga o perfil que já está na pasta.

## Scripts

Arquivos `.js` em `~/.config/Linha/scripts` rodam com a API `linha.*`: `tracks()`, `setGain`,
`setPan`, `setMute`, `setSolo`, `rename`, `addMarker`, `setBpm`, `seek`, e `log()` para ver a
saída no painel. Tudo que um script muda entra no histórico do `Ctrl+Z`.

## Desempenho e limites

Medido nesta máquina (Linux, 48 kHz, janela Electron) com um projeto sintético de clipes
idênticos:

| Cenário | Montar grafo | Iniciar play | Relógio de áudio |
|---|---|---|---|
| 100 faixas (200 clipes) | 5,7 ms | 9 ms | 1,000× |
| 200 faixas (400 clipes) | 12,6 ms | 16,7 ms | 1,000× |
| 500 faixas (1000 clipes) | 35,8 ms | 43 ms | 0,606× |
| 50 faixas com compressor em todas | 8,6 ms | 4,5 ms | 1,000× |

- montar o grafo de novo com o mesmo projeto cai para **1,6 ms** (é incremental, não recria)
- render offline de 200 faixas: 4 s de música em **0,92 s** (4,3× o tempo real); 500 faixas
  em 2 s: 1,22 s (1,6×)
- latência reportada pelo navegador: `baseLatency` 10,7 ms, `outputLatency` 32 ms
- **contador de falhas**: o rodapé mostra "sem falhas" ou o número de vezes em que o relógio
  de áudio ficou mais de 25 ms atrás do tempo real durante o transporte (é o que o Chromium
  permite medir; ele não expõe contador de underrun). Medido: 50 e 200 faixas → **0 falhas**
  em 7,7 s; 500 faixas → **27 falhas** (209/min, atraso máximo 146 ms)
- o compressor só entra no grafo quando está ligado — antes, 200 worklets ociosos deixavam a
  reprodução a 0,29× do tempo real; sem eles, 1,00×

O `process()` dos worklets é auditado por teste: nenhuma alocação no caminho por bloco. O
capturador aloca só no `flush` (a cada 8192 amostras) e o medidor do compressor reaproveita
o mesmo objeto de mensagem.

Limites honestos: **acima de ~200 faixas simultâneas** o relógio começa a atrasar; não há
ASIO/JACK (o navegador usa o backend do sistema), então latência e tamanho de buffer são os
que o Chromium escolher. Web Audio não expõe contador de underruns — a evidência é o relógio
de áudio contra o relógio de parede, contado no rodapé.

### Plugins (decisão adiada)

O item "suporte a plugins" (VST3/AU/CLAP, compensação de latência, isolamento de crash) **não
está implementado e a decisão foi adiar, não dropar**. Não existe caminho dentro do Chromium:
carregar binário nativo exige um processo host em C++ falando com o grafo por IPC/SharedArrayBuffer,
e PDC exige compensar atraso por amostras — nada disso é exposto pelo Web Audio. Quando for
retomado, o escopo mínimo é: host VST3 separado, editor de parâmetros próprio, PDC no motor e
reaper de crash. Até lá, o fluxo é exportar stems, processar em outro host e reimportar.

## Estrutura

```
electron/
  main.cjs          janela, diálogos, spawn do Demucs, IPC
  preload.cjs       window.linha
src/
  audio/engine.ts   transporte, grafo de áudio, loop, metrônomo, gravação
  audio/peaks.ts    envelope min/max + RMS para as waveforms
  audio/demo.ts     sessão sintética de 8 compassos
  components/       patch (canais), timeline, transporte, folha de separação
  lib/              formato de tempo/dB, fábricas de projeto
  styles/           tokens e layout
docs/TD-backend.md  plano do back-end e como plugar
```

## Licença

MIT.
