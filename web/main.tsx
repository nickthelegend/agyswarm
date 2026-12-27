import { createRoot } from 'react-dom/client'
import { start } from './api.js'
import { App } from './app.js'
import { remembered } from './lib.js'
import './style.css'

start()
document.documentElement.dataset.theme = remembered('theme') === 'light' ? 'light' : 'dark'

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
