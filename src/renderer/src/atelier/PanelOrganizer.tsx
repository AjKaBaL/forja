// Organização dos painéis da aba "Editar": a pessoa escolhe a ordem e quais painéis aparecem.
// Fica guardado só neste computador (localStorage); "Restaurar padrão" volta ao original.

import { useState } from 'react'

export const PANEL_LABELS: Record<string, string> = {
  mapas: 'Mapas de textura',
  modelo: 'Modelo 3D e UV',
  acabamento: 'Acabamento e desgaste',
  camadas: 'Camadas',
  documento: 'Transformar e documento',
  retoque: 'Retoque',
  ia: 'Retoque por IA',
  alfinetes: 'Alfinetes'
}
export const DEFAULT_ORDER = Object.keys(PANEL_LABELS)
export interface PanelLayout {
  order: string[]
  hidden: string[]
}
const KEY = 'forja.panelLayout'

/** Normaliza o que veio guardado: ignora ids desconhecidos e acrescenta painéis novos no fim. */
export function normalizeLayout(raw: unknown): PanelLayout {
  const r = (raw ?? {}) as Partial<PanelLayout>
  const order = Array.isArray(r.order) ? r.order.filter((id) => DEFAULT_ORDER.includes(id)) : []
  // painéis novos entram na posição padrão deles (não no fim)
  DEFAULT_ORDER.forEach((id, i) => {
    if (!order.includes(id)) order.splice(Math.min(i, order.length), 0, id)
  })
  const hidden = Array.isArray(r.hidden) ? r.hidden.filter((id) => DEFAULT_ORDER.includes(id)) : []
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] }
}

export function readPanelLayout(): PanelLayout {
  try {
    return normalizeLayout(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return normalizeLayout(null)
  }
}

export function writePanelLayout(l: PanelLayout): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(l))
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

export function PanelOrganizer({ layout, onChange }: { layout: PanelLayout; onChange(l: PanelLayout): void }) {
  const [open, setOpen] = useState(false)
  const move = (i: number, d: number) => {
    const order = [...layout.order]
    const j = i + d
    if (j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    onChange({ ...layout, order })
  }
  const toggle = (id: string) => onChange({ ...layout, hidden: layout.hidden.includes(id) ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id] })
  return (
    <div className="panel-organizer" data-testid="panel-organizer">
      <button className="btn sm ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Fechar organização dos painéis' : `Organizar painéis${layout.hidden.length ? ` (${layout.hidden.length} oculto(s))` : ''}`}
      </button>
      {open && (
        <ul className="organizer-list">
          {layout.order.map((id, i) => (
            <li key={id} className="row">
              <label className="grow">
                <input type="checkbox" checked={!layout.hidden.includes(id)} onChange={() => toggle(id)} aria-label={`Mostrar ${PANEL_LABELS[id]}`} /> {PANEL_LABELS[id]}
              </label>
              <button className="btn sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Subir ${PANEL_LABELS[id]}`}>
                ↑
              </button>
              <button className="btn sm" disabled={i === layout.order.length - 1} onClick={() => move(i, 1)} aria-label={`Descer ${PANEL_LABELS[id]}`}>
                ↓
              </button>
            </li>
          ))}
          <li>
            <button className="btn sm" onClick={() => onChange(normalizeLayout(null))}>
              Restaurar padrão
            </button>
          </li>
        </ul>
      )}
    </div>
  )
}
