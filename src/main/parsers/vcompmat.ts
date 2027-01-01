// Leitor dos .vcompmat (Composite Material) que o CS2 Workshop Tools instala em
// content/csgo/workshop/paintkits/templates. Eles descrevem, para cada estilo de acabamento,
// os parâmetros que o Workshop Item Editor mostra (nome, grupo, ordem, limites, valor padrão),
// quais deles a semente (pattern seed) sorteia e quais texturas o jogo gera.
// É a fonte da verdade dos limites numéricos: nada aqui é escrito à mão.

import type { FinishParam, FinishParamType, FinishSpec } from '@shared/types'
import { isKv3Object, parseKv3, type Kv3Object, type Kv3Value } from './kv3'

const TYPE_MAP: Record<string, FinishParamType> = {
  LOOSE_VARIABLE_TYPE_FLOAT1: 'float',
  LOOSE_VARIABLE_TYPE_FLOAT2: 'float2',
  LOOSE_VARIABLE_TYPE_FLOAT3: 'float3',
  LOOSE_VARIABLE_TYPE_FLOAT4: 'float4',
  LOOSE_VARIABLE_TYPE_BOOLEAN: 'bool',
  LOOSE_VARIABLE_TYPE_INTEGER1: 'int',
  LOOSE_VARIABLE_TYPE_COLOR4: 'color',
  LOOSE_VARIABLE_TYPE_RESOURCE_TEXTURE: 'texture',
  LOOSE_VARIABLE_TYPE_RESOURCE_MATERIAL: 'material'
}

const AXES = ['X', 'Y', 'Z', 'W'] as const

const arr = (v: Kv3Value | undefined): Kv3Value[] => (Array.isArray(v) ? v : [])
const str = (v: Kv3Value | undefined): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: Kv3Value | undefined): number | undefined => (typeof v === 'number' ? v : undefined)

/** "{-230}Texture Rotation" → { order: -230, label: "Texture Rotation" } */
export function splitFriendlyName(raw: string): { order: number; label: string } {
  const m = /^\{(-?\d+)\}\s*(.*)$/.exec(raw)
  return m ? { order: Number(m[1]), label: m[2] } : { order: 0, label: raw }
}

function readVariable(container: string, v: Kv3Object, rolled: Set<string>): FinishParam | null {
  const name = str(v.m_strName)
  const type = TYPE_MAP[str(v.m_nVariableType) ?? '']
  if (!name || !type) return null
  const friendly = splitFriendlyName(str(v.m_strExposedFriendlyName) ?? name)
  const p: FinishParam = {
    container,
    name,
    label: friendly.label,
    order: friendly.order,
    group: str(v.m_strExposedFriendlyGroupName) ?? 'Geral',
    type,
    exposed: v.m_bExposeExternally === true,
    fixed: v.m_bExposedVariableIsFixedRange === true,
    rolled: rolled.has(`${container}.${name}`),
    default: null
  }
  const vis = str(v.m_strExposedVisibleWhenTrue)
  const hid = str(v.m_strExposedHiddenWhenTrue)
  if (vis) p.visibleWhen = vis
  if (hid) p.hiddenWhen = hid

  if (type === 'float' || type === 'float2' || type === 'float3' || type === 'float4') {
    const count = type === 'float' ? 1 : Number(type.slice(-1))
    const def: number[] = []
    const min: number[] = []
    const max: number[] = []
    for (let k = 0; k < count; k++) {
      const a = AXES[k]
      def.push(num(v[`m_flValueFloat${a}`]) ?? 0)
      const lo = num(v[`m_flValueFloat${a}_Min`])
      const hi = num(v[`m_flValueFloat${a}_Max`])
      if (lo !== undefined) min.push(lo)
      if (hi !== undefined) max.push(hi)
    }
    p.default = def
    if (v.m_bHasFloatBounds === true && min.length === count && max.length === count) {
      p.min = min
      p.max = max
    }
  } else if (type === 'bool') {
    p.default = v.m_bValueBoolean === true
  } else if (type === 'int') {
    p.default = [num(v.m_nValueIntX) ?? 0]
  } else if (type === 'color') {
    const c = arr(v.m_cValueColor4).map((x) => (typeof x === 'number' ? x : 0))
    p.default = [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]
  } else if (type === 'texture') {
    p.default = str(v.m_strTextureContentAssetPath) ?? ''
    const rt = str(v.m_strTextureRuntimeResourcePath)
    if (rt) p.runtimePath = rt
    const tt = str(v.m_nTextureType)
    if (tt) p.textureType = tt.replace(/^INPUT_TEXTURE_TYPE_/, '').toLowerCase()
  } else if (type === 'material') {
    p.default = str(v.m_strResourceMaterial) ?? ''
  }
  return p
}

/** Procura recursivamente todas as ocorrências de uma chave. */
function collect(node: Kv3Value, key: string, out: Kv3Value[] = []): Kv3Value[] {
  if (Array.isArray(node)) for (const x of node) collect(x, key, out)
  else if (isKv3Object(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) out.push(v)
      collect(v, key, out)
    }
  }
  return out
}

export function parseVcompmat(fileName: string, text: string): FinishSpec {
  const root = parseKv3(text)
  if (!isKv3Object(root) || root._class !== 'CCompositeMaterialEditorDoc') {
    throw new Error(`${fileName} não é um Composite Material do CS2`)
  }

  // Variáveis que a semente sorteia ("container.var" ou "container.var.xy")
  const rolled = new Set<string>()
  for (const list of collect(root, 'm_vecRandomRollInputVars_InputVarsToRoll')) {
    for (const s of arr(list)) {
      if (typeof s === 'string') rolled.add(s.replace(/\.[xyzw]+$/, ''))
    }
  }

  let templateVmat: string | undefined
  const params: FinishParam[] = []
  const seen = new Set<string>()
  for (const containers of collect(root, 'm_vecCompositeInputContainers')) {
    for (const c of arr(containers)) {
      if (!isKv3Object(c)) continue
      const alias = str(c.m_strAlias) ?? ''
      if (alias === 'paint') templateVmat = str(c.m_strSpecificContainerMaterial)
      for (const v of arr(c.m_vecLooseVariables)) {
        if (!isKv3Object(v)) continue
        const p = readVariable(alias, v, rolled)
        if (!p) continue
        const key = `${p.container}.${p.name}`
        if (seen.has(key)) continue
        seen.add(key)
        params.push(p)
      }
    }
  }

  const outputs: { param: string; resolution: number }[] = []
  for (const m of collect(root, 'm_vecPropertyMutators')) {
    for (const mut of arr(m)) {
      if (!isKv3Object(mut) || mut.m_nMutatorCommandType !== 'COMP_MAT_PROPERTY_MUTATOR_GENERATE_TEXTURE') continue
      const param = str(mut.m_strGenerateTexture_TargetParam)
      if (param && !outputs.some((o) => o.param === param)) outputs.push({ param, resolution: num(mut.m_nResolution) ?? 0 })
    }
  }

  // O editor mostra do maior para o menor número ({-10} Albedo no topo, {-1100} Wear Range no fim).
  params.sort((a, b) => b.order - a.order)
  return {
    file: fileName,
    templateVmat: templateVmat?.split('/').pop(),
    params,
    rolled: [...rolled].sort(),
    outputs
  }
}
