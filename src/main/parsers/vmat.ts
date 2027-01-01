// Leitor dos templates de acabamento oficiais (.vmat) que o CS2 Workshop Tools
// instala em content/csgo/workshop/paintkits/templates.
// Lemos os arquivos direto da instalação do usuário; nada da Valve é copiado para o app.

import type { FinishStyleInfo } from '@shared/types'

export interface VmatLayer {
  shader: string | null
  /** chave -> { valor, comentário } das linhas do nível principal do Layer0 */
  entries: Record<string, { value: string; comment?: string }>
}

export function parseVmat(text: string): VmatLayer {
  const layer: VmatLayer = { shader: null, entries: {} }
  let depth = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('//')) continue
    if (line === '{') {
      depth++
      continue
    }
    if (line === '}') {
      depth--
      continue
    }
    if (depth !== 1) continue
    // chave  valor  // comentário opcional
    const m = /^(\S+)\s+(?:"([^"]*)"|(\S+))\s*(?:\/\/\s*(.*))?$/.exec(line)
    if (!m) continue
    const key = m[1]
    const value = m[2] ?? m[3] ?? ''
    const comment = m[4]?.trim()
    if (key === 'shader') layer.shader = value
    else layer.entries[key] = comment ? { value, comment } : { value }
  }
  return layer
}

const STYLE_NAMES: Record<string, string> = {
  so: 'Solid Color',
  hy: 'Hydrographic',
  sp: 'Spray-Paint',
  an: 'Anodized',
  an_multi: 'Anodized Multicolored',
  aa: 'Anodized Airbrushed',
  aq: 'Patina',
  cu: 'Custom Paint Job',
  gs: 'Gunsmith'
}

/** Nomes oficiais em português/inglês por número de F_PAINT_STYLE (0 = sem flag = Solid Color). */
const STYLE_BY_NUMBER: Record<number, string> = {
  0: 'so',
  1: 'hy',
  2: 'sp',
  3: 'an',
  4: 'an_multi',
  5: 'aa',
  6: 'cu',
  7: 'aq',
  8: 'gs'
}

/** Converte um template de acabamento de arma em informações de estilo. Retorna null se não for de arma. */
export function finishStyleFromTemplate(fileName: string, text: string): FinishStyleInfo | null {
  const m = /^(so|hy|sp|an_multi|an|aa|aq|cu|gs)_(?:(extended|case_hardening|halftone)_)?template\.vmat$/i.exec(fileName)
  if (!m) return null
  const layer = parseVmat(text)
  if (!layer.shader || !layer.shader.startsWith('csgo_customweapon')) return null

  const features: Record<string, number> = {}
  const parameters: Record<string, string> = {}
  const textures: Record<string, string> = {}
  let paintStyle = 0
  let styleComment: string | undefined

  for (const [key, { value, comment }] of Object.entries(layer.entries)) {
    if (key.startsWith('F_')) {
      const n = Number(value)
      features[key] = Number.isFinite(n) ? n : 0
      if (key === 'F_PAINT_STYLE') {
        paintStyle = features[key]
        styleComment = comment
      }
    } else if (key.startsWith('g_')) {
      parameters[key] = value
    } else if (key.startsWith('Texture')) {
      textures[key] = value
    }
  }

  const code = m[1].toLowerCase()
  const expected = STYLE_BY_NUMBER[paintStyle]
  // Se o número do shader e o nome do arquivo discordarem, confiamos no shader e registramos no nome.
  const baseName = STYLE_NAMES[expected ?? code] ?? styleComment ?? code
  const variant = (m[2]?.toLowerCase() ?? 'base') as FinishStyleInfo['variant']

  return {
    templateFile: fileName,
    code,
    paintStyle,
    name: baseName,
    variant,
    features,
    parameters,
    textures
  }
}
