// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about.
// Model/Diagnostics/About são placeholders mínimos (Tasks 5 e 15 substituem). Sem funcionalidade falsa.

import { useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import HomeScreen from './screens/HomeScreen'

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

  if (screen === 'home') {
    return (
      <HomeScreen
        onChooseMusic={noop}
        onOpenModel={() => setScreen('model')}
        onOpenDiagnostics={() => setScreen('diagnostics')}
        onOpenAbout={() => setScreen('about')}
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
