import { createRoot } from 'react-dom/client'
import App from './ui/App'
import { boot } from './studio'

createRoot(document.getElementById('root')!).render(<App />)
void boot()
