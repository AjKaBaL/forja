// Carrega o modelo oficial da arma do projeto e prepara os dados de UV usados no 2D e no 3D.

import { useEffect, useMemo, useState } from 'react'
import { paintTriangles, parseGlb, type ModelBody, type WeaponModel } from '@shared/model/glb'
import { buildIslands, uvEdges, type UvIslands } from '@shared/model/uv'
import { errorText } from '../store'
import type { CompositeInputs } from '@shared/types'
import type { Raster } from '@shared/finishModel'

export interface ModelData {
  weaponId: string
  modelPath: string
  model: WeaponModel
  body: ModelBody
  /** Corpos que recebem a skin (ex.: "hd", "legacy"). */
  bodies: string[]
  tris: Uint32Array
  islands: UvIslands
}

export const BODY_LABELS: Record<string, string> = {
  hd: 'Modelo atual (HD)',
  legacy: 'Modelo legado (use_legacy_model)'
}

/** Corpo escolhido: o pedido, se existir; senão "hd"; senão o primeiro que recebe a skin. */
function pickBody(model: WeaponModel, wanted?: string): ModelBody {
  const paintable = model.bodies.filter((b) => b.parts.some((p) => p.paint))
  return paintable.find((b) => b.name === wanted) ?? paintable.find((b) => b.name === 'hd') ?? paintable[0] ?? model.bodies[0]
}

export function useWeaponModel(weaponId: string, bodyName: string | undefined, enabled: boolean) {
  const [loaded, setLoaded] = useState<{ weaponId: string; modelPath: string; model: WeaponModel } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled || loaded?.weaponId === weaponId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    window.forja.models
      .load(weaponId)
      .then((r) => {
        if (cancelled) return
        setLoaded({ weaponId, modelPath: r.modelPath, model: parseGlb(r.bytes) })
      })
      .catch((e) => !cancelled && setError(errorText(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [weaponId, enabled, attempt, loaded?.weaponId])

  const data = useMemo<ModelData | null>(() => {
    if (!loaded) return null
    const body = pickBody(loaded.model, bodyName)
    const tris = paintTriangles(body)
    return {
      ...loaded,
      body,
      bodies: loaded.model.bodies.filter((b) => b.parts.some((p) => p.paint)).map((b) => b.name),
      tris,
      islands: buildIslands(body, tris)
    }
  }, [loaded, bodyName])

  return { data, error, loading, retry: () => setAttempt((n) => n + 1) }
}

/** Desenha a malha UV num canvas do tamanho da textura (sobreposição no 2D). */
export function drawUvWire(data: ModelData, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const e = uvEdges(data.body, data.tris)
  g.strokeStyle = 'rgba(80, 220, 255, 0.85)'
  g.lineWidth = Math.max(1, w / 2048)
  g.beginPath()
  for (let i = 0; i < e.length; i += 4) {
    g.moveTo(e[i] * w, e[i + 1] * h)
    g.lineTo(e[i + 2] * w, e[i + 3] * h)
  }
  g.stroke()
  return c
}

/** Texturas de composição oficiais da arma (cavidade, máscaras, desgaste...), lidas do CS2 instalado. */
export function useCompositeInputs(weaponId: string, enabled: boolean) {
  const [data, setData] = useState<CompositeInputs | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled || data?.weaponId === weaponId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    window.forja.models
      .compositeInputs(weaponId)
      .then((r) => !cancelled && setData(r))
      .catch((e) => !cancelled && setError(errorText(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [weaponId, enabled, attempt, data?.weaponId])
  return { data, error, loading, retry: () => setAttempt((n) => n + 1) }
}

/** Máscara "sem pintura" oficial da arma (null quando ela não tem). */
export async function loadNoPaint(weaponId: string): Promise<Raster | null> {
  const t = (await window.forja.models.compositeInputs(weaponId)).textures
  const src = t.nopaint ?? t.aopacked
  return src ? pngChannel(src, t.nopaint ? 0 : 2) : null
}

/** Decodifica um PNG e devolve um canal (0 = R) como Raster, para contas no processador. */
export async function pngChannel(bytes: Uint8Array, channel = 0): Promise<Raster> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  const g = c.getContext('2d')!
  g.drawImage(bmp, 0, 0)
  const img = g.getImageData(0, 0, bmp.width, bmp.height).data
  const out = new Uint8Array(bmp.width * bmp.height)
  for (let i = 0; i < out.length; i++) out[i] = img[i * 4 + channel]
  bmp.close()
  return { width: c.width, height: c.height, data: out }
}
