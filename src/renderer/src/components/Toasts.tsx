import { useStore } from '../store'
import { Icon } from './Icon'

export function Toasts() {
  const { toasts, dismiss } = useStore()
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span>{t.text}</span>
          <button className="icon-btn" onClick={() => dismiss(t.id)} aria-label="Fechar aviso">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
