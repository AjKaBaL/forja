import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Mask } from '../src/shared/imaging/mask'
import { defaultBody, paintTriangles, parseGlb } from '../src/shared/model/glb'
import { brushMask3D, buildIslands, islandAt, islandMask, islandNeighbors, islandsInMask, locateUv, uvEdges } from '../src/shared/model/uv'
import { compositeInputsPath, weaponModelPaths } from '../src/main/models/catalog'
import { ModelService } from '../src/main/models/service'
import { findVrfCli } from '../src/main/models/vrf'
import { detectWorkshopEnvironment } from '../src/main/env/steam'

/** Monta um GLB mínimo: dois quadrados vizinhos no 3D (emenda) mas separados no UV, e uma parte "sticker". */
function makeGlb(): Uint8Array {
  // prettier-ignore
  const pos = [
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, // quadrado A
    1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0, // quadrado B (aresta x=1 compartilhada com A no 3D)
    5, 5, 5, 6, 5, 5, 5, 6, 5 //            triângulo do adesivo
  ]
  // prettier-ignore
  const uv = [
    0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5,
    0.5, 0.5, 1, 0.5, 1, 1, 0.5, 1,
    0.9, 0.1, 0.95, 0.1, 0.9, 0.15
  ]
  const paint = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
  const sticker = [8, 9, 10]
  const f32 = (a: number[]) => Buffer.from(new Float32Array(a).buffer)
  const u32 = (a: number[]) => Buffer.from(new Uint32Array(a).buffer)
  const chunks = [f32(pos), f32(uv), u32(paint), u32(sticker)]
  const offsets: number[] = []
  let o = 0
  for (const c of chunks) {
    offsets.push(o)
    o += c.length
  }
  const bin = Buffer.concat(chunks)
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offsets[i], byteLength: c.length })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: uv.length / 2, type: 'VEC2' },
      { bufferView: 2, componentType: 5125, count: paint.length, type: 'SCALAR' },
      { bufferView: 3, componentType: 5125, count: sticker.length, type: 'SCALAR' }
    ],
    materials: [{ name: 'weapon_test' }, { name: 'sticker_gaps' }],
    meshes: [
      {
        name: 'weapons\\models\\test\\weapon_test.vmdl_c.body_hd',
        primitives: [
          { attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 },
          { attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 3, material: 1 }
        ]
      }
    ]
  }
  let json = Buffer.from(JSON.stringify(gltf))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)])
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + binPad.length, 8)
  const jh = Buffer.alloc(8)
  jh.writeUInt32LE(json.length, 0)
  jh.writeUInt32LE(0x4e4f534a, 4)
  const bh = Buffer.alloc(8)
  bh.writeUInt32LE(binPad.length, 0)
  bh.writeUInt32LE(0x004e4942, 4)
  return new Uint8Array(Buffer.concat([header, jh, json, bh, binPad]))
}

describe('leitor de GLB', () => {
  it('lê corpos, partes e separa o que recebe a skin', () => {
    const m = parseGlb(makeGlb())
    expect(m.bodies).toHaveLength(1)
    const b = defaultBody(m)
    expect(b.name).toBe('hd')
    expect(b.parts.map((p) => [p.material, p.paint])).toEqual([
      ['weapon_test', true],
      ['sticker_gaps', false]
    ])
    expect(paintTriangles(b)).toHaveLength(12)
  })

  it('recusa arquivo que não é GLB', () => {
    expect(() => parseGlb(new Uint8Array(40))).toThrow(/GLB/)
  })
})

describe('ilhas UV', () => {
  const body = defaultBody(parseGlb(makeGlb()))
  const tris = paintTriangles(body)
  const isl = buildIslands(body, tris)

  it('separa as ilhas e acha a ilha de um ponto', () => {
    expect(isl.count).toBe(2)
    expect(islandAt(body, isl, 0.25, 0.25)).toBe(isl.triIsland[0])
    expect(islandAt(body, isl, 0.75, 0.75)).toBe(isl.triIsland[2])
    expect(islandAt(body, isl, 0.75, 0.25)).toBe(-1)
  })

  it('máscara da ilha cobre só a área dela', () => {
    const m = islandMask(body, isl, [isl.triIsland[0]], 64, 64)
    expect(m.bounds()).toEqual({ x: 0, y: 0, w: 32, h: 32 })
    let count = 0
    for (const v of m.data) if (v) count++
    expect(count).toBe(32 * 32)
  })

  it('acha a ilha vizinha do outro lado da emenda', () => {
    expect(islandNeighbors(body, isl, isl.triIsland[0])).toEqual([isl.triIsland[2]])
  })

  it('estende uma seleção parcial às ilhas inteiras', () => {
    const sel = new Mask(64, 64)
    sel.data[40 * 64 + 40] = 255
    expect(islandsInMask(body, isl, sel)).toEqual([isl.triIsland[2]])
  })

  it('pincel 3D atravessa a emenda: pega as duas ilhas perto da aresta compartilhada', () => {
    const m = brushMask3D(body, tris, [1, 0.5, 0], 0.2, 1, 64, 64)
    // perto da borda direita da ilha A (u≈0.5, v≈0.25) e da borda esquerda da ilha B (u≈0.5, v≈0.75)
    expect(m.data[16 * 64 + 31]).toBe(255)
    expect(m.data[48 * 64 + 32]).toBe(255)
    // longe do ponto, nada
    expect(m.data[16 * 64 + 2]).toBe(0)
    expect(m.data[48 * 64 + 62]).toBe(0)
  })

  it('localiza o ponto 3D de uma coordenada UV', () => {
    const r = locateUv(body, isl, 0.25, 0.25)
    expect(r?.position.map((v) => +v.toFixed(3))).toEqual([0.5, 0.5, 0])
  })

  it('lista as arestas do UV sem repetir', () => {
    expect(uvEdges(body, tris).length / 4).toBe(10)
  })
})

describe('catálogo de armas (items_game.txt)', () => {
  it('segue a cadeia de prefabs e junta blocos repetidos', () => {
    const txt = `"items_game" {
      "prefabs" { "rifle" { "model_player" "" } }
      "prefabs" { "weapon_ak47_prefab" { "prefab" "rifle" "model_player" "weapons/models/ak47/weapon_rif_ak47.vmdl" } }
      "items" { "7" { "name" "weapon_ak47" "prefab" "weapon_ak47_prefab" } }
      "items" { "507" { "name" "weapon_knife_karambit" "prefab" "melee_unusual" "model_player" "weapons/models/knife/knife_karambit/weapon_knife_karambit.vmdl" } }
    }`
    expect(weaponModelPaths(txt)).toEqual({
      weapon_ak47: 'weapons/models/ak47/weapon_rif_ak47.vmdl',
      weapon_knife_karambit: 'weapons/models/knife/knife_karambit/weapon_knife_karambit.vmdl'
    })
  })
})

// Teste com o jogo e o leitor de verdade (pula se não estiverem neste computador).
const cli = findVrfCli(join(tmpdir(), 'forja-sem-dados'), [join(import.meta.dirname, '..')])
describe.skipIf(!cli)('modelo oficial do CS2 (instalação real)', () => {
  it('extrai o AK-47, lê o corpo HD e acha ilhas UV dentro do quadrado 0–1', async () => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) return
    const cache = mkdtempSync(join(tmpdir(), 'forja-models-'))
    try {
      const svc = new ModelService(cache, () => cli)
      const catalog = await svc.catalog({ path: env.cs2Path, buildId: env.cs2BuildId })
      const rules = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'rules', 'cs2-workshop.json'), 'utf8')) as { weapons: { id: string }[] }
      expect(rules.weapons.filter((w) => !catalog[w.id]).map((w) => w.id)).toEqual([])
      const r = await svc.model({ path: env.cs2Path, buildId: env.cs2BuildId }, 'weapon_ak47')
      expect(existsSync(join(cache, `build-${env.cs2BuildId}`, 'models', 'weapon_ak47.glb'))).toBe(true)
      const model = parseGlb(r.bytes)
      expect(model.bodies.map((b) => b.name).sort()).toEqual(['hd', 'legacy'])
      const body = defaultBody(model)
      const tris = paintTriangles(body)
      expect(tris.length / 3).toBeGreaterThan(10000)
      for (const i of tris) {
        expect(body.uvs[i * 2]).toBeGreaterThanOrEqual(0)
        expect(body.uvs[i * 2 + 1]).toBeLessThanOrEqual(1)
      }
      const isl = buildIslands(body, tris)
      expect(isl.count).toBeGreaterThan(5)
      const again = await svc.model({ path: env.cs2Path, buildId: env.cs2BuildId }, 'weapon_ak47')
      expect(again.fromCache).toBe(true)

      // Etapa 4: texturas de composição oficiais (desgaste) da AK e de todas as armas da lista
      const cs2 = { path: env.cs2Path, buildId: env.cs2BuildId }
      const ci = await svc.compositeInputs(cs2, 'weapon_ak47')
      expect(Object.keys(ci.files)).toEqual(expect.arrayContaining(['cavity', 'ao', 'nopaint', 'masks', 'wear', 'grunge', 'color']))
      expect(ci.uvScale).toBeGreaterThan(0)
      expect(ci.weaponLength).toBeGreaterThan(10)
      const png = readFileSync(svc.compositeFile(cs2, 'weapon_ak47', ci.files.cavity))
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect((await svc.compositeInputs(cs2, 'weapon_ak47')).fromCache).toBe(true)
      const index = JSON.parse(readFileSync(join(cache, `build-${env.cs2BuildId}`, 'composite_index.json'), 'utf8')) as string[]
      const noComposite = rules.weapons.filter((w) => !compositeInputsPath(catalog[w.id], index)).map((w) => w.id)
      expect(noComposite).toEqual([])
      // faca: canais juntos numa textura só
      const knife = await svc.compositeInputs(cs2, 'weapon_knife_karambit')
      expect(knife.files.aopacked).toBeTruthy()
      // textura de posição (EXR) para os estilos projetados
      expect(ci.files.position).toBe('position.exr')
      const exr = readFileSync(svc.compositeFile(cs2, 'weapon_ak47', ci.files.position))
      expect(exr.readUInt32LE(0)).toBe(20000630) // assinatura OpenEXR
      // textura própria de um estilo (rampa de cor da Patina), pelo caminho do .vcompmat
      const ramp = await svc.styleAsset(cs2, 'workshop/paintkits/templates/copper_patina_ramp_tga_7a6d4127.vtex')
      expect(Buffer.from(ramp).subarray(1, 4).toString()).toBe('PNG')
      await expect(svc.styleAsset(cs2, '../../etc/passwd.vtex')).rejects.toThrow(/inválido/)
    } finally {
      rmSync(cache, { recursive: true, force: true })
    }
  }, 180000)
})

describe('instalação do leitor', () => {
  it('recusa um download que não confere com o hash oficial', async () => {
    const { installVrf } = await import('../src/main/models/vrf')
    const dir = mkdtempSync(join(tmpdir(), 'forja-vrf-'))
    try {
      await expect(installVrf(join(dir, 'source2viewer'), async () => new Uint8Array([1, 2, 3]))).rejects.toThrow(/não confere/)
      expect(existsSync(join(dir, 'source2viewer'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(!process.env.FORJA_TEST_DOWNLOAD)('baixa do GitHub oficial, confere e instala', async () => {
    const { installVrf, vrfVersion, VRF_VERSION } = await import('../src/main/models/vrf')
    const dir = mkdtempSync(join(tmpdir(), 'forja-vrf-'))
    try {
      const exe = await installVrf(join(dir, 'source2viewer'), async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer()))
      expect(await vrfVersion(exe)).toBe(VRF_VERSION)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 600000)
})

describe('distorção do UV', () => {
  it('acusa o triângulo esticado', async () => {
    const { uvDistortion, uvDistortionMask } = await import('../src/shared/model/uv')
    // 3 quadrados iguais no 3D; o terceiro recebe 1/16 da área de UV (textura 4× esticada)
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 3, 1, 0, 2, 1, 0, 4, 0, 0, 5, 0, 0, 5, 1, 0, 4, 1, 0])
    const uv = new Float32Array([0, 0, 0.3, 0, 0.3, 0.3, 0, 0.3, 0.4, 0, 0.7, 0, 0.7, 0.3, 0.4, 0.3, 0.8, 0.8, 0.875, 0.8, 0.875, 0.875, 0.8, 0.875])
    const tris = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11])
    const body = { name: 'hd', positions: pos, normals: null, uvs: uv, parts: [{ material: 'm', indices: tris, paint: true }] }
    const st = uvDistortion(body, tris)
    expect(st[0]).toBeCloseTo(1, 3)
    expect(st[4]).toBeCloseTo(4, 2)
    const r = uvDistortionMask(body, tris, 64, 64)
    expect(r.fraction).toBeCloseTo(2 / 6, 3)
    expect(r.mask.data[Math.floor(0.84 * 64) * 64 + Math.floor(0.84 * 64)]).toBe(255)
    expect(r.mask.data[10 * 64 + 10]).toBe(0)
  })
})
