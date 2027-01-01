// Painel "Transformar": mover, escala, rotação, inclinação, espelhar, distorção em perspectiva e
// alinhamento da camada ativa (ou só do conteúdo selecionado). Tudo com desfazer.

import { useState } from 'react'
import type { AtelierEngine } from './engine'
import { Section } from './Panels'

type Run = (fn: () => void | Promise<void>) => void

export function TransformPanel({ engine, run, beforeDocumentChange }: { engine: AtelierEngine; run: Run; beforeDocumentChange(label: string): Promise<void> }) {
  const [t, setT] = useState({ dx: 0, dy: 0, sx: 100, sy: 100, rot: 0, kx: 0, ky: 0 })
  const [persp, setPersp] = useState({ top: 0, left: 0 })
  const [docSize, setDocSize] = useState(engine.width)
  const W = engine.width
  const H = engine.height
  /** Centro da transformação: o meio da seleção (ou da textura). */
  const center = () => {
    const b = engine.selection?.bounds()
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : { x: W / 2, y: H / 2 }
  }
  const apply = (label: string, m: DOMMatrix) => run(() => engine.transformLayer(label, m))
  const around = (fn: (m: DOMMatrix) => DOMMatrix) => {
    const c = center()
    return fn(new DOMMatrix().translate(c.x, c.y)).translate(-c.x, -c.y)
  }

  const applyAll = () =>
    apply(
      'Transformar',
      new DOMMatrix()
        .translate(t.dx, t.dy)
        .multiply(
          around((m) =>
            m
              .rotate(t.rot)
              .skewX(t.kx)
              .skewY(t.ky)
              .scale(t.sx / 100, t.sy / 100)
          )
        )
    )

  const align = (where: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') =>
    run(() => {
      const b = engine.layerContentBounds()
      if (!b) throw new Error('A camada ativa está vazia.')
      const ref = engine.selection?.bounds() ?? { x: 0, y: 0, w: W, h: H }
      const dx = where === 'left' ? ref.x - b.x : where === 'right' ? ref.x + ref.w - (b.x + b.w) : where === 'hcenter' ? ref.x + ref.w / 2 - (b.x + b.w / 2) : 0
      const dy = where === 'top' ? ref.y - b.y : where === 'bottom' ? ref.y + ref.h - (b.y + b.h) : where === 'vcenter' ? ref.y + ref.h / 2 - (b.y + b.h / 2) : 0
      if (dx || dy) engine.transformLayer('Alinhar', new DOMMatrix().translate(Math.round(dx), Math.round(dy)))
    })

  const perspective = () =>
    run(() => {
      // topo mais estreito (>0) ou mais largo (<0); lado esquerdo mais baixo (>0) ou mais alto (<0)
      const tw = (persp.top / 100) * (W / 2)
      const lh = (persp.left / 100) * (H / 2)
      engine.transformLayer('Perspectiva', new DOMMatrix(), [
        [tw, lh],
        [W - tw, -lh],
        [W - tw, H + lh],
        [tw, H - lh]
      ])
    })

  const num = (k: keyof typeof t, label: string, step = 1) => (
    <label className="tiny-label">
      {label}
      <input type="number" className="input sm num" step={step} value={t[k]} aria-label={label} onChange={(e) => setT({ ...t, [k]: Number(e.target.value) || 0 })} />
    </label>
  )

  return (
    <Section title="Transformar" testId="transform-panel" defaultOpen={false}>
      <p className="muted tiny">Vale para a camada ativa; com seleção, só o conteúdo selecionado muda e o resultado fica dentro dela. A ferramenta Mover (V) arrasta com o mouse.</p>
      <div className="transform-grid">
        {num('dx', 'Mover X (px)')}
        {num('dy', 'Mover Y (px)')}
        {num('sx', 'Escala X (%)')}
        {num('sy', 'Escala Y (%)')}
        {num('rot', 'Girar (°)')}
        {num('kx', 'Inclinar X (°)')}
        {num('ky', 'Inclinar Y (°)')}
      </div>
      <div className="row wrap">
        <button className="btn sm primary" onClick={applyAll}>
          Aplicar
        </button>
        <button className="btn sm" onClick={() => setT({ dx: 0, dy: 0, sx: 100, sy: 100, rot: 0, kx: 0, ky: 0 })}>
          Zerar
        </button>
        <button className="btn sm" onClick={() => apply('Espelhar na horizontal', around((m) => m.scale(-1, 1)))}>
          Espelhar ↔
        </button>
        <button className="btn sm" onClick={() => apply('Espelhar na vertical', around((m) => m.scale(1, -1)))}>
          Espelhar ↕
        </button>
        <button className="btn sm" onClick={() => apply('Girar 90°', around((m) => m.rotate(90)))}>
          Girar 90°
        </button>
      </div>
      <div className="subhead">Distorção em perspectiva</div>
      <label className="tiny-label">
        Topo {persp.top > 0 ? 'mais estreito' : persp.top < 0 ? 'mais largo' : ''}: {persp.top}%
        <input type="range" min={-50} max={50} value={persp.top} aria-label="Perspectiva do topo" onChange={(e) => setPersp({ ...persp, top: Number(e.target.value) })} />
      </label>
      <label className="tiny-label">
        Lado esquerdo {persp.left > 0 ? 'mais baixo' : persp.left < 0 ? 'mais alto' : ''}: {persp.left}%
        <input type="range" min={-50} max={50} value={persp.left} aria-label="Perspectiva lateral" onChange={(e) => setPersp({ ...persp, left: Number(e.target.value) })} />
      </label>
      <button className="btn sm" disabled={!persp.top && !persp.left} onClick={perspective}>
        Aplicar perspectiva
      </button>
      <div className="subhead">Documento ({W}×{H})</div>
      <div className="row wrap">
        <select className="input sm" value={docSize} aria-label="Novo tamanho do documento" onChange={(e) => setDocSize(Number(e.target.value))}>
          {[256, 512, 1024, 2048, 4096].map((s) => (
            <option key={s} value={s}>
              {s}×{s}
            </option>
          ))}
        </select>
        <button
          className="btn sm"
          disabled={docSize === W && docSize === H}
          onClick={() =>
            run(async () => {
              await beforeDocumentChange(`Antes de redimensionar para ${docSize}×${docSize}`)
              engine.resizeDocument('scale', docSize, docSize)
            })
          }
        >
          Redimensionar
        </button>
        <button
          className="btn sm"
          disabled={!engine.selection}
          title="Recorta para a área selecionada (fica quadrado, no maior lado da seleção)"
          onClick={() =>
            run(async () => {
              const b = engine.selection?.bounds()
              if (!b) throw new Error('Selecione a área a manter.')
              const side = Math.max(b.w, b.h)
              const x = Math.max(0, Math.min(W - side, b.x))
              const y = Math.max(0, Math.min(H - side, b.y))
              await beforeDocumentChange(`Antes de recortar para ${side}×${side}`)
              engine.resizeDocument('crop', side, side, { x, y, w: side, h: side })
            })
          }
        >
          Recortar para a seleção
        </button>
      </div>
      <p className="muted tiny">Antes de mudar o tamanho, a Forja guarda uma versão do projeto (Publicação › Versões) — é por ela que se volta atrás. Estilos que seguem o UV pedem 2048×2048.</p>
      <div className="subhead">Alinhar o conteúdo da camada {engine.selection ? 'à seleção' : 'à textura'}</div>
      <div className="row wrap">
        {(
          [
            ['left', 'Esquerda'],
            ['hcenter', 'Centro ↔'],
            ['right', 'Direita'],
            ['top', 'Topo'],
            ['vcenter', 'Centro ↕'],
            ['bottom', 'Base']
          ] as const
        ).map(([k, l]) => (
          <button key={k} className="btn sm" onClick={() => align(k)}>
            {l}
          </button>
        ))}
      </div>
    </Section>
  )
}

/** Prévia de repetição: a textura repetida 3×3, para ver a emenda dos padrões repetidos. */
export function TilePreview({ engine, onClose }: { engine: AtelierEngine; onClose(): void }) {
  const [url] = useState(() => {
    const src = document.createElement('canvas')
    engine.composite(src, 'rgba', engine.activeMap)
    const s = 512
    const c = document.createElement('canvas')
    c.width = c.height = s * 3
    const g = c.getContext('2d')!
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) g.drawImage(src, x * s, y * s, s, s)
    return c.toDataURL('image/png')
  })
  const [lines, setLines] = useState(false)
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal tile-preview" onClick={(e) => e.stopPropagation()} data-testid="tile-preview">
        <div className="row">
          <h3 className="grow">Prévia de repetição (3×3) — {engine.activeMap.label}</h3>
          <label className="check-label tiny">
            <input type="checkbox" checked={lines} onChange={(e) => setLines(e.target.checked)} /> Marcar as emendas
          </label>
          <button className="btn sm" onClick={onClose}>
            Fechar
          </button>
        </div>
        <div className={`tile-wrap${lines ? ' lines' : ''}`}>
          <img src={url} alt="Textura repetida 3×3" />
        </div>
        <p className="muted tiny">Se der para ver onde uma cópia termina e a outra começa, o padrão tem emenda. Use "Tornar sem emenda" no Conceito IA ou retoque as bordas.</p>
      </div>
    </div>
  )
}
