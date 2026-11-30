# Linha DAW

**DAW livre para separação de stems com IA**

O Linha é uma estação de trabalho de áudio digital (DAW) open-source focada em uma única tarefa: separar músicas em stems usando o modelo Demucs. Importe um arquivo de áudio, clique em "Separar", e obtenha vocais, bateria, baixo, guitarra, piano e outros instrumentos em faixas separadas, prontas para mixagem e edição.

![Versão](https://img.shields.io/github/v/release/PedroCamargo-dev/linha)
![Licença](https://img.shields.io/badge/license-Non--Commercial-blue)
![Plataformas](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey)

---

## ✨ Recursos

- **Separação automática de stems**: vocal, bateria, baixo, guitarra, piano e outros (`htdemucs_6s`)
- **Interface intuitiva**: arraste um arquivo e clique em "Separar"
- **Timeline multi-track**: edite e mixe as stems separadas
- **Metronomo integrado**: mantenha o tempo durante gravações
- **Detecção de BPM**: analyze o tempo da música automaticamente
- **Exportação flexível**: salve stems individuais ou o mix final

---

## 📦 Instalação

### Windows (.exe)

1. Baixe o instalador `.exe` na [página de releases](https://github.com/PedroCamargo-dev/linha/releases)
2. Execute o instalador e siga as instruções
3. Abra o Linha no menu Iniciar

### Linux (AppImage, .deb, .rpm)

#### AppImage (recomendado - funciona em qualquer distro)

```bash
# Baixe o AppImage
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/Linha-0.2.0.AppImage

# Torne executável
chmod +x Linha-0.2.0.AppImage

# Execute
./Linha-0.2.0.AppImage
```

#### Debian/Ubuntu (.deb)

```bash
# Baixe o pacote
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/linha_0.2.0_amd64.deb

# Instale
sudo dpkg -i linha_0.2.0_amd64.deb
sudo apt-get install -f  # resolve dependências

# Execute
linha
```

#### Fedora/RHEL (.rpm)

```bash
# Baixe o pacote
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/linha-0.2.0.x86_64.rpm

# Instale
sudo dnf install linha-0.2.0.x86_64.rpm

# Execute
linha
```

---

## 📱 Android (APK)

A versão Android usa o mesmo motor Demucs em ONNX, portado para Kotlin, e roda
como um app Capacitor separado (`app.linha.mobile`). O app desktop (Electron)
**não mudou**: `npm run dev`, `npm run dist:linux` e `npm run dist:win`
continuam iguais.

### Requisitos

- **Android 8.0+** (API 26).
- **6 GB de RAM recomendados.** Em aparelhos de 4 GB o app avisa que a
  separação pode falhar: o `lmkd` pode encerrar o processo durante o ONNX
  (RSS de ~3 GB observado no emulador de 4 GB). Abaixo de 3,5 GiB a separação
  é bloqueada; importar e ouvir continuam liberados.
- **Espaço livre:** cerca de 1,2 GB para importar os 10 minutos máximos com o
  modelo já baixado (o áudio de trabalho ocupa bem mais que o arquivo
  original).

### Instalar

1. Gere ou baixe `release/linha-0.3.0-debug.apk`.
2. No aparelho, permita instalar apps de fontes desconhecidas para o app de
   arquivos/navegador usado para abrir o APK.
3. Abra o APK e confirme a instalação. Via `adb`:

   ```bash
   adb install -r release/linha-0.3.0-debug.apk
   ```

### Primeira execução e limites

- Na **primeira execução** o app baixa o modelo `htdemucs_6s_fp16weights.onnx`
  (**136 MB**). É preciso internet só nessa hora; o download é retomável.
- Depois do download, o app funciona **offline**.
- Arquivos de até **10 minutos** (600 s) podem ser importados; acima disso o
  app recusa antes de copiar.
- O resultado são 6 stems (vocal, bateria, baixo, outros, piano e guitarra),
  com player sincronizado, mute/solo, volume/pan, timeline e compartilhamento
  do mix ou de um stem individual.

### Build (desenvolvedores)

Pré-requisitos: Node.js, JDK 21 e Android SDK 36 — o passo a passo local está
em [`docs/android-setup.md`](docs/android-setup.md).

```bash
npm install
npm run apk     # build:mobile + cap sync + ./gradlew assembleDebug
# APK: release/linha-0.3.0-debug.apk
```

Testes JVM do port Kotlin:

```bash
npm run android:test   # ./gradlew testDebugUnitTest
```

Os números do teste golden (Kotlin × Python), o E2E no emulador e o checklist
pendente de aparelho físico estão em
[`docs/apk-validation.md`](docs/apk-validation.md).

---

## ⚙️ Requisitos do Sistema

### Mínimos

| Componente | Windows | Linux |
|------------|---------|-------|
| **Sistema Operacional** | Windows 10 (64-bit) | Ubuntu 20.04+, Fedora 36+, Debian 11+ |
| **CPU** | Intel Core i3 / AMD Ryzen 3 (2 cores, 2.4 GHz) | Intel Core i3 / AMD Ryzen 3 (2 cores, 2.4 GHz) |
| **RAM** | 8 GB | 8 GB |
| **Espaço em Disco** | 2 GB (app + runtime) | 2 GB (app + runtime) |
| **GPU** | Não requerida (CPU only) | Não requerida (CPU only) |
| **Internet** | Necessária na 1ª separação (baixa o modelo ~800 MB) | Necessária na 1ª separação (baixa o modelo ~800 MB) |
| **Python** | **Não necessário** (embutido no app) | **Não necessário** (embutido no app) |

### Recomendados

| Componente | Windows | Linux |
|------------|---------|-------|
| **CPU** | Intel Core i5 / AMD Ryzen 5 (4+ cores, 3.0 GHz) | Intel Core i5 / AMD Ryzen 5 (4+ cores, 3.0 GHz) |
| **RAM** | 16 GB | 16 GB |
| **Espaço em Disco** | 5 GB (app + runtime + cache de modelos) | 5 GB (app + runtime + cache de modelos) |
| **GPU** | NVIDIA GTX 1060+ (aceleração CUDA opcional) | NVIDIA GTX 1060+ (aceleração CUDA opcional) |
| **Python** | **Não necessário** (embutido no app) | **Não necessário** (embutido no app) |

### Performance de Separação

| Configuração | Tempo para música de 3 minutos |
|--------------|-------------------------------|
| CPU (Intel i5) | ~2-3 minutos |
| GPU (NVIDIA GTX 1060) | ~30-45 segundos |
| GPU (NVIDIA RTX 3060) | ~15-20 segundos |

---

## 🔧 O Demucs já vem embutido

**Não é preciso instalar Python, PyTorch nem Demucs.** Todo o motor de separação é empacotado junto com o app (sidecar `linha-sep`), então basta instalar o Linha e usar.

### Primeira separação (baixa o modelo)

Na **primeira vez** que você clicar em "Separar", o Linha baixa automaticamente o modelo de IA para a pasta de cache do usuário:

- Tamanho: **~800 MB** (modelo `htdemucs_6s`)
- Requer **internet apenas nessa primeira vez**
- Fica salvo localmente (`~/.cache/torch` no Linux, `%USERPROFILE%\.cache\torch` no Windows) e é reutilizado nas próximas separações

> ⚠️ **Atenção:** sem internet na primeira separação, a operação falha. As separações seguintes funcionam 100% offline.

### Aceleração por GPU (opcional, avançado)

O build oficial usa **PyTorch CPU-only** para funcionar em qualquer máquina. Se você tem uma GPU NVIDIA e quer separação muito mais rápida, pode apontar o Linha para uma instalação própria do Demucs com CUDA:

```bash
# 1) Instale o Demucs com CUDA numa venv
python3 -m venv ~/.linha-cuda
source ~/.linha-cuda/bin/activate
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu121
pip install demucs

# 2) Aponte o Linha para esse Python
export LINHA_PYTHON=~/.linha-cuda/bin/python
./Linha-0.2.0.AppImage
```

Com `LINHA_PYTHON` definido, o app prioriza esse interpretador em vez do sidecar embutido.

### Verificação

Ao abrir o Linha, a tela inicial mostra o status do motor:

- ✅ **Demucs encontrado** - sidecar embutido carregado, tudo pronto
- ❌ **Demucs não encontrado** - sidecar ausente (build incorreto); reinstale o app

---

## 🎵 Como Usar

### 1. Importar Música

- Arraste um arquivo de áudio (MP3, WAV, FLAC, OGG) para a janela do Linha
- Ou use `File → Open` no menu

### 2. Separar Stems

1. Clique no botão **"Separar"** na barra de ferramentas
2. Escolha o modelo (padrão: `htdemucs_6s` - 6 stems)
3. Aguarde o processamento (veja progresso na barra inferior)
4. As stems aparecem automaticamente na timeline

### 3. Editar e Mixar

- **Mute/Solo**: clique nos ícones ao lado de cada track
- **Volume**: ajuste o slider de cada track
- **Pan**: controle left/right
- **Cortar/Dividir**: use a ferramenta de corte na timeline

### 4. Exportar

- `File → Export Mix` - exporta o mix final
- `File → Export Stems` - exporta cada stem separadamente

---

## 📚 Modelos Disponíveis

| Modelo | Stems | Velocidade | Qualidade |
|--------|-------|-----------|-----------|
| `htdemucs_6s` | 6 (vocal, drums, bass, guitar, piano, other) | Média | ⭐⭐⭐⭐⭐ |
| `htdemucs` | 4 (vocal, drums, bass, other) | Rápida | ⭐⭐⭐⭐ |
| `htdemucs_ft` | 4 (fine-tuned) | Lenta | ⭐⭐⭐⭐⭐ |

**Recomendação**: use `htdemucs_6s` para a maioria dos casos. Use `htdemucs` se precisar de velocidade.

---

## 🐛 Troubleshooting

### "Demucs não encontrado"

Esse erro indica que o sidecar embutido não foi encontrado — normalmente por um build empacotado incorretamente. Verifique se existe:

```bash
# Linux (dentro do AppImage extraído ou do pacote instalado)
ls /opt/Linha/resources/linha-sep/

# Windows
dir "C:\Program Files\Linha\resources\linha-sep"
```

Se a pasta estiver vazia, reinstale o app com o pacote oficial mais recente da [página de releases](https://github.com/PedroCamargo-dev/linha/releases). Como alternativa temporária, instale o Demucs manualmente e use `LINHA_PYTHON` (veja a seção de aceleração por GPU).

### A primeira separação falha / trava em 0%

A primeira execução baixa ~800 MB do modelo. Verifique:

- Conexão com internet ativa
- Espaço livre em disco (mínimo 1 GB adicional temporário)
- Firewall/proxy não bloqueando `download.pytorch.org` e `dl.fbaipublicfiles.com`

### Separação muito lenta

- **Use GPU**: instale PyTorch com CUDA (veja seção acima)
- **Use modelo mais rápido**: troque `htdemucs_6s` por `htdemucs`
- **Feche outros apps**: libere RAM e CPU

### "Out of memory" durante separação

- Feche outros aplicativos
- Use o modelo `htdemucs` (4 stems) em vez de `htdemucs_6s` (6 stems)
- Aumente a memória swap do sistema

### AppImage não executa no Linux

```bash
# Torne executável
chmod +x Linha-*.AppImage

# Se ainda não funcionar, instale FUSE:
sudo apt install fuse  # Debian/Ubuntu
sudo dnf install fuse  # Fedora
```

---

## 🏗️ Desenvolvimento

### Clonar e Configurar

```bash
git clone https://github.com/PedroCamargo-dev/linha.git
cd linha
npm install
```

### Rodar em Modo Desenvolvimento

```bash
npm run dev
```

Isso inicia o Vite (frontend) e Electron (backend) em modo hot-reload.

### Build Local

Para gerar pacotes com o Demucs **embutido**, primeiro construa o sidecar (precisa de Python 3.9+):

```bash
# Linux/macOS — instala torch CPU + demucs numa venv e gera resources/linha-sep/linha-sep
npm run build:sidecar

# Windows — idem, gera resources/linha-sep/linha-sep.exe
npm run build:sidecar:win
```

Depois empacote normalmente:

```bash
# Linux
npm run dist:linux

# Windows
npm run dist:win
```

Os pacotes são gerados em `release/`. O `electron-builder` copia `resources/linha-sep/` para dentro do app via `extraResources`, então o binário precisa existir **antes** do `dist:*`.

> 💡 No CI (`.github/workflows/build.yml`) o sidecar é construído automaticamente em cada plataforma antes do empacotamento — você não precisa fazer nada além de criar a tag.

#### Estrutura do sidecar

| Arquivo | Papel |
|---------|-------|
| `python/linha-sep.py` | Entrypoint congelado; imita `python -c` e `python -m demucs` |
| `python/linha-sep.spec` | Spec do PyInstaller (coleta demucs, torch, julius, etc.) |
| `python/requirements-sidecar.txt` | Versões pinadas (demucs + torch CPU) |
| `scripts/build-sidecar.sh` / `.ps1` | Build + cópia para `resources/linha-sep/` |

---

## 📄 Licença

Este projeto usa uma **licença non-commercial personalizada**. Veja o arquivo [LICENSE](LICENSE) para detalhes.

**Resumo**:
- ✅ Uso pessoal, educacional e modificações permitidos
- ❌ Uso comercial, venda ou sublicenciamento proibidos

Para licenciamento comercial, entre em contato: contato@linhadawer.com

---

## 🙏 Agradecimentos

- [Demucs](https://github.com/facebookresearch/demucs) - Facebook Research
- [Electron](https://www.electronjs.org/) - Framework de apps desktop
- [Vite](https://vitejs.dev/) - Build tool rápida
- [React](https://reactjs.org/) - UI library

---

## 📞 Suporte

- **Issues**: [GitHub Issues](https://github.com/PedroCamargo-dev/linha/issues)
- **Discussions**: [GitHub Discussions](https://github.com/PedroCamargo-dev/linha/discussions)
- **Email**: contato@linhadawer.com

---

**Feito com ❤️ pela comunidade open-source**