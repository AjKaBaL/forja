// "Gostou desta skin criada pela IA?" — a resposta vira dado na memória de design (no banco do
// app, no seu computador) e muda a escolha das próximas versões. Nada é enviado para fora.

import { useEffect, useState } from 'react'
import { parseMemory, recordFeedback, type DesignVariant, type Feedback } from '@shared/designMemory'
import { useStore } from '../store'

export function FeedbackCard({ projectId }: { projectId: number }) {
  const [variant, setVariant] = useState<DesignVariant | null>(null)
  const [done, setDone] = useState(true)
  useEffect(() => {
    let alive = true
    Promise.all([window.forja.projectData.get(projectId, 'autoVariant'), window.forja.projectData.get(projectId, 'autoFeedback')])
      .then(([v, f]) => {
        if (!alive) return
        setVariant((v as DesignVariant | null) ?? null)
        setDone(!!f)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [projectId])
  if (!variant || done) return null
  const answer = async (liked: Feedback) => {
    const mem = parseMemory(await window.forja.memory.get())
    await window.forja.memory.set(recordFeedback(mem, variant, liked))
    await window.forja.projectData.set(projectId, 'autoFeedback', {
      liked,
      at: new Date().toISOString()
    })
    setDone(true)
    useStore
      .getState()
      .notify(
        'success',
        liked === 'meio'
          ? 'Anotado: este estilo continua aparecendo, sem prioridade.'
          : liked
            ? 'Anotado: as próximas criações vão puxar mais para este estilo.'
            : 'Anotado: a Forja vai evitar este estilo nas próximas criações.'
      )
  }
  return (
    <div className="feedback-card" data-testid="feedback-card">
      <span className="tiny">
        <b>Avalie esta skin feita pela IA.</b> A Forja aprende com a resposta (fica só no seu computador).
      </span>
      <div className="row">
        <button className="btn xs" onClick={() => void answer(true)}>
          👍 Gostei
        </button>
        <button className="btn xs" onClick={() => void answer('meio')}>
          🤏 Mais ou menos
        </button>
        <button className="btn xs" onClick={() => void answer(false)}>
          👎 Não gostei
        </button>
        <button className="btn xs ghost" title="Fechar sem avaliar" aria-label="Fechar sem avaliar" onClick={() => setDone(true)}>
          ✕
        </button>
      </div>
    </div>
  )
}
