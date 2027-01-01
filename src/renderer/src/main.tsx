import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import { setLang } from '@shared/i18n'
import { applyTheme, readTheme } from './theme'

setLang(window.forja.lang())
document.documentElement.lang = window.forja.lang()
applyTheme(readTheme())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
