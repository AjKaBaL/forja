// Ações sobre a área selecionada, no topo da aba Editar: mudar rápido (cor, luz, intensidade) e
// "Refazer este local" — a pessoa escreve o que quer ("um dragão aqui", "outro grafismo",
// "vermelho", "mais escuro") e a Forja refaz só dentro da seleção. O que ela não sabe fazer sozinha
// vai para a IA de imagem. Tudo passa pela garantia do Retoque (nada fora da seleção muda) e tem desfazer.

import { useState } from 'react'
import type { Project } from '@shared/types'
import { forbiddenContent } from '@shared/ai'
import { extractPalette, toHex, type Rgba } from '@shared/imaging/analysis'
import { Canvas, sideViewFromTexture, contrastPalette, LIVERY_LABELS, liveryDesign, projectDesign, projectionFrame, sideAspect, stickerOutline, autoContrast, type LiveryKind } from '@shared/livery'
import { badge, cutWhiteBackground, drawMotif, MOTIF_LABELS, opaqueFraction, type MotifKind } from '@shared/motifs'
import { planRedo, selectionSideBox } from '@shared/redo'
import { cropBorder } from '@shared/autofix'
import { richPaint } from '@shared/composition'
import type { AtelierEngine } from './engine'
import type { ModelData } from './model3d'
import { QuickEdit, Section } from './Panels'
import { confirmAiUse, pngToImageData } from '../aiGuard'

type Run = (fn: () => void | Promise<void>) => void

export function SelectionActions({ engine, project, md, run, compact = false }: { engine: AtelierEngine; project: Project; md: ModelData | null; run: Run; compact?: boolean }) {
  void project // o projeto (arma) vem do Ateliê; o modelo 3D já chega em `md`
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const palette = (): string[] => {
    const img = engine.flatten()
    const pal = extractPalette({ width: img.width, height: img.height, data: img.data }, 4).map((p) => p.hex)
    return pal.length ? pal : ['#14161c', '#2f6fe0', '#f2c94c', '#e8e8e8']
  }
  const toCanvas = (img: Rgba) => {
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
    return c
  }
  /** Só o que está dentro da seleção (para virar uma camada nova). */
  const clipToSelection = (img: Rgba): Rgba => {
    const sel = engine.selection
    const out = new Uint8Array(img.data)
    if (sel) for (let i = 0; i < sel.data.length; i++) out[i * 4 + 3] = Math.round((out[i * 4 + 3] * sel.data[i]) / 255)
    return { width: img.width, height: img.height, data: out }
  }

  /** Desenho (vista de lado) → textura: projetado no modelo quando ele está aberto; senão, no retângulo da seleção. */
  const toTexture = async (draw: (cv: Canvas, box: { cu: number; cv: number; side: number } | null) => void, opts: { illustration: boolean }): Promise<Rgba> => {
    const W = engine.width
    const sel = engine.selection!
    if (md) {
      const aspect = sideAspect(projectionFrame(md.body, md.tris))
      const DW = 2048
      const DH = Math.max(64, Math.round(DW * aspect))
      const cv = new Canvas(DW, DH)
      const b = selectionSideBox(md.body, md.tris, sel.data, W)
      const box = b ? { cu: (b.u0 + b.u1) / 2, cv: (b.v0 + b.v1) / 2, side: Math.min(((b.u1 - b.u0) * DW) / DH, b.v1 - b.v0) } : null
      draw(cv, box)
      let design: Rgba = { width: DW, height: DH, data: cv.data }
      if (opts.illustration) {
        const ink = contrastPalette(palette()).ink
        design = stickerOutline(design, Math.max(4, Math.round(DH * 0.012)), [Math.round(ink[0]), Math.round(ink[1]), Math.round(ink[2])])
      }
      // a pessoa escolheu o local: vale também em peças de metal (a seleção já limita onde muda)
      const img = projectDesign(md.body, md.tris, W, design, 8, undefined, opts.illustration ? 0.6 : 0).image
      // sem sombra pintada (regra oficial: o jogo aplica a oclusão da arma)
      return img
    }
    // sem o modelo 3D: desenha direto no retângulo da seleção (no plano da textura)
    const r = sel.bounds()!
    const cv = new Canvas(W, engine.height)
    const side = Math.min(r.w, r.h) / engine.height
    draw(cv, { cu: (r.x + r.w / 2) / W, cv: (r.y + r.h / 2) / engine.height, side })
    return { width: W, height: engine.height, data: cv.data }
  }

  const redoIllustration = (motif: MotifKind, aiArt: Rgba | null) =>
    run(async () => {
      if (!engine.selection) throw new Error('Selecione o local primeiro.')
      setBusy(true)
      try {
        const pal = palette()
        const seed = Math.floor(Math.random() * 100000)
        const img = await toTexture(
          (cv, box) => {
            if (!box) throw new Error('A seleção não cai em nenhuma parte da arma.')
            const side = box.side * 0.95
            badge(cv, pal, box.cu, box.cv, side)
            if (aiArt) cv.image(aiArt, box.cu - (side * 0.4 * cv.height) / cv.width, box.cv - side * 0.4, box.cu + (side * 0.4 * cv.height) / cv.width, box.cv + side * 0.4)
            else drawMotif(cv, motif, pal, seed, box.cu, box.cv, side * 0.8)
          },
          { illustration: true }
        )
        // numa camada nova, para poder mover, apagar ou trocar depois
        const id = engine.addLayer(`Ilustração — ${aiArt ? 'IA' : MOTIF_LABELS[motif]}`, toCanvas(clipToSelection(img)))
        engine.setActiveLayer(id)
      } finally {
        setBusy(false)
      }
    })

  const redoGraphic = (kind: LiveryKind | 'qualquer', color: [number, number, number] | null) =>
    run(async () => {
      if (!engine.selection) throw new Error('Selecione o local primeiro.')
      setBusy(true)
      try {
        const kinds = Object.keys(LIVERY_LABELS) as LiveryKind[]
        const seed = Math.floor(Math.random() * 100000)
        const k = kind === 'qualquer' ? kinds[seed % kinds.length] : kind
        const pal = color ? [toHex(color), ...palette().slice(0, 3)] : palette()
        const img = await toTexture(
          (cv) => {
            const d = liveryDesign(cv.width, cv.height, { kind: k, palette: pal, seed })
            cv.data.set(d.data)
          },
          { illustration: false }
        )
        engine.commitPatch(`Refazer o local: ${LIVERY_LABELS[k]}`, toCanvas(img))
      } finally {
        setBusy(false)
      }
    })

  /**
   * "Melhorar": a pintura atual volta para a vista de lado, ganha mescla e é projetada de novo — os dois
   * lados ficam iguais, as linhas atravessam o topo e o fundo sem desencontrar e o que estava vazio na
   * área é completado com as cores em volta. Só muda dentro da seleção.
   */
  const improveArea = () =>
    run(async () => {
      if (!engine.selection) throw new Error('Selecione o local primeiro.')
      if (!md) throw new Error('Abra o 3D (botão 3D no topo) para a Forja saber a forma da arma.')
      setBusy(true)
      try {
        await new Promise((r) => setTimeout(r, 30))
        const flat = engine.flatten('TexturePattern')
        const tex: Rgba = { width: flat.width, height: flat.height, data: new Uint8Array(flat.data.buffer) }
        const aspect = sideAspect(projectionFrame(md.body, md.tris))
        const DW = 2048
        const side = sideViewFromTexture(md.body, md.tris, tex, DW, Math.max(64, Math.round(DW * aspect)))
        const img = projectDesign(md.body, md.tris, engine.width, richPaint(side, Math.floor(Math.random() * 100000), 0.45), 8).image
        engine.commitPatch('Melhorar o local (lados e topo emendados)', toCanvas(img))
      } finally {
        setBusy(false)
      }
    })

  const redoWithAi = (prompt: string) =>
    run(async () => {
      const st = await window.forja.ai.status()
      if (!st.image.ready) throw new Error(`Não entendi o pedido e não há IA de imagem configurada (${st.image.reason}). Tente citar uma ilustração (dragão, caveira, chamas…), "outro grafismo" ou uma cor.`)
      await confirmAiUse('image', 1, 'Refazer o local com IA')
      setBusy(true)
      let art: Rgba
      try {
        const bytes = await window.forja.ai.image(`A single bold emblem illustration of ${prompt}. Centered, clean vector sticker art, thick dark outlines, flat vivid colors, isolated on a pure white background. No text, no letters, no logo, no watermark.`, 768)
        const d = await pngToImageData(bytes)
        const raw = { width: d.width, height: d.height, data: new Uint8Array(d.data.buffer) }
        art = cutWhiteBackground(autoContrast(st.image.label === 'Pollinations' ? cropBorder(raw, 0.1) : raw, 1.25))
      } finally {
        setBusy(false)
      }
      const f = opaqueFraction(art)
      if (f < 0.04) throw new Error('A IA devolveu uma imagem vazia. Tente descrever de outro jeito.')
      redoIllustration('olho', art)
    })

  const doRedo = () => {
    const bad = forbiddenContent(text)
    if (bad) {
      run(() => {
        throw new Error(`O pedido cita "${bad}", que é proibido na Workshop.`)
      })
      return
    }
    const plan = planRedo(text)
    if (!text.trim()) return run(() => {
      throw new Error('Escreva o que fazer no local (ex.: "um dragão", "outro grafismo", "vermelho", "mais escuro").')
    })
    if (plan.motif) return redoIllustration(plan.motif, null)
    if (plan.graphic) return redoGraphic(plan.graphic, plan.color)
    if (plan.color) return run(() => engine.adjust('Refazer o local: cor', { kind: 'recolor', color: plan.color! }))
    if (plan.improve) return improveArea()
    if (plan.light) return run(() => engine.adjust(plan.light > 0 ? 'Refazer o local: mais claro' : 'Refazer o local: mais escuro', { kind: 'brightnessContrast', brightness: plan.light * 18, contrast: 0 }))
    return redoWithAi(text.trim())
  }

  if (compact)
    // versão curta, logo abaixo da arma em 3D: marcou a área, já escreve o pedido ali mesmo
    return (
      <div className="redo-box bench-redo" data-testid="bench-redo">
        <div className="row">
          <input
            className="input sm grow"
            value={text}
            aria-label="O que fazer na área marcada"
            placeholder='O que fazer aqui? Ex.: "melhorar", "um dragão", "faixas vermelhas", "mais escuro"'
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !busy && doRedo()}
          />
          <button className="btn sm primary" disabled={busy} onClick={doRedo}>
            {busy ? 'Refazendo…' : 'Refazer'}
          </button>
        </div>
        <div className="row wrap">
          <button className="btn sm" disabled={busy} onClick={improveArea} title="Emenda os lados e o topo, completa o que está vazio e mescla a tinta, sem trocar o desenho">
            Melhorar
          </button>
          <button className="btn sm" disabled={busy} onClick={() => redoGraphic('qualquer', null)}>
            Outro grafismo
          </button>
          <button className="btn sm" disabled={busy} onClick={() => redoIllustration((Object.keys(MOTIF_LABELS) as MotifKind[])[Math.floor(Math.random() * 12)], null)}>
            Outra ilustração
          </button>
          <button className="btn sm" onClick={() => engine.setSelection(null)}>
            Desmarcar
          </button>
        </div>
      </div>
    )

  return (
    <Section title="Local selecionado" testId="selection-actions">
      <div className="redo-box" data-testid="redo-box">
        <div className="label">Refazer este local</div>
        <div className="row">
          <input
            className="input sm grow"
            value={text}
            aria-label="O que fazer no local selecionado"
            placeholder='Ex.: "um dragão", "outro grafismo", "faixas vermelhas", "mais escuro"'
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !busy && doRedo()}
          />
          <button className="btn sm primary" disabled={busy} onClick={doRedo}>
            {busy ? 'Refazendo…' : 'Refazer'}
          </button>
        </div>
        <div className="row wrap">
          <button className="btn sm" disabled={busy} onClick={improveArea} title="Emenda os lados e o topo, completa o que está vazio e mescla a tinta, sem trocar o desenho">
            Melhorar
          </button>
          <button className="btn sm" disabled={busy} onClick={() => redoGraphic('qualquer', null)}>
            Outro grafismo
          </button>
          <button className="btn sm" disabled={busy} onClick={() => redoIllustration((Object.keys(MOTIF_LABELS) as MotifKind[])[Math.floor(Math.random() * 12)], null)}>
            Outra ilustração
          </button>
        </div>
        <p className="muted tiny">
          A Forja entende ilustrações (dragão, onda, caveira, chamas, circuito, planeta, engrenagens, flores, olho, escudo, folhas, raio), grafismos (estilhaços, faixas, recortes, ondas em camadas), cores e "mais claro/escuro". Outros pedidos vão para a IA de imagem, se estiver configurada. {md ? 'O desenho é projetado na arma, só nas faces planas.' : 'Abra o 3D para o desenho seguir a forma da arma.'}
        </p>
      </div>
      <QuickEdit engine={engine} run={run} />
    </Section>
  )
}
