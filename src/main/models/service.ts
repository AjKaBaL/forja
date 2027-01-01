// Modelos oficiais das armas, com cache por build do CS2 (só lê do jogo de novo quando ele atualiza).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseVdf, vdfGet, type VdfObject } from '../parsers/vdf'
import { compiledPath, compositeInputsPath, weaponModelPaths } from './catalog'
import { decompileFiles, exportModelGlb, extractFile, listVpk } from './vrf'

export interface Cs2Location {
  path: string
  buildId: string | null
}

export class ModelService {
  private inflight = new Map<string, Promise<unknown>>()

  constructor(
    private readonly cacheRoot: string,
    private readonly cli: () => string | null
  ) {}

  private requireCli(): string {
    const cli = this.cli()
    if (!cli) throw new Error('O leitor de modelos não está instalado. Instale na tela Ambiente.')
    return cli
  }

  private dir(cs2: Cs2Location): string {
    const d = join(this.cacheRoot, `build-${(cs2.buildId ?? 'desconhecida').replace(/[^\w.-]/g, '_')}`)
    mkdirSync(d, { recursive: true })
    return d
  }

  static vpk(cs2: Cs2Location): string {
    return join(cs2.path, 'game', 'csgo', 'pak01_dir.vpk')
  }

  private once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const cur = this.inflight.get(key)
    if (cur) return cur as Promise<T>
    const p = fn().finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  /** Arma → caminho do modelo, lido do items_game.txt do jogo instalado. */
  catalog(cs2: Cs2Location): Promise<Record<string, string>> {
    const file = join(this.dir(cs2), 'catalog.json')
    if (existsSync(file)) return Promise.resolve(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)
    return this.once(file, async () => {
      const txt = join(this.dir(cs2), 'items_game.txt')
      if (!existsSync(txt)) await extractFile(this.requireCli(), ModelService.vpk(cs2), 'scripts/items/items_game.txt', txt)
      const map = weaponModelPaths(readFileSync(txt, 'utf8'))
      if (!Object.keys(map).length) throw new Error('Nenhuma arma encontrada no items_game.txt do CS2.')
      writeFileSync(file, JSON.stringify(map, null, 1))
      return map
    })
  }

  /** GLB do modelo oficial da arma. */
  async model(cs2: Cs2Location, weaponId: string): Promise<{ modelPath: string; bytes: Uint8Array; fromCache: boolean }> {
    if (!/^weapon_[a-z0-9_]+$/.test(weaponId)) throw new Error('Arma inválida.')
    const map = await this.catalog(cs2)
    const modelPath = map[weaponId]
    if (!modelPath) throw new Error(`O CS2 instalado não tem modelo para "${weaponId}".`)
    const file = join(this.dir(cs2), 'models', `${weaponId}.glb`)
    if (existsSync(file)) return { modelPath, bytes: readFileSync(file), fromCache: true }
    await this.once(file, async () => {
      mkdirSync(join(this.dir(cs2), 'models'), { recursive: true })
      await exportModelGlb(this.requireCli(), ModelService.vpk(cs2), compiledPath(modelPath), file)
    })
    return { modelPath, bytes: readFileSync(file), fromCache: false }
  }

  /** Lista dos materiais de composição de todas as armas (cache por build). */
  private compositeIndex(cs2: Cs2Location): Promise<string[]> {
    const file = join(this.dir(cs2), 'composite_index.json')
    if (existsSync(file)) return Promise.resolve(JSON.parse(readFileSync(file, 'utf8')) as string[])
    return this.once(file, async () => {
      const list = (await listVpk(this.requireCli(), ModelService.vpk(cs2), 'weapons/models/', 'vmat_c')).filter((p) => /_composite_inputs\.vmat_c$/i.test(p))
      if (!list.length) throw new Error('Nenhum material de composição de arma encontrado no CS2.')
      writeFileSync(file, JSON.stringify(list))
      return list
    })
  }

  /**
   * Texturas de composição da arma (cavidade, oclusão, máscara sem pintura, máscaras de pintura por
   * números, normais de superfície, cor/rugosidade/metal originais) e as texturas de desgaste e grunge
   * compartilhadas. Tudo descompilado do CS2 instalado e guardado no cache da build.
   * (A cor original tem 4096×4096 e alpha com dados; não é reduzida aqui para não estragar o alpha.)
   */
  async compositeInputs(cs2: Cs2Location, weaponId: string): Promise<{ uvScale: number | null; weaponLength: number | null; files: Record<string, string>; sources: Record<string, string>; fromCache: boolean }> {
    if (!/^weapon_[a-z0-9_]+$/.test(weaponId)) throw new Error('Arma inválida.')
    const dir = join(this.dir(cs2), 'composite', weaponId)
    const metaFile = join(dir, 'meta.json')
    type Meta = { v?: number; uvScale: number | null; weaponLength: number | null; files: Record<string, string>; sources: Record<string, string> }
    if (existsSync(metaFile)) {
      const cached = JSON.parse(readFileSync(metaFile, 'utf8')) as Meta
      // Cache de versão anterior (sem a textura de posição): extrai de novo.
      if (cached.v === COMPOSITE_CACHE_VERSION) return { ...cached, fromCache: true }
    }
    const meta = await this.once(metaFile, async (): Promise<Meta> => {
      const cli = this.requireCli()
      const vpk = ModelService.vpk(cs2)
      const map = await this.catalog(cs2)
      const modelPath = map[weaponId]
      if (!modelPath) throw new Error(`O CS2 instalado não tem modelo para "${weaponId}".`)
      const ci = compositeInputsPath(modelPath, await this.compositeIndex(cs2))
      if (!ci) throw new Error(`A arma "${weaponId}" não tem material de composição no CS2 instalado.`)

      const tmp = `${dir}.tmp-${process.pid}`
      rmSync(tmp, { recursive: true, force: true })
      try {
        const files = await decompileFiles(cli, vpk, [ci, WEAR_TEXTURE, GRUNGE_TEXTURE], tmp)
        const vmatFile = files.find((f) => f.toLowerCase().endsWith('.vmat'))
        if (!vmatFile) throw new Error('O leitor não conseguiu abrir o material de composição da arma.')
        const layer = (vdfGet(parseVdf(readFileSync(vmatFile, 'utf8')), 'Layer0') ?? {}) as VdfObject
        const findPng = (assetPath: string): string | undefined => {
          const base = assetPath.replace(/\\/g, '/').split('/').pop()!.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
          return files.find((f) => f.toLowerCase().endsWith('.png') && basename(f).toLowerCase().replace(/\.png$/, '') === base)
        }
        mkdirSync(dir, { recursive: true })
        const out: Record<string, string> = {}
        const sources: Record<string, string> = {}
        const put = (key: string, src: string | undefined, origin: string): void => {
          if (!src) return
          const ext = src.toLowerCase().endsWith('.exr') ? 'exr' : 'png'
          writeFileSync(join(dir, `${key}.${ext}`), readFileSync(src))
          out[key] = `${key}.${ext}`
          sources[key] = origin
        }
        for (const [key, param] of Object.entries(COMPOSITE_TEXTURES)) {
          const asset = layer[param]
          if (typeof asset === 'string' && !asset.startsWith('[')) put(key, findPng(asset), asset)
        }
        // Posição 3D de cada ponto do UV (EXR em ponto flutuante, normalizada 0–1): projeção dos estilos de padrão projetado.
        const pos = layer.TexturePosition1
        if (typeof pos === 'string') {
          const base = pos.replace(/\\/g, '/').split('/').pop()!.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
          put('position', files.find((f) => f.toLowerCase().endsWith('.exr') && basename(f).toLowerCase().startsWith(base)), pos)
        }
        put('wear', findPng(WEAR_TEXTURE.replace(/\.vtex_c$/, '')), WEAR_TEXTURE.replace(/_c$/, ''))
        put('grunge', findPng(GRUNGE_TEXTURE.replace(/\.vtex_c$/, '')), GRUNGE_TEXTURE.replace(/_c$/, ''))
        // Sem F_SEPARATE_CHANNEL_INPUTS (ex.: facas), a textura de oclusão vem com os canais juntos:
        // R = cavidade, G = oclusão, B = sem pintura (confirmado descompilando o karambit).
        if (!out.cavity && out.ao && layer.F_SEPARATE_CHANNEL_INPUTS !== '1') {
          renameSync(join(dir, 'ao.png'), join(dir, 'aopacked.png'))
          out.aopacked = 'aopacked.png'
          sources.aopacked = sources.ao
          delete out.ao
          delete sources.ao
        }
        if (!out.wear) throw new Error('Textura de desgaste do CS2 não encontrada.')
        if (!out.cavity && !out.aopacked) throw new Error(`A arma "${weaponId}" não tem textura de cavidade no CS2 instalado.`)
        const num = (k: string): number | null => {
          const v = Number(layer[k])
          return typeof layer[k] === 'string' && Number.isFinite(v) ? v : null
        }
        const m: Meta = { v: COMPOSITE_CACHE_VERSION, uvScale: num('g_flUvScale1'), weaponLength: num('g_flWeaponLength1'), files: out, sources }
        writeFileSync(metaFile, JSON.stringify(m, null, 1))
        return m
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    })
    return { ...meta, fromCache: false }
  }

  /**
   * Textura padrão de um estilo (ex.: rampa de cor da Patina), pelo caminho compilado que o
   * .vcompmat oficial indica. Descompilada do VPK para PNG e guardada no cache da build.
   */
  async styleAsset(cs2: Cs2Location, runtimePath: string): Promise<Uint8Array> {
    const clean = runtimePath.replace(/\\/g, '/').replace(/_c$/, '')
    if (!/^[a-z0-9_][a-z0-9_/.-]*\.vtex$/i.test(clean) || clean.includes('..')) throw new Error('Caminho de textura inválido.')
    const file = join(this.dir(cs2), 'assets', `${clean.replace(/\//g, '__').replace(/\.vtex$/i, '')}.png`)
    if (existsSync(file)) return readFileSync(file)
    await this.once(file, async () => {
      const tmp = `${file}.tmp-${process.pid}`
      rmSync(tmp, { recursive: true, force: true })
      try {
        const files = await decompileFiles(this.requireCli(), ModelService.vpk(cs2), [`${clean}_c`], tmp)
        const png = files.find((f) => f.toLowerCase().endsWith('.png'))
        if (!png) throw new Error(`A textura "${clean}" não foi encontrada nos arquivos do CS2.`)
        mkdirSync(join(this.dir(cs2), 'assets'), { recursive: true })
        writeFileSync(file, readFileSync(png))
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    })
    return readFileSync(file)
  }

  /** Caminho de uma textura de composição no cache (depois de compositeInputs). */
  compositeFile(cs2: Cs2Location, weaponId: string, file: string): string {
    if (!/^[a-z]+\.(png|exr)$/.test(file)) throw new Error('Arquivo inválido.')
    return join(this.dir(cs2), 'composite', weaponId, file)
  }
}

const COMPOSITE_CACHE_VERSION = 2

/** Parâmetro do material composite_inputs → nome curto no cache. */
const COMPOSITE_TEXTURES: Record<string, string> = {
  cavity: 'TextureCavity1',
  ao: 'TextureAmbientOcclusion1',
  nopaint: 'TextureNoPaint1',
  masks: 'TextureMasks1',
  surface: 'TextureSurface1',
  color: 'TextureColor1',
  rough: 'TextureRoughness1',
  metal: 'TextureMetalness1'
}

/**
 * Texturas de desgaste e grunge padrão dos templates (TextureWear/TextureGrunge →
 * paint_wear.psd / gun_grunge.psd). A versão compilada é a que os .vcompmat oficiais referenciam.
 */
export const WEAR_TEXTURE = 'materials/models/weapons/customization/shared/paint_wear_psd_41a616da.vtex_c'
export const GRUNGE_TEXTURE = 'materials/models/weapons/customization/shared/gun_grunge_psd_66b72907.vtex_c'
