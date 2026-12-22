import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.jsx'
import { clearAppCachesAndReload } from './utils/chunkRecovery'

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  clearAppCachesAndReload(false)
})

registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      setInterval(() => {
        registration.update()
      }, 10 * 60 * 1000)
    }
  }
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
