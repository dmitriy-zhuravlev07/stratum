import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './app/app.css'
import './app/ui/motion'
import { App } from './app/App'
import { Crash } from './app/Crash'

// Safari on a phone shows :active only on a page that listens to touches
document.addEventListener('touchstart', () => {}, { passive: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* the last line of defence: pages have their own, so this one catches the map and its chrome */}
    <Crash what="Stratum">
      <App />
    </Crash>
  </StrictMode>,
)
