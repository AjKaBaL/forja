// "Ajustar metais e pegador" (antes só o botão "Destacar metais" da Bancada 3D): o mesmo plano da
// criação automática aplicado numa skin já pintada (ex.: feita com uma imagem própria em "Arte na arma").
// Mecanismo, ferrolho, peças pequenas e frente da arma num metal que contrasta com a arte; cano numa
// segunda cor de metal no tom da arte; empunhadura em borracha; metal de verdade nos mapas de metal e
// rugosidade; e essas peças mais resistentes ao desgaste. A coronha e os painéis continuam com a arte.

import type { FinishStyleInfo } from '@shared/types'
import { DURABLE_ALPHA, STYLE_TRAITS, styleCode } from '@shared/finishModel'
import { paramKey } from '@shared/finish'
import { rasterizeTriangles } from '@shared/model/uv'
import { classifyParts, muzzleAtMax } from '@shared/livery'
import { finishPixel, fromHex, rubberTone, RUBBER_ART } from '@shared/materials'
import { gripPixel, gripSurface, magazineBase } from '@shared/grip'
import { bodyMetalParts, contrastMetal, metalPlan, partRoles, toneMetal, triRoles } from '@shared/composition'
import type { AtelierEngine } from './engine'
import type { ModelData } from './model3d'
import { pngToImageData } from '../aiGuard'

/** Liga os mapas de metal e rugosidade (se o estilo tem) para os metais brilharem de verdade. */
function ensureMaterialMaps(engine: AtelierEngine, style: FinishStyleInfo | null | undefined): void {
  const spec = style?.spec
  if (!spec) return
  const wanted: [string, string][] = [
    ['g_bUseRoughness', 'TexturePaintRoughness'],
    ['g_bUseMetalness', 'TexturePaintMetalness']
  ]
  const on: string[] = []
  for (const [toggle, mapId] of wanted) {
    const p = spec.params.find((x) => x.name === toggle)
    if (!p) continue
    if (!engine.meta.maps.some((m) => m.id === mapId)) engine.addMap(mapId)
    on.push(paramKey(p))
  }
  if (engine.meta.activeMapId !== 'TexturePattern') engine.switchMap('TexturePattern')
  if (on.length && on.some((k) => engine.meta.finish?.values[k] !== true))
    engine.setFinish('Mapas de material', (f) => {
      for (const k of on) f.values[k] = true
    })
}

export async function highlightParts(engine: AtelierEngine, md: ModelData, opts: { style: FinishStyleInfo | null | undefined; customMetal?: string | null; keepBody?: boolean }): Promise<{ light: string }> {
  const { style, customMetal = null, keepBody = false } = opts
  ensureMaterialMaps(engine, style)
  if (engine.meta.activeMapId !== 'TexturePattern') engine.switchMap('TexturePattern')
  // camada própria NO TOPO (acima das artes): se pintasse na camada ativa, podia ficar por baixo de uma
  // "Arte — …" e não aparecer; assim também dá para esconder ou apagar só o ajuste
  const pat = engine.meta.maps.find((m) => m.id === 'TexturePattern')
  const top = pat?.layers[pat.layers.length - 1]
  if (top) engine.setActiveLayer(top.id)
  engine.addLayer('Metais e pegador')
  const { body, tris } = md
  // as peças com a textura de fábrica da arma (aço x pintura), como na criação automática:
  // sem ela, juntas do bipé, detalhes do carregador e frisos ficavam fora do metal
  const comp = await window.forja.models.compositeInputs(md.weaponId).catch(() => null)
  const og = comp?.textures.color ? await pngToImageData(comp.textures.color).catch(() => null) : null
  const original = og ? { width: og.width, height: og.height, data: new Uint8Array(og.data.buffer) } : null
  const parts = classifyParts(body, tris, original)
  // o mesmo plano da criação automática (com os ajustes finos de cada arma)
  const plan = metalPlan(body, tris, parts, md.weaponId)
  // "sem o corpo": as peças de metal em cima do corpo (receptor) ficam com a arte — o usuário pinta à mão
  if (keepBody)
    for (const p of bodyMetalParts(body, tris, parts, [...plan.highlight, ...plan.light, ...plan.dark], md.weaponId)) {
      plan.highlight.delete(p)
      plan.light.delete(p)
      plan.dark.delete(p)
    }
  const mech = plan.highlight
  const front = plan.front
  const flat = engine.flatten('TexturePattern')
  const art = { width: flat.width, height: flat.height, data: new Uint8Array(flat.data.buffer) }
  const hex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
  const maskOf = (pick: (p: number) => boolean) => rasterizeTriangles(body, tris, engine.width, engine.height, (t) => pick(parts.partOfTri[t]))
  // a cor de contraste é medida SÓ na arte (painéis), não nas peças que já são metal
  const onlyArt = maskOf((p) => parts.kinds[p] === 'painel' && !mech.has(p) && !front.all.has(p))
  for (let i = 0; i < onlyArt.data.length; i++) if (!onlyArt.data[i]) art.data[i * 4 + 3] = 0
  const light = customMetal ?? hex(contrastMetal(art))
  // cano: segunda cor de metal, no tom principal da arte
  const dark = hex(toneMetal(art))
  const apply = (mask: ReturnType<typeof maskOf>, color: string) => {
    if (!mask.bounds()) return
    engine.fillMask('Destacar metais', mask, color)
    engine.fillMask('Destacar metais (metal)', mask, '#ebebeb', 'TexturePaintMetalness')
    engine.fillMask('Destacar metais (metal)', mask, '#464646', 'TexturePaintRoughness')
  }
  apply(maskOf((p) => mech.has(p)), light)
  const pr = partRoles(body, tris, parts, md.weaponId)
  // rifles de precisão: o cano leva o segundo visual (padrão do tema) — não cobre com metal liso
  if (!pr.includes('secundario')) apply(maskOf((p) => plan.barrel.has(p)), dark)
  // rifles de precisão: metais do ferrolho divididos (claro / escuro) e lentes em vidro escuro
  const lc = fromHex(light)
  apply(maskOf((p) => plan.light.has(p)), hex([lc[0] + (245 - lc[0]) * 0.55, lc[1] + (242 - lc[1]) * 0.55, lc[2] + (235 - lc[2]) * 0.55]))
  apply(maskOf((p) => plan.dark.has(p)), dark)
  const lensMask = maskOf((p) => plan.lens.has(p))
  if (lensMask.bounds()) {
    engine.fillMask('Destacar metais (lentes)', lensMask, '#0c0f16')
    engine.fillMask('Destacar metais (lentes)', lensMask, '#000000', 'TexturePaintMetalness')
    engine.fillMask('Destacar metais (lentes)', lensMask, '#141414', 'TexturePaintRoughness')
  }
  // metal do carregador (fundo e faixa das costas): metal de destaque, igual à criação automática
  const roleTri = triRoles(body, tris, parts.partOfTri, pr, md.weaponId)
  const isMetal = (p: number) => mech.has(p) || plan.barrel.has(p) || plan.rubber.has(p) || front.all.has(p) || parts.kinds[p] !== 'painel'
  const mb = magazineBase(body, tris, (t) => roleTri[t] === 'carregador' && !isMetal(parts.partOfTri[t]), engine.width, engine.height, muzzleAtMax(body, tris, parts))
  const mbMask = maskOf(() => false)
  for (let i = 0; i < mb.length; i++) if (mb[i]) mbMask.data[i] = 255
  apply(mbMask, light)
  // empunhadura no modelo aprovado: borracha grafite com quadriculado em quase todo o lado,
  // moldura lisa fina e a base (sapata) no metal de destaque — igual à criação automática
  const grips = plan.rubber
  const W = engine.width
  const gs = grips.size ? gripSurface(body, tris, parts.partOfTri, grips, W, engine.height, plan.gripBase) : null
  const gm = maskOf((p) => grips.has(p))
  if (gs) for (let i = 0; i < gs.flag.length; i++) if (gs.flag[i]) gm.data[i] = 255
  if (gs && gm.bounds()) {
    const rt = rubberTone(art)
    const accent = fromHex(light)
    const rub = (x: number, y: number) => {
      const o = (y * W + x) * 4
      const base = [0, 1, 2].map((k) => art.data[o + k] * RUBBER_ART + rt[k] * (1 - RUBBER_ART)) as [number, number, number]
      return gripPixel(gs, y * W + x, W, base, accent) ?? finishPixel('borracha', base, x, y, W, 0, gs.border)
    }
    engine.fillMask('Destacar metais (borracha)', gm, rub)
    engine.fillMask('Destacar metais (borracha)', gm, (x, y) => {
      const v = rub(x, y)[3]
      return [v, v, v]
    }, 'TexturePaintMetalness')
    engine.fillMask('Destacar metais (borracha)', gm, (x, y) => {
      const v = rub(x, y)[4]
      return [v, v, v]
    }, 'TexturePaintRoughness')
  }
  // metal e empunhadura mais duráveis no desgaste (alpha do padrão < 128), se o estilo usa
  if (style && STYLE_TRAITS[styleCode(style.templateFile)]?.alphaDurability) {
    if (!engine.meta.maps.some((m) => m.id === 'PatternAlpha')) {
      engine.addMap('PatternAlpha')
      engine.switchMap('TexturePattern')
    }
    const dm = maskOf((p) => mech.has(p) || front.all.has(p) || grips.has(p))
    if (dm.bounds()) engine.fillMask('Destacar metais (resistente ao desgaste)', dm, hex([DURABLE_ALPHA, DURABLE_ALPHA, DURABLE_ALPHA]), 'PatternAlpha')
  }
  if (engine.meta.activeMapId !== 'TexturePattern') engine.switchMap('TexturePattern')
  return { light }
}
