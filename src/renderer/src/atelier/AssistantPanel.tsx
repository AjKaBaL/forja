// Assistente de design (IA): conhece o projeto, a seleção, os mapas, as regras e a última Inspeção.
// Pode PROPOR alfinetes e seleções; só o usuário aplica (nunca altera arquivos sozinho).

import { useEffect, useRef, useState } from 'react'
import type { AiChatMessage, FinishStyleInfo, Project, RulesFile } from '@shared/types'
import { assistantSystem, forbiddenContent, parseAssistant, type AssistantAction } from '@shared/ai'
import type { InspectionReport } from '@shared/inspection'
import { rectMask } from '@shared/imaging/mask'
import type { AtelierEngine } from './engine'
import { confirmAiUse } from '../aiGuard'
import { AiReadyBanner } from '../components/AiReadyBanner'

type Run = (fn: () => void | Promise<void>) => void

interface Turn {
  role: 'user' | 'assistant'
  content: string
  actions?: AssistantAction[]
}

const QUICK = ['Sugira três paletas para este projeto', 'Melhore o contraste da área selecionada (o que fazer?)', 'Encontre elementos pequenos demais', 'Liste as correções antes de publicar']

export function AssistantPanel({ engine, project, style, rules, run, onGo }: { engine: AtelierEngine; project: Project; style: FinishStyleInfo | null; rules: RulesFile | null; run: Run; onGo(x: number, y: number): void }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    window.forja.projectData.get<{ turns: Turn[] }>(project.id, 'assistant').then((d) => d && setTurns(d.turns))
  }, [project.id])
  useEffect(() => {
    // em Chromium novo scrollIntoView devolve uma Promise: o efeito não pode devolvê-la ao React
    void endRef.current?.scrollIntoView({ block: 'end' })
  }, [turns])

  const context = async (): Promise<string> => {
    const m = engine.meta
    const sel = engine.selection?.bounds()
    const insp = await window.forja.projectData.get<InspectionReport>(project.id, 'inspection')
    const refs = await window.forja.projectData.get<{ items: unknown[] }>(project.id, 'references')
    const know = (await window.forja.knowledge.list()).slice(0, 15)
    return [
      `Projeto: ${project.name} · arma ${project.weaponId} · estilo ${style?.name ?? project.finishStyle}${style && style.variant !== 'base' ? ` (${style.variant})` : ''} · tema "${project.theme}"`,
      `Textura: ${engine.width}×${engine.height} · mapas: ${m.maps.map((x) => `${x.id} (${x.layers.length} camadas)`).join(', ')} · mapa ativo ${m.activeMapId}`,
      sel ? `Seleção atual: x ${sel.x}, y ${sel.y}, ${sel.w}×${sel.h} px` : 'Sem seleção.',
      `Alfinetes abertos: ${m.pins.filter((p) => !p.resolved).map((p) => `"${p.text}" em (${Math.round(p.x)}, ${Math.round(p.y)})`).join('; ') || 'nenhum'}`,
      m.finish ? `Acabamento: semente ${m.finish.seed}, desgaste de prévia ${m.finish.previewWear}` : 'Acabamento: padrões oficiais',
      insp ? `Última Inspeção (nota ${insp.score}): ${insp.items.filter((i) => i.status !== 'ok').map((i) => `[${i.status}] ${i.title}${i.area ? ` área x${i.area.bounds.x} y${i.area.bounds.y} ${i.area.bounds.w}×${i.area.bounds.h}` : ''}`).join('; ') || 'tudo ok'}` : 'Inspeção ainda não rodada.',
      `Referências salvas: ${refs?.items.length ?? 0}`,
      rules ? `Regras principais: ${rules.rules.filter((r) => r.category === 'Arte' || r.category === 'Textura').map((r) => r.description).join(' | ').slice(0, 2500)}` : '',
      know.length ? `Base de conhecimento: ${know.map((k) => `${k.kind}: ${k.text}`).join(' | ').slice(0, 1500)}` : ''
    ].join('\n')
  }

  const send = (msg: string) =>
    run(async () => {
      const q = msg.trim()
      if (!q) return
      const bad = forbiddenContent(q)
      if (bad) throw new Error(`A pergunta cita "${bad}", que é proibido na Workshop.`)
      await confirmAiUse('text', 3000, 'O assistente')
      setBusy(true)
      try {
        const history: AiChatMessage[] = turns.slice(-8).map((t) => ({ role: t.role, content: t.content }))
        const raw = await window.forja.ai.chat([{ role: 'system', content: assistantSystem(await context()) }, ...history, { role: 'user', content: q }], true)
        const r = parseAssistant(raw, engine.width, engine.height)
        const next: Turn[] = [...turns, { role: 'user', content: q }, { role: 'assistant', content: r.reply, actions: r.actions }]
        setTurns(next)
        setText('')
        await window.forja.projectData.set(project.id, 'assistant', { turns: next.slice(-40) })
      } finally {
        setBusy(false)
      }
    })

  const apply = (a: AssistantAction) =>
    run(() => {
      if (a.type === 'pin') {
        const id = engine.addPin(a.x, a.y)
        engine.updatePin(id, { text: `${a.text} (assistente)` })
        onGo(a.x, a.y)
      } else {
        engine.setSelection(rectMask(engine.width, engine.height, { x: a.x, y: a.y, w: a.w, h: a.h }))
        onGo(a.x + a.w / 2, a.y + a.h / 2)
      }
    })

  return (
    <div className="side-tab-body assistant" data-testid="assistant-panel">
      <h3>Assistente</h3>
      <AiReadyBanner kind="text" />
      <p className="muted tiny">Conhece o projeto, a seleção, as regras e a última Inspeção. Ele só sugere: alfinetes e seleções são aplicados por você.</p>
      <div className="chat">
        {turns.length === 0 && <p className="muted tiny">Pergunte algo ou use uma das sugestões abaixo.</p>}
        {turns.map((t, i) => (
          <div key={i} translate="no" className={`bubble ${t.role}`}>
            <p>{t.content}</p>
            {t.actions?.map((a, k) => (
              <button key={k} className="btn sm" onClick={() => apply(a)}>
                {a.type === 'pin' ? `Criar alfinete: ${a.text}` : `Selecionar: ${a.label}`}
              </button>
            ))}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="theme-chips">
        {QUICK.map((q) => (
          <button key={q} className="chip-btn" disabled={busy} onClick={() => send(q)}>
            {q}
          </button>
        ))}
      </div>
      <textarea className="input sm" rows={2} value={text} aria-label="Mensagem para o assistente" placeholder="Pergunte ao assistente…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), send(text))} />
      <button className="btn sm primary" disabled={busy || !text.trim()} onClick={() => send(text)}>
        {busy ? 'Pensando…' : 'Enviar'}
      </button>
    </div>
  )
}
