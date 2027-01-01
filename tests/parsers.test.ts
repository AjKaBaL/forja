import { describe, expect, it } from 'vitest'
import { parseVdf, vdfGet } from '../src/main/parsers/vdf'
import { finishStyleFromTemplate, parseVmat } from '../src/main/parsers/vmat'
import { isPowerOfTwo, readTgaHeader } from '../src/main/parsers/tga'

describe('parseVdf', () => {
  it('lê libraryfolders.vdf com várias bibliotecas e barras escapadas', () => {
    const text = `"libraryfolders"
{
	"0"
	{
		"path"		"C:\\\\Program Files (x86)\\\\Steam"
		"apps" { "730" "123" }
	}
	"1"
	{
		"path"		"D:\\\\SteamLibrary"
	}
}`
    const root = parseVdf(text)
    expect(vdfGet(root, 'libraryfolders', '0', 'path')).toBe('C:\\Program Files (x86)\\Steam')
    expect(vdfGet(root, 'LIBRARYFOLDERS', '1', 'Path')).toBe('D:\\SteamLibrary')
    expect(vdfGet(root, 'libraryfolders', '0', 'apps', '730')).toBe('123')
  })

  it('ignora comentários e aceita BOM', () => {
    const root = parseVdf('\uFEFF// comentário\n"AppState" { "appid" "730" // fim\n "installdir" "Counter-Strike Global Offensive" }')
    expect(vdfGet(root, 'AppState', 'installdir')).toBe('Counter-Strike Global Offensive')
  })

  it('falha com mensagem clara se o arquivo estiver cortado', () => {
    expect(() => parseVdf('"a" { "b"')).toThrow(/incompleto/)
  })
})

// Exemplo escrito para o teste, no mesmo formato dos templates do Workshop Tools.
const CU_SAMPLE = `// THIS FILE IS AUTO-GENERATED

Layer0
{
	shader "csgo_customweapon.vfx"

	F_OVERRIDE_NORMAL 1
	F_PAINT_STYLE 6 // Custom Texture
	F_ROUGHNESS_TEXTURE 1

	g_flPatternTexCoordScale "1.000"
	g_vPatternTexCoordOffset "[0.000 0.000]"
	g_nPatternTextureHorizontalSampling "0" // Wrap
	TexturePattern "workshop/paintkits/templates/test_pattern.tga"

	MaterialLayers
	{
		MaterialLayerReference_1 "materials/x.vmat"
	}
	UnusedVariables
	{
		"g_flPaintRoughness" "0.6"
	}
}`

describe('parseVmat / finishStyleFromTemplate', () => {
  it('lê só o nível principal do Layer0, com comentários', () => {
    const layer = parseVmat(CU_SAMPLE)
    expect(layer.shader).toBe('csgo_customweapon.vfx')
    expect(layer.entries.F_PAINT_STYLE).toEqual({ value: '6', comment: 'Custom Texture' })
    expect(layer.entries.g_nPatternTextureHorizontalSampling).toEqual({ value: '0', comment: 'Wrap' })
    expect(layer.entries.MaterialLayerReference_1).toBeUndefined()
    expect(layer.entries['"g_flPaintRoughness"']).toBeUndefined()
  })

  it('identifica estilo, variante, parâmetros e texturas', () => {
    const s = finishStyleFromTemplate('cu_template.vmat', CU_SAMPLE)!
    expect(s.name).toBe('Custom Paint Job')
    expect(s.paintStyle).toBe(6)
    expect(s.variant).toBe('base')
    expect(s.parameters.g_flPatternTexCoordScale).toBe('1.000')
    expect(s.textures.TexturePattern).toContain('test_pattern.tga')
    expect(s.features.F_OVERRIDE_NORMAL).toBe(1)

    const ext = finishStyleFromTemplate('cu_extended_template.vmat', CU_SAMPLE)!
    expect(ext.variant).toBe('extended')
    expect(finishStyleFromTemplate('gs_case_hardening_template.vmat', CU_SAMPLE.replace('6 //', '8 //'))!.variant).toBe('case_hardening')
  })

  it('Solid Color não tem F_PAINT_STYLE e vira estilo 0', () => {
    const s = finishStyleFromTemplate('so_template.vmat', CU_SAMPLE.replace(/\tF_PAINT_STYLE.*\n/, ''))!
    expect(s.paintStyle).toBe(0)
    expect(s.name).toBe('Solid Color')
  })

  it('distingue an_multi de an', () => {
    expect(finishStyleFromTemplate('an_multi_template.vmat', CU_SAMPLE.replace('6 //', '4 //'))!.name).toBe('Anodized Multicolored')
    expect(finishStyleFromTemplate('an_template.vmat', CU_SAMPLE.replace('6 //', '3 //'))!.name).toBe('Anodized')
  })

  it('ignora templates que não são de arma', () => {
    expect(finishStyleFromTemplate('glove.vmat', CU_SAMPLE)).toBeNull()
    expect(finishStyleFromTemplate('cu_template.vmat', CU_SAMPLE.replace('csgo_customweapon', 'csgo_customglove'))).toBeNull()
  })
})

describe('readTgaHeader', () => {
  function header(w: number, h: number, bpp: number, descriptor: number, type = 2): Uint8Array {
    const b = new Uint8Array(18)
    b[2] = type
    new DataView(b.buffer).setUint16(12, w, true)
    new DataView(b.buffer).setUint16(14, h, true)
    b[16] = bpp
    b[17] = descriptor
    return b
  }

  it('lê dimensões, bits e alpha', () => {
    const t = readTgaHeader(header(2048, 2048, 32, 8))
    expect(t).toMatchObject({ width: 2048, height: 2048, bitsPerPixel: 32, alphaBits: 8, rle: false, originTop: false })
    expect(readTgaHeader(header(512, 512, 24, 0x20, 10))).toMatchObject({ rle: true, originTop: true, alphaBits: 0 })
  })

  it('rejeita arquivos inválidos', () => {
    expect(() => readTgaHeader(new Uint8Array(4))).toThrow()
    expect(() => readTgaHeader(header(1, 1, 8, 0, 42))).toThrow(/desconhecido/)
  })

  it('potência de 2', () => {
    expect([1, 2, 1024, 2048, 4096].every(isPowerOfTwo)).toBe(true)
    expect([0, 3, 1000, 2047, -2].some(isPowerOfTwo)).toBe(false)
  })
})
