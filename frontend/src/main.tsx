import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import 'leaflet/dist/leaflet.css'
import './index.css'
import { SessionGate } from './components/account/SessionGate'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionGate />
  </StrictMode>,
)
