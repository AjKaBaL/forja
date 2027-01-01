// Formato do documento de textura de um projeto (salvo em projects/<id>/document.json + PNG por camada).
import { validateFinishSettings, type FinishSettings, type FinishVariant } from './finish'

export type BlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'hue' | 'saturation' | 'color' | 'luminosity'

export const BLEND_LABELS: Record<BlendMode, string> = {
  'source-over': 'Normal',
  multiply: 'Multiplicação',
  screen: 'Divisão de tela',
  overlay: 'Sobrepor',
  darken: 'Escurecer',
  lighten: 'Clarear',
  'color-dodge': 'Subexposição de cor',
  'color-burn': 'Superexposição de cor',
  'hard-light': 'Luz direta',
  'soft-light': 'Luz suave',
  difference: 'Diferença',
  hue: 'Matiz',
  saturation: 'Saturação',
  color: 'Cor',
  luminosity: 'Luminosidade'
}

export interface DocLayer {
  id: string
  name: string
  visible: boolean
  opacity: number // 0–1
  blend: BlendMode
  locked: boolean
  /** Grupo (pasta) da camada no painel. */
  group?: string
  /** Máscara de camada: imagem cujo alpha diz quanto da camada aparece (não destrutiva). */
  mask?: { id: string; enabled: boolean }
}

export interface DocMap {
  /** Nome da textura no material oficial, ex.: "TexturePattern", "TextureNormal". */
  id: string
  label: string
  /** Camadas de baixo para cima. */
  layers: DocLayer[]
}

export interface Pin {
  id: string
  mapId: string
  x: number
  y: number
  text: string
  resolved: boolean
  createdAt: string
}

export interface SavedSelection {
  id: string
  name: string
  width: number
  height: number
  /** Máscara compactada (RLE em base64). */
  rle: string
}

export interface DocMeta {
  version: 1
  width: number
  height: number
  maps: DocMap[]
  activeMapId: string
  activeLayerId: string
  pins: Pin[]
  selections: SavedSelection[]
  /** Corpo do modelo 3D usado na prévia: "hd" (skins novas) ou "legacy" (use_legacy_model). */
  modelBody?: string
  /** Configuração do Laboratório de Acabamentos (parâmetros oficiais do estilo, semente, desgaste). */
  finish?: FinishSettings
  /** Configurações salvas com nome ("variações"), sem perder a original. */
  finishVariants?: FinishVariant[]
  /** Guias (linhas de referência) em pixels: axis "x" = linha vertical, "y" = horizontal. */
  guides?: { axis: 'x' | 'y'; pos: number }[]
  savedAt?: string
}

export interface LoadedDocument {
  meta: DocMeta | null
  /** PNG de cada camada, por id. */
  layers: Record<string, Uint8Array>
  dir: string
}

export interface SaveDocumentInput {
  meta: DocMeta
  /** Só as camadas que mudaram desde o último salvamento. */
  changedLayers: Record<string, Uint8Array>
}

/** Nomes amigáveis dos mapas usados nos materiais de acabamento do CS2. */
export const MAP_LABELS: Record<string, string> = {
  TexturePattern: 'Padrão / Cor',
  // O alpha do padrão é dado (durabilidade, máscara, rugosidade conforme o estilo), não transparência.
  // Fica num mapa próprio em tons de cinza e é juntado ao TexturePattern só na exportação do TGA.
  PatternAlpha: 'Alpha do padrão (durabilidade/máscara)',
  TextureNormal: 'Normal',
  TexturePaintRoughness: 'Rugosidade (roughness)',
  TexturePaintMetalness: 'Metalicidade (metalness)',
  TexturePearlescenceMask: 'Máscara perolada',
  TextureOverlay: 'Overlay',
  TextureOverlayMask: 'Máscara do overlay',
  TexturePatinaAgeMask: 'Máscara de idade da patina'
}

/** Mapas que o artista pinta (os demais, como desgaste e grunge, são do sistema da Valve). */
export const EDITABLE_MAPS = Object.keys(MAP_LABELS)

export function newDocMeta(width: number, height: number, layerId: string): DocMeta {
  return {
    version: 1,
    width,
    height,
    maps: [{ id: 'TexturePattern', label: MAP_LABELS.TexturePattern, layers: [{ id: layerId, name: 'Fundo', visible: true, opacity: 1, blend: 'source-over', locked: false }] }],
    activeMapId: 'TexturePattern',
    activeLayerId: layerId,
    pins: [],
    selections: []
  }
}

export function validateDocMeta(m: unknown): DocMeta {
  const d = m as DocMeta
  if (!d || d.version !== 1) throw new Error('Documento com versão desconhecida.')
  if (!Number.isInteger(d.width) || !Number.isInteger(d.height) || d.width < 1 || d.height < 1 || d.width > 8192 || d.height > 8192) throw new Error('Dimensões do documento inválidas.')
  if (!Array.isArray(d.maps) || d.maps.length === 0) throw new Error('Documento sem mapas.')
  const ids = new Set<string>()
  for (const map of d.maps) {
    if (!Array.isArray(map.layers) || map.layers.length === 0) throw new Error(`Mapa ${map.id} sem camadas.`)
    for (const l of map.layers) {
      if (!/^[a-z0-9-]{4,64}$/i.test(l.id)) throw new Error('Id de camada inválido.')
      if (ids.has(l.id)) throw new Error('Id de camada repetido.')
      ids.add(l.id)
      if (l.mask !== undefined) {
        if (!l.mask || !/^[a-z0-9-]{4,64}$/i.test(l.mask.id) || ids.has(l.mask.id)) throw new Error('Máscara de camada inválida.')
        ids.add(l.mask.id)
      }
      if (l.group !== undefined && (typeof l.group !== 'string' || l.group.length > 80)) throw new Error('Grupo de camada inválido.')
    }
  }
  if (!Array.isArray(d.pins) || !Array.isArray(d.selections)) throw new Error('Documento incompleto.')
  if (d.modelBody !== undefined && (typeof d.modelBody !== 'string' || !/^[a-z0-9_]{1,32}$/i.test(d.modelBody))) throw new Error('Corpo do modelo inválido.')
  if (d.finish !== undefined) validateFinishSettings(d.finish)
  if (d.guides !== undefined && (!Array.isArray(d.guides) || d.guides.length > 200 || d.guides.some((g) => (g.axis !== 'x' && g.axis !== 'y') || typeof g.pos !== 'number' || !Number.isFinite(g.pos)))) throw new Error('Guias inválidas.')
  if (d.finishVariants !== undefined) {
    if (!Array.isArray(d.finishVariants) || d.finishVariants.length > 200) throw new Error('Variações de acabamento inválidas.')
    for (const v of d.finishVariants) {
      if (!v || typeof v.id !== 'string' || typeof v.name !== 'string' || v.name.length > 80) throw new Error('Variação de acabamento inválida.')
      validateFinishSettings(v.settings)
    }
  }
  return d
}

/** Ids de todas as imagens do documento: camadas e máscaras de camada. */
export const allLayerIds = (m: DocMeta): string[] => m.maps.flatMap((map) => map.layers.flatMap((l) => (l.mask ? [l.id, l.mask.id] : [l.id])))
