import { describe, expect, test } from 'vitest'
import { buildEconItem, itemSlug, shortDescription, workshopTitle } from '../src/shared/cs2item'
import type { FinishParam, FinishSpec } from '../src/shared/types'

const P = (x: Partial<FinishParam> & Pick<FinishParam, 'container' | 'name' | 'type'>): FinishParam => ({
  label: x.name, order: 0, group: '', exposed: true, fixed: true, rolled: false, default: null, ...x
})

const spec: FinishSpec = {
  file: 'custom_paint_job_extended.vcompmat',
  params: [
    P({ container: 'econ_instance', name: 'g_nRandomSeed', type: 'int', exposed: false, default: [0] }),
    P({ container: 'exposed_params', name: 'g_tPattern', type: 'texture', default: 'workshop/paintkits/templates/custom_template_pattern.tga' }),
    P({ container: 'exposed_params', name: 'g_bUseRoughness', type: 'bool', default: false }),
    P({ container: 'exposed_params', name: 'g_tPaintRoughness', type: 'texture', default: 'materials/default/default_rough.tga' }),
    P({ container: 'exposed_params', name: 'g_bUseMetalness', type: 'bool', default: false }),
    P({ container: 'exposed_params', name: 'g_flPaintRoughness', type: 'float', default: [0.3], min: [0], max: [1] }),
    P({ container: 'econ_instance', name: 'g_flPatternTexCoordRotation', type: 'float', rolled: true, default: [0], min: [-360], max: [360] }),
    P({ container: 'econ_instance', name: 'g_vPatternTexCoordOffset', type: 'float2', rolled: true, default: [0, 0], min: [-1, -1], max: [1, 1] }),
    P({ container: 'econ_instance', name: 'g_flWearAmount', type: 'float', default: [0], min: [0], max: [1] }),
    P({ container: 'exposed_params', name: 'F_OVERLAY_BLEND_MODE', type: 'int', default: [0] })
  ],
  rolled: ['econ_instance.g_flPatternTexCoordRotation', 'econ_instance.g_vPatternTexCoordOffset'],
  outputs: []
}

describe('item do Workshop Item Editor', () => {
  const w = 'items/assets/paintkits/workshop/'
  const settings = {
    style: 'cu_extended_template.vmat',
    seed: 0,
    previewWear: 0,
    values: {
      'econ_instance.g_flPatternTexCoordRotation': { min: [0], max: [0] },
      'econ_instance.g_vPatternTexCoordOffset': { min: [0, 0], max: [0, 0] },
      'econ_instance.g_flWearAmount': { min: [0], max: [0.6] }
    }
  }
  const text = buildEconItem({ name: 'minha_skin', weaponId: 'weapon_ak47', spec, settings, textures: { g_tPattern: w + 'minha_skin.tga', g_tPaintRoughness: w + 'minha_skin_rough.tga' } })!

  test('no formato que o editor grava, com a classe do estilo', () => {
    expect(text.startsWith('<!-- kv3 encoding:text')).toBe(true)
    expect(text).toContain('composite_material_class = "PaintKit_CustomPaintJobExtended"')
    expect(text).toContain('preview_weapon = "weapon_ak47"')
    expect(text).toContain('resource_name:"weapons/paints/minha_skin.vcompmat",')
  })
  test('texturas da Forja no lugar das padrão e caixas ligadas', () => {
    expect(text).toContain(`exposed_params.g_tPattern = "${w}minha_skin.tga"`)
    expect(text).toContain(`exposed_params.g_tPaintRoughness = "${w}minha_skin_rough.tga"`)
    expect(text).toContain('exposed_params.g_bUseRoughness = true')
    // sem textura de metal exportada, a caixa fica como o estilo manda
    expect(text).toContain('exposed_params.g_bUseMetalness = false')
  })
  test('faixas como [mínimo, padrão, máximo], vetores por componente, arte travada no lugar', () => {
    expect(text).toContain('econ_instance.g_flPatternTexCoordRotation = [ 0.0, 0.0, 0.0 ]')
    expect(text).toContain('econ_instance.g_vPatternTexCoordOffset.0 = [ 0.0, 0.0, 0.0 ]')
    expect(text).toContain('econ_instance.g_vPatternTexCoordOffset.1 = [ 0.0, 0.0, 0.0 ]')
    expect(text).toContain('econ_instance.g_flWearAmount = [ 0.0, 0.0, 0.6 ]')
    expect(text).toContain('exposed_params.g_flPaintRoughness = 0.3')
    expect(text).toContain('exposed_params.F_OVERLAY_BLEND_MODE = 0')
    expect(text).not.toContain('g_nRandomSeed')
  })
  test('estilo sem classe conferida não gera item', () => {
    expect(buildEconItem({ name: 'x', weaponId: 'weapon_ak47', spec: { ...spec, file: 'spraypaint_halftone.vcompmat' }, settings: undefined, textures: {} })).toBeNull()
  })
  test('nome seguro para o editor', () => {
    expect(itemSlug('Celestial Armor AK-47 — AK-47', 'skin_1')).toBe('celestial_armor_ak_47')
    expect(itemSlug('Conto de Fadas Metalizado — AK-47', 'skin_1')).toBe('conto_de_fadas_metalizado')
    expect(itemSlug('— —', 'skin_9')).toBe('skin_9')
  })
})

describe('textos da publicação', () => {
  test('título no padrão "Arma | Nome"', () => {
    expect(workshopTitle('Celestial Armor AK-47 — AK-47', 'AK-47')).toBe('AK-47 | Celestial Armor')
    expect(workshopTitle("Dragon's Breath - M4A4 — M4A4", 'M4A4')).toBe("M4A4 | Dragon's Breath")
    expect(workshopTitle('Crimson Rose Gothic USP-S — USP-S', 'USP-S')).toBe('USP-S | Crimson Rose Gothic')
    expect(workshopTitle('Contos de fadas', 'AK-47')).toBe('AK-47 | Contos de fadas')
  })
  test('descrição curta: só a primeira frase', () => {
    expect(shortDescription('\nA custom paint job with knights. The setting is a starry sky. More.')).toBe('A custom paint job with knights.')
  })
})
