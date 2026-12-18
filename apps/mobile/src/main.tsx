import { Capacitor } from '@capacitor/core'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Startup from './Startup.tsx'
import { nativeExperience } from './native/experience'
import { initSystemTypography } from './native/typography'
import './app.css'

if (Capacitor.getPlatform() === 'ios') document.documentElement.dataset.platform = 'ios'
initSystemTypography(nativeExperience)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Startup />
  </StrictMode>,
)
