// Retoque por IA (inpainting): refaz só a área selecionada. O resultado passa pela mesma garantia
// do Retoque manual — se qualquer pixel fora da seleção mudar, a alteração é cancelada.

import { useEffect, useState } from 'react'
import type { AiStatus } from '@shared/types'
import { forbiddenContent } from '@shared/ai'
import type { AtelierEngine } from './engine'
import { Section } from './Panels'
import { canvasToPng, confirmAiUse, pngToImageData } from '../aiGuard'
import { AiReadyBanner } from '../components/AiReadyBanner'

type Run = (fn: () => void | Promise<void>) => void

export function AiRetouchPanel({ engine, run }: { engine: AtelierEngine; run: Run }) {
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.forja.ai.status().then(setStatus).catch(() => setStatus(null))
  }, [])
  const sel = engine.selection
  const img = status?.image
  const disabledReason = !img ? 'Carregando…' : !img.ready ? img.reason : !sel ? 'Selecione a área que a IA deve refazer.' : null
  /** Serviços sem retoque por máscara (ex.: Pollinations): gera um padrão novo e preenche só a seleção. */
  const fillWithGenerated = () =>
    run(async () => {
      if (!sel) return
      const bad = forbiddenContent(prompt)
      if (bad) throw new Error(`O pedido cita "${bad}", que é proibido na Workshop.`)
      if (!prompt.trim()) throw new Error('Descreva o que a IA deve gerar para a área selecionada.')
      const b = sel.bounds()
      if (!b) throw new Error('A seleção está vazia.')
      await confirmAiUse('image', 1, 'Gerar e preencher a seleção')
      setBusy(true)
      try {
        const out = await window.forja.ai.image(`${prompt}. Flat seamless texture, no text, no logo.`, 768)
        const res = await pngToImageData(out)
        const src = new OffscreenCanvas(res.width, res.height)
        src.getContext('2d')!.putImageData(res, 0, 0)
        const patchCanvas = document.createElement('canvas')
        patchCanvas.width = engine.width
        patchCanvas.height = engine.height
        const g = patchCanvas.getContext('2d')!
        // corta a borda (marca de serviços grátis) e cobre a área da seleção
        const cut = Math.floor(res.width * 0.12)
        g.imageSmoothingQuality = 'high'
        g.drawImage(src, cut, cut, res.width - 2 * cut, res.height - 2 * cut, b.x, b.y, b.w, b.h)
        engine.commitPatch('Gerar e preencher (IA)', patchCanvas)
      } finally {
        setBusy(false)
      }
    })

  const apply = () =>
    run(async () => {
      if (!sel) return
      const bad = forbiddenContent(prompt)
      if (bad) throw new Error(`O pedido cita "${bad}", que é proibido na Workshop.`)
      if (!prompt.trim()) throw new Error('Descreva o que a IA deve fazer na área selecionada.')
      const b = sel.bounds()
      if (!b) throw new Error('A seleção está vazia.')
      await confirmAiUse('image', 1, 'O retoque por IA')
      setBusy(true)
      try {
        // Quadrado em volta da seleção, com margem para a IA entender o contexto.
        const W = engine.width
        const H = engine.height
        const side = Math.min(Math.max(W, H), Math.max(64, Math.round(Math.max(b.w, b.h) * 1.5)))
        const x0 = Math.max(0, Math.min(W - side, Math.round(b.x + b.w / 2 - side / 2)))
        const y0 = Math.max(0, Math.min(H - side, Math.round(b.y + b.h / 2 - side / 2)))
        const s = Math.min(side, W, H)
        const flat = engine.flatten(engine.meta.activeMapId)
        const crop = new OffscreenCanvas(s, s)
        const full = new OffscreenCanvas(W, H)
        full.getContext('2d')!.putImageData(flat, 0, 0)
        crop.getContext('2d')!.drawImage(full, x0, y0, s, s, 0, 0, s, s)
        // máscara: branco = refazer (Automatic1111); e a versão com transparência para a OpenAI
        const m = new ImageData(s, s)
        const ma = new ImageData(s, s)
        for (let y = 0; y < s; y++)
          for (let x = 0; x < s; x++) {
            const v = sel.data[(y + y0) * W + (x + x0)]
            const i = (y * s + x) * 4
            m.data[i] = m.data[i + 1] = m.data[i + 2] = v > 0 ? 255 : 0
            m.data[i + 3] = 255
            ma.data[i + 3] = v > 0 ? 0 : 255
          }
        const mc = new OffscreenCanvas(s, s)
        mc.getContext('2d')!.putImageData(m, 0, 0)
        const mac = new OffscreenCanvas(s, s)
        mac.getContext('2d')!.putImageData(ma, 0, 0)
        const out = await window.forja.ai.inpaint(await canvasToPng(crop), await canvasToPng(mc), `${prompt}. Flat texture, no text, no logo.`, s, await canvasToPng(mac))
        const res = await pngToImageData(out)
        const rc = new OffscreenCanvas(res.width, res.height)
        rc.getContext('2d')!.putImageData(res, 0, 0)
        const patch = document.createElement('canvas')
        patch.width = W
        patch.height = H
        const g = patch.getContext('2d')!
        g.imageSmoothingQuality = 'high'
        g.drawImage(rc, x0, y0, s, s)
        engine.commitPatch('Retoque por IA', patch)
      } finally {
        setBusy(false)
      }
    })

  return (
    <Section title="Retoque por IA" testId="ai-retouch">
      <AiReadyBanner kind="image" onReady={() => void window.forja.ai.status().then(setStatus)} />
      <p className="muted tiny">A IA refaz só a área selecionada; fora dela nada muda (conferido pixel a pixel). As ferramentas manuais continuam funcionando sem IA.</p>
      <textarea className="input sm" rows={2} placeholder="Ex.: troque por escamas geométricas na mesma paleta" value={prompt} aria-label="Pedido do retoque por IA" onChange={(e) => setPrompt(e.target.value)} />
      {img?.inpaint !== false ? (
        <button className="btn sm" disabled={!!disabledReason || busy} title={disabledReason ?? ''} onClick={apply}>
          {busy ? 'A IA está trabalhando…' : 'Refazer a seleção com IA'}
        </button>
      ) : (
        <button className="btn sm" disabled={!!disabledReason || busy} title={disabledReason ?? ''} onClick={fillWithGenerated}>
          {busy ? 'A IA está trabalhando…' : 'Gerar e preencher a seleção (IA)'}
        </button>
      )}
      {img?.ready && !img.inpaint && <p className="muted tiny">Este serviço não faz retoque por máscara: a IA gera um padrão novo e ele preenche só a seleção. Para retoque que respeita o que está em volta, use o Automatic1111 no seu PC.</p>}
      {disabledReason && <p className="muted tiny">{disabledReason}</p>}
    </Section>
  )
}
