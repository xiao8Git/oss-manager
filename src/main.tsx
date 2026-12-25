import { createRoot } from 'react-dom/client'
import { App } from './App'
import { desktopPlatform } from './platform'
import './styles/base.css'
import './styles/browser.css'
import './styles/dialogs.css'
import './styles/access.css'
import './styles/object-headers.css'
import './styles/updates.css'
import './styles/pages.css'

if (desktopPlatform === 'win' || desktopPlatform === 'mac') document.documentElement.dataset.platform = desktopPlatform
createRoot(document.getElementById('root')!).render(<App/>)
