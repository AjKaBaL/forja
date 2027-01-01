import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { defaultBody, paintTriangles, parseGlb } from '../src/shared/model/glb'
import { classifyParts, projectDesign, projectionFrame, sideAspect, sideViewFromTexture } from '../src/shared/livery'
import { branchMotif, detailColor, materialMaps, partRoles, pickDetailTone, richPaint, ROLE_CODE, colorWords, coverBox, partSubjects, roleBoxes, triRoles, mechanismParts, contrastMetal, frontParts, toneMetal, boltParts, extraMetalParts, veinMaterial, widenWithScene, metalPlan, emblemPattern, scatterStickers, salientSide, mirrorX, coverBand, scopeLip, artTones, towerSide, shiftToward, sceneLayout, type PartRole } from '../src/shared/composition'

// modelos oficiais extraídos pela Forja neste computador (o teste pula se não houver)
const MODELS = join(process.env.APPDATA ?? '', 'Forja', 'cache', 'models', 'build-26445667', 'models')
const has = (w: string) => existsSync(join(MODELS, `${w}.glb`))

const ROLE_COLOR: Record<PartRole, [number, number, number]> = {
  principal: [235, 235, 235],
  carregador: [200, 120, 220],
  guarda: [80, 160, 255],
  coronha: [150, 90, 40],
  empunhadura: [30, 30, 30],
  metal: [90, 90, 100],
  detalhe: [230, 180, 40],
  luneta: [255, 120, 60],
  secundario: [20, 60, 140],
  lente: [0, 0, 0]
}

/** PNG mínimo (RGBA) para a prévia opcional (PREVIEW_DIR). */
function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(d.length)
    const td = Buffer.concat([Buffer.from(t), d])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** Vista de lado com a cor do papel de cada peça (para conferir a olho). */
function sideView(weapon: string, roles: PartRole[], partOfTri: Int32Array, body: ReturnType<typeof defaultBody>, tris: Uint32Array): void {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const W = 900
  const H = Math.round((W * (f.max[1] - f.min[1])) / (f.max[la] - f.min[la]))
  const img = new Uint8Array(W * H * 4)
  const zb = new Float32Array(W * H).fill(-Infinity)
  const pos = body.positions
  const sa = f.sideAxis
  for (let t = 0; t < tris.length / 3; t++) {
    const P = [0, 1, 2].map((k) => {
      const v = tris[t * 3 + k] * 3
      return [((pos[v + la] - f.min[la]) / (f.max[la] - f.min[la])) * W, (1 - (pos[v + 1] - f.min[1]) / (f.max[1] - f.min[1])) * H, pos[v + sa]]
    })
    const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
    if (Math.abs(ar) < 1e-9) continue
    const c = ROLE_COLOR[roles[partOfTri[t]]]
    for (let y = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))); y <= Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1]))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))); x <= Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))); x++) {
        const l0 = ((P[1][0] - x) * (P[2][1] - y) - (P[2][0] - x) * (P[1][1] - y)) / ar
        const l1 = ((P[2][0] - x) * (P[0][1] - y) - (P[0][0] - x) * (P[2][1] - y)) / ar
        const l2 = 1 - l0 - l1
        if (l0 < 0 || l1 < 0 || l2 < 0) continue
        const z = P[0][2] * l0 + P[1][2] * l1 + P[2][2] * l2
        const i = y * W + x
        if (z <= zb[i]) continue
        zb[i] = z
        img.set([...c, 255], i * 4)
      }
  }
  mkdirSync(process.env.PREVIEW_DIR!, { recursive: true })
  writeFileSync(join(process.env.PREVIEW_DIR!, `papeis-${weapon}.png`), png(W, H, img))
}

describe('composição por peça (estrutura das skins lançadas)', () => {
  it('materiais: veios metálicos e galhos a nanquim são reproduzíveis e cobrem a imagem', () => {
    const a = veinMaterial(200, 60, [40, 40, 46], [214, 164, 64], 7)
    expect(Buffer.from(a.data).equals(Buffer.from(veinMaterial(200, 60, [40, 40, 46], [214, 164, 64], 7).data))).toBe(true)
    const b = branchMotif(200, 60, [235, 235, 230], [40, 40, 46], [90, 90, 100], 3)
    let dark = 0
    for (let i = 0; i < b.data.length; i += 4) if (b.data[i] < 120) dark++
    expect(dark / (200 * 60)).toBeGreaterThan(0.01)
    expect(dark / (200 * 60)).toBeLessThan(0.5)
    // peças pequenas: a cor que encaixa na skin (não sempre dourado)
    expect(pickDetailTone(['#1b3a8c', '#f2b632'], [27, 58, 140])).toBe('destaque')
    expect(pickDetailTone(['#2a2a30'], [40, 40, 46])).toBe('metal')
    expect(pickDetailTone(['#e8e4dc'], [232, 228, 220])).toBe('original')
    expect(detailColor('destaque', [200, 30, 30], [30, 30, 30])).toEqual([200, 30, 30])
  })

  it('tinta com mescla: a borda entre duas cores vira degradê e a cor chapada ganha variação', () => {
    const w = 400
    const h = 120
    const d = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const gold = Math.abs(x - y * 2 - 100) < 18
        d.set(gold ? [214, 164, 64, 255] : [110, 100, 200, 255], (y * w + x) * 4)
      }
    const img = { width: w, height: h, data: d }
    const out = richPaint(img, 5, 0.65)
    if (process.env.PREVIEW_DIR) {
      mkdirSync(process.env.PREVIEW_DIR, { recursive: true })
      writeFileSync(join(process.env.PREVIEW_DIR, 'mescla-antes.png'), png(w, h, d))
      writeFileSync(join(process.env.PREVIEW_DIR, 'mescla-depois.png'), png(w, h, out.data as Uint8Array))
    }
    // na borda da faixa aparecem tons intermediários (não só as duas cores)
    const row = 60
    const reds = new Set<number>()
    for (let x = 150; x < 300; x++) reds.add(Math.round(out.data[(row * w + x) * 4] / 8))
    expect(reds.size).toBeGreaterThan(8)
    // a área lisa não é mais uma cor só
    const lum = (x: number, y: number) => out.data[(y * w + x) * 4 + 2]
    const vals = [lum(380, 5), lum(380, 110), lum(20, 110), lum(390, 60)]
    expect(Math.max(...vals) - Math.min(...vals)).toBeGreaterThan(6)
    // alpha preservado e reprodutível
    expect(out.data[3]).toBe(255)
    expect(Buffer.from(richPaint(img, 5, 0.65).data).equals(Buffer.from(out.data))).toBe(true)
  })

  it('materiais: dourado de destaque e peças pequenas viram metal; empunhadura fosca', () => {
    const w = 4
    const h = 1
    const color = { width: w, height: h, data: new Uint8Array([214, 164, 64, 255, 110, 100, 200, 255, 40, 40, 40, 255, 200, 200, 200, 255]) }
    const codes = { width: w, height: h, data: new Uint8Array([ROLE_CODE.principal, 0, 0, 255, ROLE_CODE.principal, 0, 0, 255, ROLE_CODE.empunhadura, 0, 0, 255, ROLE_CODE.detalhe, 0, 0, 255]) }
    const { metal, rough } = materialMaps(color, codes, [214, 164, 64], 1)
    expect(metal.data[0]).toBeGreaterThan(180) // faixa dourada: tinta metálica
    expect(metal.data[4]).toBeLessThan(60) // tinta lilás: não metálica
    expect(metal.data[8]).toBe(0) // empunhadura
    expect(rough.data[8]).toBeGreaterThan(160)
    expect(metal.data[12]).toBeGreaterThan(200) // peça pequena
    expect(rough.data[0]).toBeLessThan(rough.data[4])
    // ilustração: só o dourado vira metal; o lilás fica tinta brilhante (não metálica)
    const ill = materialMaps(color, codes, [200, 150, 220], 1, { metallicPaint: false })
    expect(ill.metal.data[0]).toBeGreaterThan(150)
    expect(ill.metal.data[4]).toBeLessThan(40)
    expect(ill.rough.data[4]).toBeLessThan(110)
  })

  it.skipIf(!has('weapon_ak47'))('projeção e volta: a vista de lado refeita da textura bate com o desenho (lados e topo emendados)', () => {
    const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(MODELS, 'weapon_ak47.glb')))))
    const tris = paintTriangles(body)
    const W = 512
    const H = Math.round(W * sideAspect(projectionFrame(body, tris)))
    const d = new Uint8Array(W * H * 4)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) d.set(Math.abs(x - y * 2 - 150) < 14 ? [230, 180, 60, 255] : [110, 100, 200, 255], (y * W + x) * 4)
    const tex = projectDesign(body, tris, 1024, { width: W, height: H, data: d }, 4).image
    const back = sideViewFromTexture(body, tris, tex, W, H)
    if (process.env.PREVIEW_DIR) writeFileSync(join(process.env.PREVIEW_DIR, 'volta-lado.png'), png(W, H, back.data as Uint8Array))
    // onde a arma aparece de lado, a cor refeita é a do desenho (amarela na faixa, lilás fora)
    let ok = 0
    let n = 0
    for (let y = 0; y < H; y += 3)
      for (let x = 0; x < W; x += 3) {
        const o = (y * W + x) * 4
        const want = d[o]
        n++
        if (Math.abs(back.data[o] - want) < 50) ok++
      }
    expect(ok / n).toBeGreaterThan(0.85)
  })

  it('uma ilustração por peça: cobre a caixa inteira da peça, sem faixa vazia', () => {
    const img = { width: 4, height: 2, data: new Uint8Array(32).map((_, i) => (i % 4 === 3 ? 255 : i < 16 ? 200 : 40)) }
    const out = coverBox(img, 100, 50, { u0: 0.2, v0: 0.2, u1: 0.6, v1: 0.8 })
    // dentro da caixa tem as duas metades da imagem (cima clara, baixo escura)
    expect(out.data[(12 * 100 + 40) * 4]).toBe(200)
    expect(out.data[(38 * 100 + 40) * 4]).toBe(40)
    expect(out.data[3]).toBe(255)
    // sem os pedidos por peça: o corpo ganha uma CENA (nunca o "pedido de textura", que pede padrão repetido)
    const sub = partSubjects({ title: 'Castelo', texturePrompt: 'seamless pattern', elements: ['fadas', 'estrelas', 'floresta', 'cogumelos', 'rosas'] }, 'fairy tale')
    expect(sub.corpo).toContain('main scene of fairy tale')
    expect(sub.corpo).not.toContain('seamless')
    expect(sub.guarda).toContain('ornamental band')
    // com os pedidos do conceito (em inglês), eles mandam
    const pp = { body: 'a castle', magazine: 'fairies', stock: 'a forest', handguard: 'rose band' }
    expect(partSubjects({ title: 'C', texturePrompt: 'x', elements: [], partPrompts: pp })).toEqual({ corpo: 'a castle', carregador: 'fairies', coronha: 'a forest', guarda: 'rose band' })
    // metal das peças: tom da própria arte, com brilho oposto (arte clara → metal escuro) e outro matiz
    const art = { width: 10, height: 10, data: new Uint8Array(400).map((_, i) => [220, 200, 240, 255][i % 4]) }
    for (let i = 0; i < 40; i += 4) art.data.set([60, 160, 200, 255], i * 10)
    const cm = contrastMetal(art)
    expect((cm[0] + cm[1] + cm[2]) / 3).toBeLessThan(140)
    // nunca dourado: arte roxa com filigrana dourada → o contraste sai de outro tom (não amarelo)
    const roxa = { width: 20, height: 20, data: new Uint8Array(1600) }
    for (let i = 0; i < 400; i++) roxa.data.set(i % 5 === 0 ? [200, 160, 40, 255] : i % 7 === 0 ? [90, 150, 230, 255] : [120, 70, 170, 255], i * 4)
    const m2 = contrastMetal(roxa)
    expect(m2[2]).toBeGreaterThan(m2[0]) // azul, não ouro
    // arte quase sem cor (prata, cinza com um leve roxo): o metal é aço, nunca um matiz inventado (verde-limão)
    const prata = { width: 20, height: 20, data: new Uint8Array(1600) }
    for (let i = 0; i < 400; i++) prata.data.set(i % 3 ? [200, 196, 210, 255] : [70, 66, 80, 255], i * 4)
    const m3 = contrastMetal(prata)
    expect(Math.max(...m3) - Math.min(...m3)).toBeLessThan(25)
    // um resto pequeno de uma cor (3% de vermelho num pôr do sol) não vira o metal: a AWP azul e dourada saía pêssego
    const azul = { width: 200, height: 200, data: new Uint8Array(160000) }
    for (let i = 0; i < 40000; i++) azul.data.set(i % 33 === 0 ? [220, 60, 50, 255] : i % 3 === 0 ? [220, 180, 60, 255] : i % 2 ? [30, 50, 140, 255] : [110, 90, 170, 255], i * 4)
    const m4 = contrastMetal(azul)
    expect(m4[2]).toBeGreaterThan(m4[0])
    // segunda cor de metal (o cano): o tom principal da arte, em brilho médio (arte lilás → roxo)
    const tm = toneMetal(roxa)
    expect(tm[2]).toBeGreaterThan(tm[1])
    expect(tm[0]).toBeGreaterThan(tm[1])
    expect((tm[0] + tm[1] + tm[2]) / 3).toBeGreaterThan(70)
    expect((tm[0] + tm[1] + tm[2]) / 3).toBeLessThan(150)
    expect(colorWords(['#E8D5E0', '#C5D9E7', '#2a1a4a'])).toMatch(/pastel .*pastel .*dark/)
  })

  for (const weapon of ['weapon_ak47', 'weapon_m4a1', 'weapon_m4a1_silencer', 'weapon_galilar', 'weapon_awp', 'weapon_deagle'])
    it.skipIf(!has(weapon))(`papéis das peças: ${weapon}`, () => {
      const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(MODELS, `${weapon}.glb`)))))
      const tris = paintTriangles(body)
      const parts = classifyParts(body, tris)
      const roles = partRoles(body, tris, parts, weapon)
      if (process.env.PREVIEW_DIR) sideView(weapon, roles, parts.partOfTri, body, tris)
      if (weapon === 'weapon_deagle') expect(roles.some((r) => r === 'coronha' || r === 'guarda')).toBe(false)
      else if (weapon === 'weapon_awp') {
        expect(roles).not.toContain('coronha')
        // divisão das AWPs lançadas: luneta com arte própria; carregador, bipé e apoio de rosto no segundo visual
        expect(roles).toContain('luneta')
        expect(roles).toContain('secundario')
        // as metades grandes da coronha não são "carregador"
        // o carregador de verdade é pequeno (as metades grandes da coronha não entram nele)
        const b = roleBoxes(body, tris, triRoles(body, tris, parts.partOfTri, roles, weapon))
        expect(b.luneta!.v1).toBeLessThan(0.4) // no alto
        expect(b.carregador!.u1 - b.carregador!.u0).toBeLessThan(0.15)
        // metais do ferrolho divididos (ref. AWPs lançadas) e lentes da luneta fora da pintura
        const plan = metalPlan(body, tris, parts, weapon, roles)
        expect(plan.lens.size).toBeGreaterThanOrEqual(2)
        expect(plan.light.size).toBeGreaterThan(5)
        expect(plan.dark.size).toBeGreaterThan(0)
        for (const p of [...plan.lens, ...plan.light, ...plan.dark]) expect(plan.highlight.has(p)).toBe(false)
        // luneta lisa: a borda larga da campânula (a divisão perto da lente) é achada; o tubo reto não
        const rt = triRoles(body, tris, parts.partOfTri, roles, weapon)
        const lip = scopeLip(body, tris, parts.partOfTri, (t) => rt[t] === 'luneta')
        const lipParts = new Set<number>()
        let nScope = 0
        for (let t = 0; t < lip.length; t++) {
          if (rt[t] === 'luneta') nScope++
          if (lip[t]) lipParts.add(parts.partOfTri[t])
        }
        // a borda da campânula (frente) e o anel saliente da ocular (atrás)
        expect(lipParts.size).toBeGreaterThanOrEqual(2)
        const nLip = lip.reduce((a, v) => a + v, 0)
        expect(nLip).toBeGreaterThan(0)
        expect(nLip).toBeLessThan(nScope * 0.5)
      }
      else {
        expect(roles).toContain('coronha')
        expect(roles).toContain('guarda')
        if (weapon === 'weapon_ak47') {
          // o carregador ganha ilustração própria e fica embaixo do corpo
          const rt = triRoles(body, tris, parts.partOfTri, roles)
          const b = roleBoxes(body, tris, rt)
          expect(b.carregador!.v0).toBeGreaterThan(0.3)
          expect(b.carregador!.u0).toBeGreaterThan(0.33) // a empunhadura (à esquerda) não entra
          expect(b.carregador!.v1).toBeGreaterThan(0.85)
          // mecanismo em destaque: há peças de metal no mecanismo, mas nem todo metal (o cano fica escuro)
          const mech = mechanismParts(body, tris, parts)
          const metals = parts.kinds.filter((k) => k === 'metal').length
          expect(mech.size).toBeGreaterThan(0)
          expect(mech.size).toBeLessThan(metals)
          // frente: bloco de gás (painel à frente do guarda-mão) vira metal; o cano fica na segunda cor,
          // a vareta (longa, mas abaixo do cano) fica no metal de destaque com o resto
          const front = frontParts(body, tris, parts)
          expect([...front.all].some((p) => parts.kinds[p] === 'painel')).toBe(true)
          expect(front.long.size).toBeGreaterThan(0)
          const metalLongNotBarrel = [...front.all].filter((p) => parts.kinds[p] === 'metal' && !front.long.has(p) && parts.area[p] > 0.002)
          expect(metalLongNotBarrel.length).toBeGreaterThan(0) // a vareta
          // ferrolho (janela do cartucho) e alavanca do seletor: peças de um lado só, no meio da arma
          expect(boltParts(body, tris, parts).size).toBeGreaterThanOrEqual(2)
          // base da mira traseira e chapa da coronha em metal (poucas peças, pouca área)
          const extra = extraMetalParts(body, tris, parts)
          expect(extra.size).toBeGreaterThanOrEqual(3)
          let painel = 0
          parts.kinds.forEach((k, p) => k === 'painel' && (painel += parts.area[p]))
          expect([...extra].reduce((a, p) => a + parts.area[p], 0) / painel).toBeLessThan(0.08)
          // a empunhadura da AK é reconhecida (vira borracha)
          expect(roles.filter((r) => r === 'empunhadura').length).toBeGreaterThanOrEqual(2)
          if (process.env.PREVIEW_DIR) sideView('ak47-tri', rt, Int32Array.from(rt.map((_, i) => i)), body, tris)
        }
      }
      expect(roles.filter((r) => r === 'principal').length).toBeGreaterThan(0)
    })
})

describe('arma comprida: tema inteiro no meio do cenário', () => {
  it('a faixa fica no formato da peça, com o tema inteiro no centro e o cenário nas pontas', () => {
    const solid = (w: number, h: number, c: number[]) => ({ width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => c[i % 4]) })
    const out = widenWithScene(solid(100, 80, [255, 0, 0, 255]), solid(300, 60, [0, 0, 255, 255]), 0.25)
    expect(out.height).toBe(80)
    expect(out.width).toBe(320)
    const px = (x: number, y: number) => [...out.data.slice((y * out.width + x) * 4, (y * out.width + x) * 4 + 3)]
    expect(px(160, 40)).toEqual([255, 0, 0]) // centro: o tema
    expect(px(5, 40)).toEqual([0, 0, 255]) // ponta: o cenário
    const edge = px(112, 40) // borda do tema: mistura
    expect(edge[0]).toBeGreaterThan(0)
    expect(edge[2]).toBeGreaterThan(0)
  })
})

describe('segundo visual: emblema repetido', () => {
  it('fundo liso na cor escura e o emblema na cor do motivo, repetido', () => {
    const icon = { width: 40, height: 40, data: new Uint8Array(40 * 40 * 4).fill(255) }
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) icon.data.set([0, 0, 0, 255], (y * 40 + x) * 4)
    const out = emblemPattern(icon, 200, 100, 40, [20, 10, 10], [220, 200, 150])
    const px = (x: number, y: number) => [...out.data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)]
    expect(px(20, 20)).toEqual([220, 200, 150]) // centro da 1ª célula: emblema
    expect(px(1, 1)).toEqual([20, 10, 10]) // canto: fundo
    expect(px(60, 20)).toEqual([220, 200, 150]) // próxima célula
    expect(px(40, 60)).toEqual([220, 200, 150]) // 2ª fileira, deslocada meia célula
  })
})

describe('carregador: adesivos do tema espalhados', () => {
  it('fundo liso, adesivos com o contorno branco e sem o fundo branco da imagem', () => {
    const st = { width: 60, height: 60, data: new Uint8Array(60 * 60 * 4).fill(255) }
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 60; x++) {
        const d = Math.hypot(x - 30, y - 30)
        if (d < 14) st.data.set([200, 20, 30, 255], (y * 60 + x) * 4)
        else if (d < 18) st.data.set([255, 255, 255, 255], (y * 60 + x) * 4) // contorno branco
      }
    const out = scatterStickers(st, 400, 200, { u0: 0.25, v0: 0.25, u1: 0.75, v1: 0.75 }, [30, 10, 15], 7, 5)
    let red = 0
    let white = 0
    let outside = 0
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 400; x++) {
        const o = (y * 400 + x) * 4
        const c = [out.data[o], out.data[o + 1], out.data[o + 2]]
        if (c[0] === 200 && c[1] === 20) red++
        if (c[0] === 255 && c[1] === 255) white++
        if ((x < 60 || y < 20) && (c[0] !== 30 || c[1] !== 10)) outside++
      }
    expect(red).toBeGreaterThan(500) // os adesivos aparecem
    expect(white).toBeGreaterThan(100) // com o contorno branco
    expect(white).toBeLessThan(red) // o fundo branco da imagem saiu
    expect(outside).toBe(0) // longe da caixa: só o fundo liso
  })
})

describe('arte única do corpo: o tema do lado certo', () => {
  it('acha o lado da parte que mais chama atenção e espelha', () => {
    const img = { width: 100, height: 40, data: new Uint8Array(100 * 40 * 4) }
    for (let i = 0; i < 4000; i++) img.data.set([120, 120, 125, 255], i * 4)
    for (let y = 10; y < 30; y++) for (let x = 70; x < 90; x++) img.data.set([220, 20, 30, 255], (y * 100 + x) * 4) // rosa à direita
    expect(salientSide(img)).toBeGreaterThan(0.6)
    expect(salientSide(mirrorX(img))).toBeLessThan(0.4)
  })
})

describe('arte do corpo na linha do horizonte', () => {
  it('abaixo da faixa principal continua o chao (sem a arte de cabeca para baixo)', () => {
    // imagem: ceu azul em cima, uma "torre" vermelha no meio, chao verde embaixo
    const w = 64
    const h = 32
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const q = (y * w + x) * 4
        const c = y > 21 ? [20, 160 + ((x * 7) % 40), 40] : x > 28 && x < 36 && y > 4 ? [220, 20, 20] : [40, 80, 220]
        data.set([...c, 255], q)
      }
    const W = 100
    const H = 100
    const out = coverBand({ width: w, height: h, data }, W, H, { u0: 0, u1: 1, v0: 0, v1: 1 }, 0.5)
    // da metade para baixo: nada de ceu azul nem da torre vermelha (antes vinham refletidos)
    for (let y = 56; y < H; y++)
      for (let x = 0; x < W; x += 5) {
        const q = (y * W + x) * 4
        expect(out.data[q + 1]).toBeGreaterThan(out.data[q + 2])
        expect(out.data[q + 1]).toBeGreaterThan(out.data[q])
      }
    // e o chão continua nítido (a textura de lado não vira uma mancha lisa)
    let varG = 0
    for (let x = 1; x < W; x++) varG += Math.abs(out.data[(90 * W + x) * 4 + 1] - out.data[(90 * W + x - 1) * 4 + 1])
    expect(varG / W).toBeGreaterThan(3)
  })
})

describe('luneta lisa nas cores da arte', () => {
  it('pega a cor mais presente da arte (escura) e uma segunda de destaque', () => {
    const w = 40
    const h = 20
    const data = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set(i % w < 30 ? [200, 30, 60, 255] : [230, 180, 40, 255], i * 4)
    const t = artTones({ width: w, height: h, data })
    // principal: o vermelho, escurecido
    expect(t.main[0]).toBeGreaterThan(t.main[1] * 2)
    expect((t.main[0] + t.main[1] + t.main[2]) / 3).toBeLessThan(100)
    // destaque: o dourado, claro
    expect(t.accent[1]).toBeGreaterThan(t.accent[2])
    expect((t.accent[0] + t.accent[1] + t.accent[2]) / 3).toBeGreaterThan(130)
  })
})

describe('castelo no lugar certo', () => {
  it('acha as torres (linhas verticais retas) e nao a flor redonda', () => {
    const w = 200
    const h = 60
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        // ceu claro; flor redonda vermelha a esquerda; torres escuras finas a direita
        let c = [230, 210, 160]
        if (Math.hypot(x - 40, y - 30) < 20) c = [200, 30, 40]
        if (x > 160 && y > 10 && (x % 10 < 4)) c = [60, 50, 70]
        data.set([...c, 255], (y * w + x) * 4)
      }
    expect(towerSide({ width: w, height: h, data })).toBeGreaterThan(0.7)
  })
  it('reenquadra para o castelo ficar em cima do carregador', () => {
    const w = 200
    const h = 60
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) data.set([...(x > 160 && y > 10 && x % 10 < 4 ? [60, 50, 70] : [230, 210, 160]), 255], (y * w + x) * 4)
    const img = { width: w, height: h, data }
    const from = towerSide(img)
    const out = shiftToward(img, from, 0.65, 0.5)
    // chegou mais perto do alvo (até 30% de aproximação)
    expect(Math.abs(towerSide(out) - 0.65)).toBeLessThan(Math.abs(from - 0.65))
  })
})

describe('esboço da arte do corpo (posições calculadas da arma)', () => {
  it('cenário no x pedido, de pé no horizonte; tema grande no lado de trás; perto = claro na profundidade', () => {
    const W = 400
    const H = 200
    const lay = sceneLayout(W, H, {
      horizon: 0.3,
      scene: { x: 0.48, width: 0.3, top: 0.03, kind: 'towers' },
      subject: { x: 0.15, y: 0.44, r: 0.26, kind: 'flower' },
      moon: true,
      colors: { skyTop: [10, 5, 10], skyBottom: [80, 10, 20], groundTop: [40, 50, 20], groundBottom: [30, 35, 15], scene: [90, 80, 100], subject: [200, 20, 40], subjectLight: [240, 150, 150], subjectDark: [90, 5, 15], stem: [220, 170, 40], moon: [240, 225, 170] }
    })
    const at = (x: number, y: number) => Array.from(lay.color.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3))
    const dep = (x: number, y: number) => lay.depth.data[(y * W + x) * 4]
    // castelo: no meio (x≈0.48), logo acima do horizonte (y=60)
    const castle = at(Math.round(0.48 * W), 50)
    expect(Math.abs(castle[0] - 90) + Math.abs(castle[2] - 100)).toBeLessThan(30)
    // longe do castelo, na mesma altura: céu
    expect(dep(Math.round(0.9 * W), 20)).toBeLessThan(20)
    // tema (flor) do lado de trás: vermelho e o mais perto de todos
    const rose = at(Math.round(0.15 * W) + 20, Math.round(0.44 * H))
    expect(rose[0]).toBeGreaterThan(rose[1] * 2)
    expect(dep(Math.round(0.15 * W), Math.round(0.44 * H))).toBeGreaterThan(dep(Math.round(0.48 * W), 50))
  })
})

describe('USP-S: arte só no ferrolho e no silenciador', () => {
  it.skipIf(!has('weapon_usp_silencer'))('armação e punho escuros; chapa de trás do ferrolho na arte; trilhos escuros', () => {
    const w = 'weapon_usp_silencer'
    const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(MODELS, `${w}.glb`)))))
    const tris = paintTriangles(body)
    const parts = classifyParts(body, tris)
    const roles = partRoles(body, tris, parts, w)
    expect(roles).toContain('empunhadura')
    const b = roleBoxes(body, tris, triRoles(body, tris, parts.partOfTri, roles, w))
    // o que tem arte (ferrolho + silenciador) é a faixa de cima
    expect(b.principal!.v1).toBeLessThan(0.35)
    expect(b.empunhadura!.v1).toBeGreaterThan(0.8)
    const plan = metalPlan(body, tris, parts, w, roles)
    expect(plan.art.size).toBeGreaterThanOrEqual(1)
    expect(plan.frame.size).toBeGreaterThanOrEqual(2)
    for (const p of [...plan.art, ...plan.frame]) expect(plan.highlight.has(p)).toBe(false)
  })
})
