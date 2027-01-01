// Barra de progresso global: aparece enquanto houver tarefa demorada (IA, extração do CS2, Steam…).
import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'

export function BusyBar() {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    const read = () => setLabel(document.documentElement.getAttribute('data-forja-busy'))
    read()
    const mo = new MutationObserver(read)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-forja-busy'] })
    return () => mo.disconnect()
  }, [])
  if (!label) return null
  return (
    <div className="busy-bar" role="status" aria-live="polite" data-testid="busy-bar">
      <div className="progress-bar indeterminate" />
      <span>{`${t(label)}…`}</span>
    </div>
  )
}
