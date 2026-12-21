import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/base.css'
import './styles/browser.css'
import './styles/dialogs.css'
import './styles/access.css'
import './styles/pages.css'

if (new URLSearchParams(location.search).get('desktop') === 'win') document.documentElement.dataset.platform = 'win'
createRoot(document.getElementById('root')!).render(<App/>)
