// Modelo da prévia de acabamento e desgaste.
//
// O que é oficial (lido do CS2 instalado): parâmetros, limites e valores padrão de cada estilo
// (.vcompmat), as texturas de composição de cada arma (cavidade, oclusão, máscara sem pintura,
// máscaras de pintura por números) e as texturas de desgaste e grunge do jogo.
//
// O que é APROXIMADO: a conta que junta tudo. A conta real fica dentro do shader compilado do
// jogo (csgo_customweapon.vfx), que não é público. Aqui usamos o mecanismo descrito pela Valve
// (a tinta sai primeiro onde a textura de desgaste e a cavidade indicam bordas/contato, e a
// durabilidade segura a tinta), com as constantes abaixo calibradas a olho. Por isso a prévia é
// sempre chamada de aproximada e a validação final é no Workshop Item Editor.

import type { FinishSpec } from './types'
import { resolveForPreview, type FinishSettings } from './finish'

/** Como cada estilo pinta a arma (pela documentação oficial e pelos parâmetros do .vcompmat). */
export interface StyleTraits {
  /** pattern = cor vem da textura; pbnPattern = 4 cores pelos canais R/G/B da textura;
   *  pbnWeapon = 4 cores pelas máscaras da arma; solid = uma cor. */
  color: 'pattern' | 'pbnPattern' | 'pbnWeapon' | 'solid'
  /** uv = segue o UV da arma; projected = padrão projetado (não segue o UV). */
  mapping: 'uv' | 'projected' | 'none'
  /** Metalicidade padrão da tinta quando o estilo não tem o parâmetro (estilos sobre metal = 1). */
  metal: number
  /** O alpha do padrão controla durabilidade/máscara (regra channels.alpha_durability). */
  alphaDurability: boolean
}

export const STYLE_TRAITS: Record<string, StyleTraits> = {
  so: { color: 'pbnWeapon', mapping: 'none', metal: 0, alphaDurability: false },
  hy: { color: 'pbnPattern', mapping: 'projected', metal: 0, alphaDurability: true },
  sp: { color: 'pbnPattern', mapping: 'projected', metal: 0, alphaDurability: false },
  an: { color: 'solid', mapping: 'none', metal: 1, alphaDurability: false },
  an_multi: { color: 'pbnPattern', mapping: 'uv', metal: 1, alphaDurability: true },
  aa: { color: 'pbnPattern', mapping: 'projected', metal: 1, alphaDurability: false },
  aq: { color: 'pattern', mapping: 'uv', metal: 1, alphaDurability: false },
  cu: { color: 'pattern', mapping: 'uv', metal: 0, alphaDurability: true },
  gs: { color: 'pattern', mapping: 'uv', metal: 0, alphaDurability: true }
}

export function styleCode(templateFile: string): string {
  const m = /^(so|hy|sp|an_multi|an|aa|aq|cu|gs)_/i.exec(templateFile)
  return m ? m[1].toLowerCase() : 'cu'
}

/**
 * Alpha do padrão das peças de metal e da empunhadura: abaixo de 128 a tinta segura mais (regra oficial
 * channels.alpha_durability). 40 = bem durável: no desgaste máximo a arte já descascou bastante e o metal
 * de destaque ainda está quase inteiro — a skin continua "com metal novo" em cópias gastas.
 */
export const DURABLE_ALPHA = 40

/** Constantes da aproximação (ver comentário no topo). */
export const WEAR_MODEL = {
  /**
   * Limiar de remoção: start − strength·√desgaste. Calibrado com a textura de desgaste e a cavidade
   * oficiais (M4A4): na arte comum sai ~0,5% da tinta em Pouco Usada, ~3% em Testada em Campo, ~10% em
   * Bem Desgastada e ~25% em Veterana de Guerra (0,59). O modelo linear antigo (1 − 0,6·desgaste)
   * só tirava ~1% em 0,59: a prévia parecia não mudar.
   */
  start: 0.86,
  strength: 0.48,
  /** Peso da cavidade da arma: bordas expostas gastam antes. */
  cavityWeight: 0.5,
  /** Suavidade da borda da área gasta. */
  softness: 0.04,
  /** Alpha do padrão que remove a tinta (regra oficial: "perto de 196") e a tolerância usada. */
  maskAlpha: 196,
  maskTolerance: 18,
  /** Abaixo deste alpha o padrão fica mais durável (regra oficial: 128). */
  durableBelow: 128,
  /** Quanto o grunge escurece a tinta no desgaste máximo. */
  grungeStrength: 0.45
} as const

/** Coordenada da textura de desgaste/grunge: escala, rotação (graus) e deslocamento sorteados pela semente. */
export function transformUv(u: number, v: number, scale: number, rotationDeg: number, offset: [number, number]): [number, number] {
  const a = (rotationDeg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const x = (u - 0.5) * scale
  const y = (v - 0.5) * scale
  return [x * c - y * s + 0.5 + offset[0], x * s + y * c + 0.5 + offset[1]]
}

/** Durabilidade (0–1) a partir do alpha do padrão (0–255), pela regra oficial. */
export function alphaDurability(alpha: number): number {
  return alpha < WEAR_MODEL.durableBelow ? (WEAR_MODEL.durableBelow - alpha) / WEAR_MODEL.durableBelow : 0
}

/** O alpha do padrão marca "sem tinta" (perto de 196)? */
export function alphaMasked(alpha: number): boolean {
  return Math.abs(alpha - WEAR_MODEL.maskAlpha) <= WEAR_MODEL.maskTolerance
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Quanto da tinta saiu (0 = intacta, 1 = metal à mostra) num ponto.
 * wearTex: valor da textura de desgaste (0–1); cavity: cavidade da arma (0–1, claro = exposto);
 * durability: 0–1; wear: desgaste do item (0–1).
 * A mesma conta é usada no shader da Bancada 3D (finishShader.ts).
 */
export function paintRemoved(wearTex: number, cavity: number, durability: number, wear: number): number {
  const score = wearTex * (1 - WEAR_MODEL.cavityWeight + WEAR_MODEL.cavityWeight * cavity)
  const threshold = WEAR_MODEL.start - Math.sqrt(Math.max(0, wear)) * WEAR_MODEL.strength * (1 - durability) * (1 - durability)
  // Só sai tinta acima do limiar: com desgaste 0 (ou durabilidade 1) o limiar fica acima de qualquer ponto e nada sai.
  if (wear * (1 - durability) <= 0) return 0
  return smoothstep(threshold, threshold + WEAR_MODEL.softness, score)
}

export interface Raster {
  width: number
  height: number
  /** Um canal por pixel, 0–255. */
  data: Uint8Array | Uint8ClampedArray
}

const sample = (r: Raster, u: number, v: number): number => {
  const x = ((Math.floor(u * r.width) % r.width) + r.width) % r.width
  const y = ((Math.floor(v * r.height) % r.height) + r.height) % r.height
  return r.data[y * r.width + x] / 255
}

export interface WearInputs {
  wearTex: Raster
  cavity: Raster | null
  /** Alpha do padrão (0–255) no tamanho do documento, se o estilo usa durabilidade pelo alpha. */
  patternAlpha: Raster | null
  wearScale: number
  wearRotation: number
  wearOffset: [number, number]
}

/**
 * Fração da tinta perdida dentro de uma máscara (tamanho w×h), para um desgaste.
 * Usada no alerta de legibilidade: "este elemento perde X% da tinta em Battle-Scarred".
 */
export function maskPaintLoss(mask: { width: number; height: number; data: Uint8Array }, inp: WearInputs, wear: number, step = 4): number {
  let total = 0
  let lost = 0
  const { width: w, height: h } = mask
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const m = mask.data[y * w + x]
      if (!m) continue
      const u = (x + 0.5) / w
      const v = (y + 0.5) / h
      const [wu, wv] = transformUv(u, v, inp.wearScale, inp.wearRotation, inp.wearOffset)
      const cav = inp.cavity ? sample(inp.cavity, u, v) : 0.5
      const alpha = inp.patternAlpha ? inp.patternAlpha.data[Math.floor(v * inp.patternAlpha.height) * inp.patternAlpha.width + Math.floor(u * inp.patternAlpha.width)] : 255
      const wgt = m / 255
      total += wgt
      lost += wgt * (alphaMasked(alpha) ? 1 : paintRemoved(sample(inp.wearTex, wu, wv), cav, alphaDurability(alpha), wear))
    }
  }
  return total ? lost / total : 0
}

/** A partir de quanto da tinta perdida um elemento importante deixa de ser legível (critério da Forja). */
export const LEGIBILITY_LOSS_LIMIT = 0.35

// ---------- valores da prévia a partir dos parâmetros oficiais ----------


export interface PreviewValues {
  traits: StyleTraits
  colors: [number, number, number][]
  patternScale: number
  patternRotation: number
  patternOffset: [number, number]
  sizeScale: number
  wear: number
  wearScale: number
  wearRotation: number
  wearOffset: [number, number]
  grungeScale: number
  grungeRotation: number
  grungeOffset: [number, number]
  durability: [number, number, number, number]
  metalness: [number, number, number, number]
  roughness: number
  roughnessByColor: [number, number, number, number] | null
  pearlescent: number
  /** Texturas próprias do artista ligadas no editor (normal, rugosidade, máscara perolada). */
  useNormalMap: boolean
  useRoughnessTexture: boolean
  /** Textura de metalicidade do artista (só nos estilos "extended"). */
  useMetalnessTexture: boolean
  usePearlMask: boolean
  /** Variantes e efeitos de estilo (prévia aproximada). */
  patina: { colorize: number; ageStart: number; legacy: boolean; rampPath: string | null } | null
  caseHardening: { rampPath: string | null; offset: number; patternInfluence: number; geometricInfluence: number } | null
  overlay: {
    strength: number
    brightness: number
    metalness: number
    roughness: number
    durability: number
    useMask: boolean
    scale: number
    rotation: number
    offset: [number, number]
  } | null
  halftone: { thresholds: [number, number]; rotations: [number, number, number]; inCavity: boolean; cavityCutoff: number } | null
  sprayBlend: [number, number] | null
  /** Textura de desgaste/sujeira própria do estilo (caminho compilado), quando diferente da padrão. */
  wearPath: string | null
  grungePath: string | null
}

/** Procura um parâmetro pelo nome (em qualquer grupo do .vcompmat). */
function pick(values: Record<string, number[] | boolean | string>, name: string): number[] | boolean | string | undefined {
  for (const [k, v] of Object.entries(values)) if (k.endsWith(`.${name}`)) return v
  return undefined
}

const nums = (v: unknown, n: number, fallback: number[]): number[] => (Array.isArray(v) && v.length >= n && v.every((x) => typeof x === 'number') ? (v as number[]).slice(0, n) : fallback)

/** Valores da prévia (faixas já sorteadas pela semente; desgaste = desgaste de prévia). */
export function previewValues(spec: FinishSpec, settings: FinishSettings | undefined, templateFile: string, weaponUvScale: number | null, previewWear?: number): PreviewValues {
  const traits = STYLE_TRAITS[styleCode(templateFile)] ?? STYLE_TRAITS.cu
  const s = previewWear === undefined ? settings : { ...(settings ?? { style: templateFile, values: {}, seed: 0, previewWear: 0 }), previewWear }
  const v = resolveForPreview(spec, s)
  const colors: [number, number, number][] = [0, 1, 2, 3].map((i) => nums(pick(v, `g_vColor${i}`), 3, [255, 255, 255]) as [number, number, number])
  const ignoreSize = pick(v, 'g_bIgnoreWeaponSizeScale')
  const metal4 = pick(v, 'g_vPaintMetalness')
  const metal1 = pick(v, 'g_flPaintMetalness')
  const m = Array.isArray(metal4) ? nums(metal4, 4, [0, 0, 0, 0]) : Array.isArray(metal1) ? [0, 0, 0, 0].map(() => metal1[0]) : [0, 0, 0, 0].map(() => traits.metal)
  const useRoughByColor = pick(v, 'g_bUseRoughnessByColor') === true
  return {
    traits,
    colors,
    patternScale: nums(pick(v, 'g_flPatternTexCoordScale'), 1, [1])[0],
    patternRotation: nums(pick(v, 'g_flPatternTexCoordRotation'), 1, [0])[0],
    patternOffset: nums(pick(v, 'g_vPatternTexCoordOffset'), 2, [0, 0]) as [number, number],
    sizeScale: ignoreSize === true || weaponUvScale === null ? 1 : weaponUvScale,
    wear: nums(pick(v, 'g_flWearAmount'), 1, [0])[0],
    wearScale: nums(pick(v, 'g_flWearTexCoordScale'), 1, [1.6])[0],
    wearRotation: nums(pick(v, 'g_flWearTexCoordRotation'), 1, [0])[0],
    wearOffset: nums(pick(v, 'g_vWearTexCoordOffset'), 2, [0, 0]) as [number, number],
    grungeScale: nums(pick(v, 'g_flGrungeTexCoordScale'), 1, [1.6])[0],
    grungeRotation: nums(pick(v, 'g_flGrungeTexCoordRotation'), 1, [0])[0],
    grungeOffset: nums(pick(v, 'g_vGrungeTexCoordOffset'), 2, [0, 0]) as [number, number],
    durability: nums(pick(v, 'g_vPaintDurability'), 4, [0, 0, 0, 0]) as [number, number, number, number],
    metalness: m as [number, number, number, number],
    roughness: nums(pick(v, 'g_flPaintRoughness'), 1, [0.3])[0],
    roughnessByColor: useRoughByColor ? (nums(pick(v, 'g_vPaintRoughness'), 4, [0.6, 0.6, 0.6, 0.6]) as [number, number, number, number]) : null,
    pearlescent: nums(pick(v, 'g_flPearlescentScale'), 1, [0])[0],
    useNormalMap: pick(v, 'g_bUseNormalMap') === true,
    useRoughnessTexture: pick(v, 'g_bUseRoughness') === true,
    useMetalnessTexture: pick(v, 'g_bUseMetalness') === true,
    usePearlMask: pick(v, 'g_bUsePearlescenceMask') === true,
    patina: hasParam(spec, 'g_flPatinaColorize') || hasParam(spec, 'g_tPatinaAgeColorRamp')
      ? {
          colorize: nums(pick(v, 'g_flPatinaColorize'), 1, [1])[0],
          ageStart: nums(pick(v, 'g_flPatinaAgeStart'), 1, [0])[0],
          legacy: pick(v, 'g_bLegacyPatina') === true,
          rampPath: runtime(spec, 'g_tPatinaAgeColorRamp')
        }
      : null,
    caseHardening: hasParam(spec, 'g_tCaseHardeningColorRamp')
      ? {
          rampPath: runtime(spec, 'g_tCaseHardeningColorRamp'),
          offset: nums(pick(v, 'g_flCaseHardeningRampOffset'), 1, [0])[0],
          patternInfluence: nums(pick(v, 'g_flCaseHardeningPatternInfluence'), 1, [0])[0],
          geometricInfluence: nums(pick(v, 'g_flCaseHardeningGeometricInfluence'), 1, [1])[0]
        }
      : null,
    overlay:
      pick(v, 'g_bUseOverlay') === true
        ? {
            strength: nums(pick(v, 'g_fOverlayStrength'), 1, [1])[0],
            brightness: nums(pick(v, 'g_fOverlayBrightness'), 1, [1])[0],
            metalness: nums(pick(v, 'g_fOverlayMetalness'), 1, [0])[0],
            roughness: nums(pick(v, 'g_fOverlayRoughness'), 1, [0.6])[0],
            durability: nums(pick(v, 'g_fOverlayDurability'), 1, [0])[0],
            useMask: pick(v, 'g_bUseOverlayMask') === true,
            scale: nums(pick(v, 'g_flOverlayTexCoordScale') ?? pick(v, 'g_flPatternTexCoordScale'), 1, [1])[0],
            rotation: nums(pick(v, 'g_flOverlayTexCoordRotation') ?? pick(v, 'g_flPatternTexCoordRotation'), 1, [0])[0],
            offset: nums(pick(v, 'g_vOverlayTexCoordOffset') ?? pick(v, 'g_vPatternTexCoordOffset'), 2, [0, 0]) as [number, number]
          }
        : null,
    halftone: hasParam(spec, 'g_vHalftoneThresholds')
      ? {
          thresholds: nums(pick(v, 'g_vHalftoneThresholds'), 2, [0.45, 0.55]) as [number, number],
          rotations: [nums(pick(v, 'g_flHalftoneRotationOffsetA'), 1, [0])[0], nums(pick(v, 'g_flHalftoneRotationOffsetB'), 1, [0])[0], nums(pick(v, 'g_flHalftoneRotationOffsetC'), 1, [0])[0]],
          inCavity: pick(v, 'g_bHalftoneInCavity') === true,
          cavityCutoff: nums(pick(v, 'g_fHalftoneCavityCutoff'), 1, [1])[0]
        }
      : null,
    sprayBlend: hasParam(spec, 'g_vSprayBlend') ? (nums(pick(v, 'g_vSprayBlend'), 2, [1, 0]) as [number, number]) : null,
    wearPath: runtime(spec, 'g_tWear'),
    grungePath: runtime(spec, 'g_tGrunge')
  }
}

const hasParam = (spec: FinishSpec, name: string): boolean => spec.params.some((p) => p.name === name)
const runtime = (spec: FinishSpec, name: string): string | null => spec.params.find((p) => p.name === name)?.runtimePath ?? null
