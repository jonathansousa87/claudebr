import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { Gallery } from './components/Gallery'
import { applyTheme, readStoredTheme } from './hooks/useTheme'
import './theme.css'
import './styles/app.css'
import './styles/markdown.css'
import './styles/shell.css'

// O HTML já aplica o cache antes do bundle; este reforço cobre entradas via
// Vite/galleria e qualquer ambiente que não execute o script inline.
applyTheme(readStoredTheme())

// `/galeria` é a rota de desenvolvimento da U1: referência viva do front.
const isGallery = window.location.pathname === '/galeria'

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isGallery ? <Gallery /> : <App />}</StrictMode>,
)
