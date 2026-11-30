// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about.
// Model/Diagnostics/About são placeholders mínimos (Tasks 5 e 15 substituem). Sem funcionalidade falsa.

import { useEffect, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import { LinhaSeparator, formatModelStatus } from './lib/native'

export type Screen = 'home' | 'model' | 'diagnostics' | 'about'

const SCREEN_TITLE: Record<Exclude<Screen, 'home'>, string> = {
  model: 'Modelo',
  diagnostics: 'Diagnóstico',
  about: 'Sobre',
}

/** Temporário: Task 6 liga o seletor de música real. */
function noop() {}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home')
  // Status real do modelo (plugin LinhaSeparator); padrão quando indisponível.
  const [modelStatus, setModelStatus] = useState<string>(MODEL_STATUS_NOT_DOWNLOADED)

  useEffect(() => {
    let active = true
    LinhaSeparator.modelStatus()
      .then((info) => {
        if (active) setModelStatus(formatModelStatus(info))
      })
      .catch(() => {
        // sem plugin/navegador: mantém o padrão "Modelo ainda não baixado"
      })
    return () => {
      active = false
    }
  }, [])

  if (screen === 'home') {
    return (
      <HomeScreen
        onChooseMusic={noop}
        onOpenModel={() => setScreen('model')}
        onOpenDiagnostics={() => setScreen('diagnostics')}
        onOpenAbout={() => setScreen('about')}
        modelStatus={modelStatus}
      />
    )
  }

  return (
    <main className="mobile-board placeholder-screen">
      <ScreenHeader title={SCREEN_TITLE[screen]} onBack={() => setScreen('home')} />
      <p className="placeholder-note">Em construção.</p>
    </main>
  )
}
