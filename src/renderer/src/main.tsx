import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/styles.css'
import { App } from './app/App'
import { initRendererI18n } from './lib/i18n'

const root = document.getElementById('root')
if (root) {
  void initRendererI18n().then(() => {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  })
}
