// Painel "Modelo 3D": qual corpo da arma usar e ações de seleção pelas ilhas UV.

import { locale } from '@shared/i18n'
import { islandMask, islandNeighbors, islandsInMask, uvDistortionMask } from '@shared/model/uv'
import { Mask } from '@shared/imaging/mask'
import type { CompositeInputs } from '@shared/types'
import { pngChannel } from './model3d'
import type { AtelierEngine } from './engine'
import { BODY_LABELS, type ModelData } from './model3d'
import { Section } from './Panels'

type Run = (fn: () => void | Promise<void>) => void

export function ModelPanel({ engine, data, loading, error, run, composite }: { engine: AtelierEngine; data: ModelData | null; loading: boolean; error: string | null; run: Run; composite?: CompositeInputs | null }) {
  const sel = engine.selection
  const W = engine.width
  const H = engine.height

  /**
   * Seleciona uma região oficial da arma: as máscaras de pintura por números do jogo (canais R, G, B)
   * ou as áreas que o jogo não pinta. São as "partes" que a Valve definiu para cada arma.
   */
  const officialRegion = (kind: 'r' | 'g' | 'b' | 'nopaint') =>
    run(async () => {
      if (!composite) throw new Error('Ligue "Mostrar acabamento no 3D" para carregar as máscaras oficiais da arma.')
      if (data?.body.name !== 'hd') throw new Error('As máscaras oficiais são do modelo atual (HD).')
      const src = kind === 'nopaint' ? (composite.textures.nopaint ?? composite.textures.aopacked) : composite.textures.masks
      if (!src) throw new Error('Esta arma não tem essa máscara no CS2 instalado.')
      const ch = kind === 'nopaint' ? (composite.textures.nopaint ? 0 : 2) : { r: 0, g: 1, b: 2 }[kind]
      const r = await pngChannel(src, ch)
      const m = new Mask(W, H)
      for (let y = 0; y < H; y++) {
        const sy = Math.min(r.height - 1, Math.floor((y * r.height) / H))
        for (let x = 0; x < W; x++) m.data[y * W + x] = r.data[sy * r.width + Math.min(r.width - 1, Math.floor((x * r.width) / W))] > 127 ? 255 : 0
      }
      if (m.isEmpty()) throw new Error('Essa região está vazia nesta arma.')
      engine.setSelection(m, 'replace')
    })

  /** Estende a seleção atual para as ilhas inteiras que ela toca. */
  const wholeIslands = () =>
    run(() => {
      if (!data || !sel) return
      const ids = islandsInMask(data.body, data.islands, sel)
      if (!ids.length) throw new Error('A seleção não toca nenhuma parte da arma.')
      engine.setSelection(islandMask(data.body, data.islands, ids, W, H), 'add')
    })

  /** Soma as ilhas vizinhas no 3D (as que continuam a superfície do outro lado da emenda). */
  const neighbors = () =>
    run(() => {
      if (!data || !sel) return
      const ids = islandsInMask(data.body, data.islands, sel)
      const extra = new Set<number>()
      for (const id of ids) for (const n of islandNeighbors(data.body, data.islands, id)) if (!ids.includes(n)) extra.add(n)
      if (!extra.size) throw new Error('Nenhuma ilha vizinha encontrada para esta seleção.')
      engine.setSelection(islandMask(data.body, data.islands, [...extra], W, H), 'add')
    })

  return (
    <Section title="Modelo 3D" testId="model-panel">
      {loading && <p className="muted tiny">Extraindo o modelo oficial…</p>}
      {error && <p className="warn-text tiny">{error}</p>}
      {data && (
        <>
          {data.bodies.length > 1 && (
            <label className="tiny-label">
              Modelo usado
              <select className="input sm" value={data.body.name} onChange={(e) => run(() => engine.setModelBody(e.target.value))} aria-label="Modelo usado">
                {data.bodies.map((b) => (
                  <option key={b} value={b}>
                    {BODY_LABELS[b] ?? b}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="muted tiny" data-testid="model-info">
            {data.islands.count} ilhas UV · {(data.tris.length / 3).toLocaleString(locale())} triângulos · {data.modelPath}
          </p>
          <div className="row wrap">
            <button className="btn sm" disabled={!sel} onClick={wholeIslands} title="Completa a seleção até as bordas das ilhas que ela toca">
              Ilhas inteiras
            </button>
            <button className="btn sm" disabled={!sel} onClick={neighbors} title="Soma as ilhas que continuam a mesma superfície do outro lado da emenda">
              Somar vizinhas da emenda
            </button>
          </div>
          <div className="subhead">Regiões oficiais da arma</div>
          <div className="row wrap">
            <button className="btn sm" onClick={() => officialRegion('r')} title="Máscara vermelha de pintura por números do jogo">
              Região R
            </button>
            <button className="btn sm" onClick={() => officialRegion('g')} title="Máscara verde de pintura por números do jogo">
              Região G
            </button>
            <button className="btn sm" onClick={() => officialRegion('b')} title="Máscara azul de pintura por números do jogo">
              Região B
            </button>
            <button className="btn sm" onClick={() => officialRegion('nopaint')} title="Áreas que o jogo não pinta">
              Sem tinta
            </button>
            <button
              className="btn sm"
              title="Seleciona as áreas onde a textura fica mais que 2× esticada ou comprimida no modelo"
              onClick={() =>
                run(() => {
                  if (!data) return
                  const r = uvDistortionMask(data.body, data.tris, W, H)
                  if (r.mask.isEmpty()) throw new Error('Nenhuma área com distorção forte no UV desta arma.')
                  engine.setSelection(r.mask, 'replace')
                })
              }
            >
              Distorção do UV
            </button>
          </div>
          <p className="muted tiny">
            Skins novas usam o modelo atual. O legado só vale para acabamentos marcados como <code>use_legacy_model</code>.
          </p>
        </>
      )}
    </Section>
  )
}
