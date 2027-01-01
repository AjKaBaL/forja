// Leitor de GLB (glTF binário) gerado pelo Source2Viewer a partir dos modelos oficiais do CS2.
// Só lê o que a Forja precisa: posições, normais, UV de pintura e os triângulos de cada material.
// Funções puras, sem DOM: usadas pela interface e pelos testes.

export interface ModelPart {
  /** Nome do material no modelo oficial (ex.: "weapon_rif_ak47", "sticker_gaps"). */
  material: string
  /** Triângulos (3 índices por triângulo) que apontam para os vértices do corpo. */
  indices: Uint32Array
  /** true se a skin é aplicada nesta parte. */
  paint: boolean
}

export interface ModelBody {
  /** "hd" (modelo atual do CS2), "legacy" (modelo antigo, só para skins marcadas como legadas) ou outro nome. */
  name: string
  positions: Float32Array
  normals: Float32Array | null
  /** UV de pintura (TEXCOORD_0). v = 0 é o topo da textura, como nos pixels da imagem. */
  uvs: Float32Array
  parts: ModelPart[]
}

export interface WeaponModel {
  bodies: ModelBody[]
}

/** Materiais que existem no modelo mas não recebem a skin. */
const NON_PAINT = /sticker|scope_lens|shared_scope$|_bullet$|chargemeter|eholster/i

interface Gltf {
  accessors: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[]
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[]
  materials?: { name?: string }[]
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }

export function parseGlb(bytes: Uint8Array): WeaponModel {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('Arquivo de modelo inválido (não é GLB).')
  if (dv.getUint32(4, true) !== 2) throw new Error('Versão de GLB não suportada.')
  let offset = 12
  let json: Gltf | null = null
  let bin: Uint8Array | null = null
  while (offset + 8 <= bytes.byteLength) {
    const len = dv.getUint32(offset, true)
    const type = dv.getUint32(offset + 4, true)
    const chunk = bytes.subarray(offset + 8, offset + 8 + len)
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk)) as Gltf
    else if (type === 0x004e4942) bin = chunk
    offset += 8 + len
  }
  if (!json || !bin) throw new Error('GLB sem dados de malha.')
  const g = json
  const data = bin

  function read(accIndex: number, want: 'float' | 'uint'): { arr: Float32Array | Uint32Array; size: number } {
    const a = g.accessors[accIndex]
    if (!a) throw new Error(`Accessor ${accIndex} inexistente.`)
    const size = COMPONENTS[a.type]
    const out = want === 'float' ? new Float32Array(a.count * size) : new Uint32Array(a.count * size)
    if (a.bufferView === undefined) return { arr: out, size }
    const bv = g.bufferViews[a.bufferView]
    const bytesPer = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 || a.componentType === 5122 ? 2 : 1
    const stride = bv.byteStride || bytesPer * size
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    if (base + stride * (a.count - 1) + bytesPer * size > data.byteLength) throw new Error('Dados do modelo truncados.')
    for (let i = 0; i < a.count; i++)
      for (let c = 0; c < size; c++) {
        const o = base + i * stride + c * bytesPer
        let v: number
        switch (a.componentType) {
          case 5126: v = view.getFloat32(o, true); break
          case 5125: v = view.getUint32(o, true); break
          case 5123: v = view.getUint16(o, true); if (a.normalized) v /= 65535; break
          case 5121: v = view.getUint8(o); if (a.normalized) v /= 255; break
          case 5122: v = view.getInt16(o, true); if (a.normalized) v = Math.max(v / 32767, -1); break
          case 5120: v = view.getInt8(o); if (a.normalized) v = Math.max(v / 127, -1); break
          default: throw new Error(`Tipo de componente ${a.componentType} não suportado.`)
        }
        out[i * size + c] = v
      }
    return { arr: out, size }
  }

  const bodies: ModelBody[] = []
  for (const mesh of g.meshes) {
    const prims = mesh.primitives.filter((p) => (p.mode ?? 4) === 4 && p.attributes.POSITION !== undefined && p.attributes.TEXCOORD_0 !== undefined)
    if (!prims.length) continue
    // Primitivos do mesmo corpo podem ter vértices próprios ou compartilhados: junta tudo num só conjunto.
    const rawName = (mesh.name ?? 'body').split('.').pop() ?? 'body'
    const name = rawName.replace(/^body_/, '')
    const sets = new Map<string, number>() // conjunto de vértices → deslocamento no corpo
    const pos: Float32Array[] = []
    const uv: Float32Array[] = []
    const nor: (Float32Array | null)[] = []
    let vertexCount = 0
    const parts: ModelPart[] = []
    for (const p of prims) {
      const key = `${p.attributes.POSITION}/${p.attributes.TEXCOORD_0}/${p.attributes.NORMAL ?? -1}`
      let base = sets.get(key)
      const count = g.accessors[p.attributes.POSITION].count
      if (base === undefined) {
        base = vertexCount
        sets.set(key, base)
        pos.push(read(p.attributes.POSITION, 'float').arr as Float32Array)
        uv.push(read(p.attributes.TEXCOORD_0, 'float').arr as Float32Array)
        nor.push(p.attributes.NORMAL !== undefined ? (read(p.attributes.NORMAL, 'float').arr as Float32Array) : null)
        vertexCount += count
      }
      const material = g.materials?.[p.material ?? -1]?.name ?? `material_${p.material ?? 0}`
      const local = p.indices !== undefined ? (read(p.indices, 'uint').arr as Uint32Array) : Uint32Array.from({ length: count }, (_, i) => i)
      const indices = new Uint32Array(local.length - (local.length % 3))
      for (let i = 0; i < indices.length; i++) {
        if (local[i] >= count) throw new Error('Índice de vértice fora do modelo.')
        indices[i] = local[i] + base
      }
      parts.push({ material, indices, paint: !NON_PAINT.test(material) })
    }
    const concat = (arrs: Float32Array[], size: number) => {
      const out = new Float32Array(vertexCount * size)
      let o = 0
      for (const a of arrs) {
        out.set(a, o)
        o += a.length
      }
      return out
    }
    const normals = nor.every((n) => n) ? concat(nor as Float32Array[], 3) : null
    bodies.push({ name, positions: concat(pos, 3), normals, uvs: concat(uv, 2), parts })
  }
  if (!bodies.length) throw new Error('O modelo não tem malhas com UV.')
  return { bodies }
}

/** Corpo usado para skins novas: "hd" quando existe; senão o primeiro corpo (facas só têm um). */
export function defaultBody(model: WeaponModel): ModelBody {
  return model.bodies.find((b) => b.name === 'hd') ?? model.bodies.find((b) => b.name === 'legacy') ?? model.bodies[0]
}

/** Junta os triângulos de todas as partes que recebem a skin. */
export function paintTriangles(body: ModelBody): Uint32Array {
  const parts = body.parts.filter((p) => p.paint)
  const total = parts.reduce((n, p) => n + p.indices.length, 0)
  const out = new Uint32Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p.indices, o)
    o += p.indices.length
  }
  return out
}
