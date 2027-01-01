import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseKv3 } from '../src/main/parsers/kv3'
import { parseVcompmat, splitFriendlyName } from '../src/main/parsers/vcompmat'
import { scanFinishStyles, workshopToolsPaths, detectWorkshopEnvironment } from '../src/main/env/steam'
import { compositeInputsPath } from '../src/main/models/catalog'
import {
  bandOf,
  bandSamples,
  evalCondition,
  isVisible,
  resolveForPreview,
  sanitizeValue,
  seededRandom,
  validateFinishSettings,
  valueMap,
  valueOf,
  wearBands,
  type FinishSettings
} from '../src/shared/finish'
import { alphaDurability, alphaMasked, maskPaintLoss, paintRemoved, previewValues, STYLE_TRAITS, styleCode, transformUv } from '../src/shared/finishModel'
import { newDocMeta, validateDocMeta } from '../src/shared/document'
import type { FinishSpec } from '../src/shared/types'

/** .vcompmat mínimo no mesmo formato do CS2 Workshop Tools. */
const VCOMPMAT = `<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->
{
	_class = "CCompositeMaterialEditorDoc"
	m_nVersion = 1
	m_Points =
	[
		{
			m_ModelName = resource_name:"weapons/models/awp/weapon_snip_awp.vmdl"
			m_vecCompositeMaterialAssemblyProcedures =
			[
				{
					m_vecCompositeInputContainers =
					[
						{
							m_strAlias = "econ_instance"
							m_vecLooseVariables =
							[
								{ m_strName = "g_nRandomSeed" m_nVariableType = "LOOSE_VARIABLE_TYPE_INTEGER1" m_nValueIntX = 0 },
								{
									m_strName = "g_flWearAmount"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-1100}Wear Range"
									m_strExposedFriendlyGroupName = "Wear and Grunge"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_FLOAT1"
									m_bHasFloatBounds = true
									m_flValueFloatX = 0.0
									m_flValueFloatX_Min = 0.0
									m_flValueFloatX_Max = 1.0
								},
								{
									m_strName = "g_flPatternTexCoordRotation"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-230}Texture Rotation"
									m_strExposedFriendlyGroupName = "Texture Placement"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_FLOAT1"
									m_bHasFloatBounds = true
									m_flValueFloatX = 0.0
									m_flValueFloatX_Min = -360.0
									m_flValueFloatX_Max = 360.0
								},
							]
						},
						{
							m_strAlias = "paint"
							m_strSpecificContainerMaterial = resource_name:"workshop/paintkits/templates/so_template.vmat"
						},
						{
							m_strAlias = "exposed_params"
							m_vecLooseVariables =
							[
								{
									m_strName = "g_vColor0"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-110}Base Coat"
									m_strExposedFriendlyGroupName = "Color"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_COLOR4"
									m_cValueColor4 = [ 75, 0, 130 ]
								},
								{
									m_strName = "g_bUseRoughness"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-310}Use Roughness Texture"
									m_strExposedFriendlyGroupName = "Materials"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_BOOLEAN"
									m_bValueBoolean = false
								},
								{
									m_strName = "g_flPaintRoughness"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-350}Paint Roughness"
									m_strExposedFriendlyGroupName = "Materials"
									m_bExposedVariableIsFixedRange = true
									m_strExposedHiddenWhenTrue = "exposed_params.g_bUseRoughness"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_FLOAT1"
									m_bHasFloatBounds = true
									m_flValueFloatX = 0.3
									m_flValueFloatX_Min = 0.0
									m_flValueFloatX_Max = 1.0
								},
								{
									m_strName = "g_vPaintDurability"
									m_bExposeExternally = true
									m_strExposedFriendlyName = "{-1000}Paint Durability"
									m_strExposedFriendlyGroupName = "Wear and Grunge"
									m_bExposedVariableIsFixedRange = true
									m_nVariableType = "LOOSE_VARIABLE_TYPE_FLOAT4"
									m_bHasFloatBounds = true
									m_flValueFloatX = 0.0
									m_flValueFloatX_Min = 0.0
									m_flValueFloatX_Max = 1.0
									m_flValueFloatY = 0.0
									m_flValueFloatY_Min = 0.0
									m_flValueFloatY_Max = 1.0
									m_flValueFloatZ = 0.0
									m_flValueFloatZ_Min = 0.0
									m_flValueFloatZ_Max = 1.0
									m_flValueFloatW = 0.0
									m_flValueFloatW_Min = 0.0
									m_flValueFloatW_Max = 1.0
								},
							]
						},
						{
							m_strAlias = "grunge_wear"
							m_vecLooseVariables =
							[
								{
									m_strName = "g_flWearTexCoordScale"
									m_nVariableType = "LOOSE_VARIABLE_TYPE_FLOAT1"
									m_bHasFloatBounds = true
									m_flValueFloatX = 1.6
									m_flValueFloatX_Min = 1.6
									m_flValueFloatX_Max = 1.8
								},
							]
						},
					]
					m_vecPropertyMutators =
					[
						{
							m_nMutatorCommandType = "COMP_MAT_PROPERTY_MUTATOR_CONDITIONAL_MUTATORS"
							m_vecConditionalMutators =
							[
								{
									m_nMutatorCommandType = "COMP_MAT_PROPERTY_MUTATOR_RANDOM_ROLL_INPUT_VARIABLES"
									m_strRandomRollInputVars_SeedInputVar = "econ_instance.g_nRandomSeed"
									m_vecRandomRollInputVars_InputVarsToRoll = [ "econ_instance.g_flPatternTexCoordRotation.x", "grunge_wear.g_flWearTexCoordScale.x" ]
								},
							]
						},
						{
							m_nMutatorCommandType = "COMP_MAT_PROPERTY_MUTATOR_GENERATE_TEXTURE"
							m_strGenerateTexture_TargetParam = "g_tColor"
							m_nResolution = 4096
						},
					]
				},
			]
		},
	]
	m_KVthumbnail = { vcompmat_thumbnail = #[ 89 50 4E 47 ] }
}`

describe('leitor KV3', () => {
  it('lê objetos, listas, textos, números, booleanos, prefixos de tipo e blocos binários', () => {
    const v = parseKv3('<!-- kv3 -->\n{ a = 1 b = -2.5 c = "x\\"y" d = [ 1, 2, ] e = true f = null g = resource_name:"m/x.vmat" h = #[ 01 02 ] i = { j = false } k = """linha1\nlinha2""" }')
    expect(v).toEqual({ a: 1, b: -2.5, c: 'x"y', d: [1, 2], e: true, f: null, g: 'm/x.vmat', h: null, i: { j: false }, k: 'linha1\nlinha2' })
  })
  it('recusa texto quebrado', () => {
    expect(() => parseKv3('{ a = ')).toThrow(/KV3/)
  })
})

describe('parâmetros do .vcompmat oficial', () => {
  const spec = parseVcompmat('solid_color.vcompmat', VCOMPMAT)

  it('separa ordem e nome do editor', () => {
    expect(splitFriendlyName('{-230}Texture Rotation')).toEqual({ order: -230, label: 'Texture Rotation' })
  })

  it('lê tipos, limites, padrões, sorteio pela semente e condições', () => {
    expect(spec.templateVmat).toBe('so_template.vmat')
    expect(spec.rolled).toEqual(['econ_instance.g_flPatternTexCoordRotation', 'grunge_wear.g_flWearTexCoordScale'])
    expect(spec.outputs).toEqual([{ param: 'g_tColor', resolution: 4096 }])
    const by = Object.fromEntries(spec.params.map((p) => [p.name, p]))
    expect(by.g_flPatternTexCoordRotation).toMatchObject({ type: 'float', min: [-360], max: [360], rolled: true, exposed: true, group: 'Texture Placement' })
    expect(by.g_vColor0).toMatchObject({ type: 'color', default: [75, 0, 130] })
    expect(by.g_vPaintDurability).toMatchObject({ type: 'float4', default: [0, 0, 0, 0], min: [0, 0, 0, 0], max: [1, 1, 1, 1], fixed: true })
    expect(by.g_flPaintRoughness.hiddenWhen).toBe('exposed_params.g_bUseRoughness')
    expect(by.g_flWearTexCoordScale).toMatchObject({ exposed: false, rolled: true, min: [1.6], max: [1.8] })
    // ordem do editor: maior número primeiro
    expect(spec.params.filter((p) => p.exposed)[0].name).toBe('g_vColor0')
  })

  it('mostra/esconde parâmetros conforme as condições', () => {
    const rough = spec.params.find((p) => p.name === 'g_flPaintRoughness')!
    expect(isVisible(rough, valueMap(spec, undefined))).toBe(true)
    const s: FinishSettings = { style: 'so_template.vmat', values: { 'exposed_params.g_bUseRoughness': true }, seed: 0, previewWear: 0 }
    expect(isVisible(rough, valueMap(spec, s))).toBe(false)
    expect(evalCondition('a || !b', { a: false, b: false })).toBe(true)
    expect(evalCondition('a && b', { a: true, b: 0 })).toBe(false)
  })

  it('limita valores aos limites oficiais e recusa tipos errados', () => {
    const rot = spec.params.find((p) => p.name === 'g_flPatternTexCoordRotation')!
    expect(sanitizeValue(rot, { min: [-999], max: [10] })).toEqual({ min: [-360], max: [10] })
    expect(sanitizeValue(rot, { min: [50], max: [10] })).toEqual({ min: [10], max: [50] })
    expect(sanitizeValue(rot, [1])).toBeNull()
    const col = spec.params.find((p) => p.name === 'g_vColor0')!
    expect(sanitizeValue(col, [300, -5, 10.4])).toEqual([255, 0, 10])
    const s: FinishSettings = { style: 'so_template.vmat', values: { 'exposed_params.g_vColor0': 'abc' }, seed: 0, previewWear: 0 }
    expect(valueOf(col, s)).toEqual([75, 0, 130]) // valor inválido volta ao padrão oficial
  })

  it('a mesma semente dá sempre os mesmos valores, dentro das faixas', () => {
    const s = (seed: number): FinishSettings => ({ style: 'so_template.vmat', values: {}, seed, previewWear: 0.5 })
    const a = resolveForPreview(spec, s(42))
    const b = resolveForPreview(spec, s(42))
    const c = resolveForPreview(spec, s(43))
    expect(a).toEqual(b)
    expect(a['econ_instance.g_flPatternTexCoordRotation']).not.toEqual(c['econ_instance.g_flPatternTexCoordRotation'])
    for (let seed = 0; seed < 200; seed++) {
      const r = resolveForPreview(spec, s(seed))
      const rot = (r['econ_instance.g_flPatternTexCoordRotation'] as number[])[0]
      const sc = (r['grunge_wear.g_flWearTexCoordScale'] as number[])[0]
      expect(rot).toBeGreaterThanOrEqual(-360)
      expect(rot).toBeLessThanOrEqual(360)
      expect(sc).toBeGreaterThanOrEqual(1.6)
      expect(sc).toBeLessThanOrEqual(1.8)
    }
    // desgaste de prévia limitado à faixa escolhida
    const lim = resolveForPreview(spec, { style: 'so_template.vmat', values: { 'econ_instance.g_flWearAmount': { min: [0.1], max: [0.3] } }, seed: 0, previewWear: 0.9 })
    expect(lim['econ_instance.g_flWearAmount']).toEqual([0.3])
    const r1 = seededRandom(7)
    expect(r1()).toBe(seededRandom(7)())
  })

  it('valores da prévia saem dos parâmetros oficiais', () => {
    const pv = previewValues(spec, { style: 'so_template.vmat', values: { 'exposed_params.g_vColor0': [10, 20, 30] }, seed: 3, previewWear: 0.2 }, 'so_template.vmat', 0.772)
    expect(pv.traits).toBe(STYLE_TRAITS.so)
    expect(pv.colors[0]).toEqual([10, 20, 30])
    expect(pv.wear).toBe(0.2)
    expect(pv.roughness).toBe(0.3)
    expect(pv.sizeScale).toBe(0.772) // sem "Ignore Weapon Size Scale", usa a escala da arma
    expect(pv.wearScale).toBeGreaterThanOrEqual(1.6)
  })
})

describe('faixas de desgaste', () => {
  const bands = wearBands({ 'Factory New': [0, 0.07], 'Minimal Wear': [0.07, 0.15], 'Field-Tested': [0.15, 0.38], 'Well-Worn': [0.38, 0.45], 'Battle-Scarred': [0.45, 1] })
  it('acha a faixa de um valor', () => {
    expect(bands.map((b) => b.short)).toEqual(['FN', 'MW', 'FT', 'WW', 'BS'])
    expect(bandOf(bands, 0)?.short).toBe('FN')
    expect(bandOf(bands, 0.07)?.short).toBe('MW')
    expect(bandOf(bands, 1)?.short).toBe('BS')
  })
  it('só gera prévias das faixas que cabem na faixa do acabamento', () => {
    expect(bandSamples(bands, { min: 0, max: 1 })).toHaveLength(5)
    const s = bandSamples(bands, { min: 0, max: 0.3 })
    expect(s.map((x) => x.band.short)).toEqual(['FN', 'MW', 'FT'])
    expect(s[2].wear).toBeCloseTo(0.225)
  })
})

describe('modelo de desgaste (aproximação)', () => {
  it('sem desgaste nada sai; com mais desgaste sai mais; durabilidade segura', () => {
    expect(paintRemoved(1, 1, 0, 0)).toBe(0)
    const low = paintRemoved(0.7, 0.8, 0, 0.3)
    const high = paintRemoved(0.7, 0.8, 0, 0.9)
    expect(high).toBeGreaterThan(low)
    expect(paintRemoved(0.7, 0.8, 1, 1)).toBe(0)
    // bordas expostas (cavidade alta) gastam antes
    expect(paintRemoved(0.8, 1, 0, 0.6)).toBeGreaterThanOrEqual(paintRemoved(0.8, 0, 0, 0.6))
  })
  it('Veterana de Guerra (0,59) tira tinta num ponto comum da arma; Nova de Fábrica e Testada em Campo não', () => {
    // valores típicos da textura de desgaste oficial (~0,65) numa área meio exposta (cavidade 0,6)
    expect(paintRemoved(0.65, 0.6, 0, 0.59)).toBeGreaterThan(0.5)
    expect(paintRemoved(0.65, 0.6, 0, 0.26)).toBe(0)
    expect(paintRemoved(0.65, 0.6, 0, 0.035)).toBe(0)
    // borda bem exposta já gasta em Testada em Campo
    expect(paintRemoved(0.8, 1, 0, 0.26)).toBeGreaterThan(0.5)
  })
  it('alpha do padrão segue a regra oficial (196 remove, <128 mais durável, 128/255 sem efeito)', () => {
    expect(alphaMasked(196)).toBe(true)
    expect(alphaMasked(128)).toBe(false)
    expect(alphaMasked(255)).toBe(false)
    expect(alphaDurability(0)).toBe(1)
    expect(alphaDurability(128)).toBe(0)
    expect(alphaDurability(255)).toBe(0)
  })
  it('calcula a perda de tinta dentro de uma máscara', () => {
    const w = 16
    const mask = { width: w, height: w, data: new Uint8Array(w * w).fill(255) }
    const wearTex = { width: 4, height: 4, data: new Uint8Array(16).fill(255) }
    const inp = { wearTex, cavity: null, patternAlpha: null, wearScale: 1, wearRotation: 0, wearOffset: [0, 0] as [number, number] }
    expect(maskPaintLoss(mask, inp, 0, 1)).toBe(0)
    expect(maskPaintLoss(mask, inp, 1, 1)).toBe(1)
    const durable = { ...inp, patternAlpha: { width: w, height: w, data: new Uint8Array(w * w).fill(0) } }
    expect(maskPaintLoss(mask, durable, 1, 1)).toBe(0)
    expect(transformUv(0.5, 0.5, 2, 90, [0.1, 0])).toEqual([0.6, 0.5])
  })
  it('reconhece o estilo pelo nome do template', () => {
    expect(styleCode('an_multi_template.vmat')).toBe('an_multi')
    expect(styleCode('gs_case_hardening_template.vmat')).toBe('gs')
  })
})

describe('documento com acabamento', () => {
  it('salva configuração e variações; recusa valores inválidos', () => {
    const m = newDocMeta(64, 64, 'layer-1')
    m.finish = { style: 'cu_template.vmat', values: { 'econ_instance.g_flWearAmount': { min: [0], max: [0.5] } }, seed: 12, previewWear: 0.2 }
    m.finishVariants = [{ id: 'v1', name: 'Escura', settings: { ...m.finish, seed: 3 }, createdAt: '2026-11-09T00:00:00Z' }]
    expect(() => validateDocMeta(JSON.parse(JSON.stringify(m)))).not.toThrow()
    expect(() => validateFinishSettings({ ...m.finish, seed: 5000 })).toThrow(/Semente/)
    expect(() => validateFinishSettings({ ...m.finish, style: '../x' })).toThrow(/Estilo/)
    expect(() => validateFinishSettings({ ...m.finish, values: { 'bad key': 1 } })).toThrow(/Parâmetro/)
  })
})

describe('material de composição da arma', () => {
  const list = [
    'weapons/models/ak47/materials/composite_inputs/weapon_rif_ak47_composite_inputs.vmat_c',
    'weapons/models/knife/knife_karambit/materials/composite_inputs/knife_karambit_composite_inputs.vmat_c',
    'weapons/models/taser/materials/composite_inputs/weapon_pist_taser_composite_inputs.vmat_c'
  ]
  it('acha o material pelo modelo, inclusive nas facas', () => {
    expect(compositeInputsPath('weapons/models/ak47/weapon_rif_ak47.vmdl', list)).toBe(list[0])
    expect(compositeInputsPath('weapons/models/knife/knife_karambit/weapon_knife_karambit.vmdl', list)).toBe(list[1])
    expect(compositeInputsPath('weapons/models/taser/weapon_pist_taser.vmdl', list)).toBe(list[2])
    expect(compositeInputsPath('weapons/models/m4a1/weapon_rif_m4a1.vmdl', list)).toBeNull()
  })
})

// Com o CS2 Workshop Tools instalado: todos os .vcompmat oficiais são lidos e ligados ao seu template.
describe('estilos oficiais instalados', () => {
  it('cada estilo de arma tem os parâmetros do Workshop Item Editor', async () => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) return
    const dir = workshopToolsPaths(env.cs2Path).paintKitTemplates
    if (!existsSync(join(dir, 'custom_paint_job.vcompmat'))) return
    const styles = scanFinishStyles(dir)
    expect(styles.length).toBeGreaterThanOrEqual(19)
    for (const s of styles) {
      const spec = s.spec as FinishSpec
      expect(spec, s.templateFile).toBeTruthy()
      expect(spec.params.some((p) => p.name === 'g_flWearAmount' && p.exposed), s.templateFile).toBe(true)
      expect(spec.rolled.length, s.templateFile).toBeGreaterThan(0)
      // o modelo da prévia conhece todos os estilos instalados
      expect(STYLE_TRAITS[styleCode(s.templateFile)], s.templateFile).toBeTruthy()
      // valores padrão estão dentro dos limites
      for (const p of spec.params) {
        if (Array.isArray(p.default) && p.min && p.max && p.type.startsWith('float')) p.default.forEach((d, i) => expect(d).toBeGreaterThanOrEqual(p.min![i]))
      }
    }
  })
})

describe('registro de recursos por build do CS2', () => {
  it('guarda a build e mostra o que mudou na seguinte', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { updateRegistry, diffSnapshots, snapshotOf } = await import('../src/main/env/registry')
    const spec = parseVcompmat('solid_color.vcompmat', VCOMPMAT)
    const style = { templateFile: 'so_template.vmat', code: 'so', paintStyle: 0, name: 'Solid Color', variant: 'base' as const, features: {}, parameters: {}, textures: {}, spec }
    const dir = mkdtempSync(join(tmpdir(), 'forja-reg-'))
    try {
      const r1 = updateRegistry(dir, '100', [style])!
      expect(r1).toMatchObject({ build: '100', styleCount: 1, previousBuild: null, changes: [] })
      // build nova: limite mudou e um estilo foi acrescentado
      const changed = { ...style, spec: { ...spec, params: spec.params.map((p) => (p.name === 'g_flPaintRoughness' ? { ...p, max: [2] } : p)) } }
      const extra = { ...style, templateFile: 'xx_template.vmat' }
      await new Promise((r) => setTimeout(r, 5))
      const r2 = updateRegistry(dir, '200', [changed, extra])!
      expect(r2.previousBuild).toBe('100')
      expect(r2.changes).toEqual(expect.arrayContaining(['Estilo novo: xx_template.vmat', 'so_template.vmat: exposed_params.g_flPaintRoughness mudou (limites, padrão ou sorteio)']))
      expect(diffSnapshots(snapshotOf('a', [style]), snapshotOf('b', [style]))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('efeitos de estilo na prévia', () => {
  it('lê rampas, overlay, halftone e spray dos parâmetros oficiais', async () => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) return
    const dir = workshopToolsPaths(env.cs2Path).paintKitTemplates
    if (!existsSync(join(dir, 'case_hardening.vcompmat'))) return
    const styles = scanFinishStyles(dir)
    const pv = (file: string, values: Record<string, unknown> = {}) => {
      const s = styles.find((x) => x.templateFile === file)!
      return previewValues(s.spec!, { style: file, values: values as FinishSettings['values'], seed: 0, previewWear: 0 }, file, 1)
    }
    expect(pv('aq_extended_template.vmat').patina?.rampPath).toMatch(/patina_ramp.*\.vtex$/)
    expect(pv('gs_case_hardening_template.vmat').caseHardening?.rampPath).toMatch(/color_ramp.*\.vtex$/)
    expect(pv('sp_halftone_template.vmat').halftone?.thresholds).toEqual([0.45, 0.55])
    expect(pv('sp_template.vmat').sprayBlend).toHaveLength(2)
    expect(pv('cu_extended_template.vmat').overlay).toBeNull()
    expect(pv('cu_extended_template.vmat', { 'exposed_params.g_bUseOverlay': true }).overlay?.strength).toBe(1)
  })
})
