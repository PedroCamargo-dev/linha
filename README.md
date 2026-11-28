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
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/Linha-0.1.1.AppImage

# Torne executável
chmod +x Linha-0.1.1.AppImage

# Execute
./Linha-0.1.1.AppImage
```

#### Debian/Ubuntu (.deb)

```bash
# Baixe o pacote
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/linha_0.1.1_amd64.deb

# Instale
sudo dpkg -i linha_0.1.1_amd64.deb
sudo apt-get install -f  # resolve dependências

# Execute
linha
```

#### Fedora/RHEL (.rpm)

```bash
# Baixe o pacote
wget https://github.com/PedroCamargo-dev/linha/releases/latest/download/linha-0.1.1.x86_64.rpm

# Instale
sudo dnf install linha-0.1.1.x86_64.rpm

# Execute
linha
```

---

## ⚙️ Requisitos do Sistema

### Mínimos

| Componente | Windows | Linux |
|------------|---------|-------|
| **Sistema Operacional** | Windows 10 (64-bit) | Ubuntu 20.04+, Fedora 36+, Debian 11+ |
| **CPU** | Intel Core i3 / AMD Ryzen 3 (2 cores, 2.4 GHz) | Intel Core i3 / AMD Ryzen 3 (2 cores, 2.4 GHz) |
| **RAM** | 8 GB | 8 GB |
| **Espaço em Disco** | 2 GB (app + Demucs) | 2 GB (app + Demucs) |
| **GPU** | Não requerida (CPU only) | Não requerida (CPU only) |
| **Python** | 3.8+ (instalado separadamente) | 3.8+ (instalado separadamente) |

### Recomendados

| Componente | Windows | Linux |
|------------|---------|-------|
| **CPU** | Intel Core i5 / AMD Ryzen 5 (4+ cores, 3.0 GHz) | Intel Core i5 / AMD Ryzen 5 (4+ cores, 3.0 GHz) |
| **RAM** | 16 GB | 16 GB |
| **Espaço em Disco** | 5 GB (app + Demucs + cache de modelos) | 5 GB (app + Demucs + cache de modelos) |
| **GPU** | NVIDIA GTX 1060+ (aceleração CUDA) | NVIDIA GTX 1060+ (aceleração CUDA) |
| **Python** | 3.9+ com PyTorch CUDA | 3.9+ com PyTorch CUDA |

### Performance de Separação

| Configuração | Tempo para música de 3 minutos |
|--------------|-------------------------------|
| CPU (Intel i5) | ~2-3 minutos |
| GPU (NVIDIA GTX 1060) | ~30-45 segundos |
| GPU (NVIDIA RTX 3060) | ~15-20 segundos |

---

## 🔧 Configuração do Demucs

O Linha usa o [Demucs](https://github.com/facebookresearch/demucs) como motor de separação. Você precisa instalá-lo separadamente:

### Windows

```bash
# Instale Python 3.8+ de python.org
# Depois execute:
pip install demucs torch torchvision torchaudio
```

### Linux

```bash
# Ubuntu/Debian
sudo apt install python3 python3-pip
pip3 install demucs torch torchvision torchaudio

# Fedora
sudo dnf install python3 python3-pip
pip3 install demucs torch torchvision torchaudio
```

### Com Aceleração GPU (NVIDIA)

Se você tem uma GPU NVIDIA, instale o PyTorch com suporte CUDA para separação muito mais rápida:

```bash
# Substitua cu118 pela versão do seu CUDA (cu117, cu118, cu121)
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu118
pip install demucs
```

### Verificação

Após instalar o Demucs, abra o Linha. Na tela inicial, você verá:

- ✅ **Demucs encontrado** - tudo pronto para usar
- ❌ **Demucs não encontrado** - siga as instruções na tela para instalar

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

Certifique-se de que o Python está no PATH e o Demucs está instalado:

```bash
python3 -c "import demucs; print(demucs.__version__)"
```

Se der erro, reinstale:

```bash
pip install --upgrade demucs
```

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

```bash
# Linux
npm run dist:linux

# Windows
npm run dist:win

# macOS (em breve)
npm run dist:mac
```

Os pacotes são gerados em `release/`.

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