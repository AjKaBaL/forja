// Confirmações e perguntas dentro do próprio app (em vez das caixas do Windows, que aparecem por
// cima de tudo e não funcionam para "digite um nome" no Electron).

import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'

interface Pending {
  kind: 'confirm' | 'prompt'
  message: string
  value: string
  okLabel: string
  resolve(v: string | null): void
}

const useDialogs = create<{ queue: Pending[] }>(() => ({ queue: [] }))

function open(p: Omit<Pending, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => useDialogs.setState((s) => ({ queue: [...s.queue, { ...p, resolve }] })))
}

/** Pergunta "sim ou não". Devolve true se a pessoa confirmar. */
export async function uiConfirm(message: string, okLabel = 'OK'): Promise<boolean> {
  return (await open({ kind: 'confirm', message, value: '', okLabel })) !== null
}

/** Pede um texto. Devolve null se a pessoa cancelar. */
export function uiPrompt(message: string, value = '', okLabel = 'OK'): Promise<string | null> {
  return open({ kind: 'prompt', message, value, okLabel })
}

export function DialogHost() {
  const queue = useDialogs((s) => s.queue)
  const cur = queue[0]
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (cur) setText(cur.value)
  }, [cur])
  if (!cur) return null
  const close = (v: string | null) => {
    useDialogs.setState((s) => ({ queue: s.queue.slice(1) }))
    cur.resolve(v)
  }
  return (
    <div className="modal-backdrop" onClick={() => close(null)}>
      <div className="modal app-dialog" role="dialog" aria-modal="true" aria-label="Confirmação" onClick={(e) => e.stopPropagation()} data-testid="app-dialog">
        <p className="dialog-message">{cur.message}</p>
        {cur.kind === 'prompt' && (
          <input
            ref={inputRef}
            className="input"
            autoFocus
            value={text}
            aria-label={cur.message}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') close(text)
              if (e.key === 'Escape') close(null)
            }}
          />
        )}
        <div className="row dialog-actions">
          <button className="btn" onClick={() => close(null)}>
            Cancelar
          </button>
          <button className="btn primary" autoFocus={cur.kind === 'confirm'} onClick={() => close(cur.kind === 'prompt' ? text : 'ok')}>
            {cur.okLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
