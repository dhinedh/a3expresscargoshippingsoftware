import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Auto-select number input contents on focus so users can type over 0 without backspacing
document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLInputElement | null;
  if (el && el.tagName === 'INPUT' && el.type === 'number') {
    el.select();
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
