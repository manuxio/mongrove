import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/styles.css'
import { App } from './app/App'
import { initRendererI18n } from './lib/i18n'
import { installPlatformApi } from './platform/install'
import { loadAppMode } from './platform/mode'

const root = document.getElementById('root')
if (root) {
  // Electron's preload provides `window.api`; in a browser it is created over the server
  // WebSocket (server mode) before anything uses it.
  installPlatformApi()
  void Promise.all([initRendererI18n(), loadAppMode()]).then(() => {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  })
}
