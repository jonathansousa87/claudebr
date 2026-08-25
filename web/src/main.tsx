import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { Gallery } from './components/Gallery'
import './theme.css'
import './styles/app.css'
import './styles/components.css'
import './styles/shell.css'

// `/galeria` é a rota de desenvolvimento da U1: referência viva do front.
const isGallery = window.location.pathname === '/galeria'

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isGallery ? <Gallery /> : <App />}</StrictMode>,
)
