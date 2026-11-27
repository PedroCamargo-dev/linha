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

## Separar stems

O app procura o Demucs no Python do sistema (aceita `LINHA_PYTHON` para apontar um
interpretador específico):

```bash
pip install demucs
```

Sem Demucs instalado o Linha continua útil: **Importar stems prontos** traz os arquivos
que você já separou, e **Sessão de exemplo** gera um take sintético para testar
transporte, loop e gravação.

## Interface de áudio

O seletor no canto inferior direito lista as entradas que o sistema oferece
(`enumerateDevices`). Escolha a interface antes de armar um canal; a gravação usa
exatamente essa entrada, sem cancelamento de eco nem ganho automático.

## Atalhos

| Tecla | Ação |
|---|---|
| `Espaço` | tocar / pausar |
| `R` | gravar no canal armado |
| `L` | ligar/desligar o loop |
| `K` | metrônomo |
| `T` | novo canal |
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
