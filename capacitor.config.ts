import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.linha.mobile',
  appName: 'Linha',
  webDir: 'dist-mobile',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#1b241e',
  },
  plugins: {
    SystemBars: {
      style: 'DARK',
      insetsHandling: 'css',
    },
  },
}

export default config
