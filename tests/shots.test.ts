import { describe, expect, test } from 'vitest'
import { bestInHands, calmest, cleanCrop, coverCrop, coverPhoto, isBlank, photoRank, pickShots, previewOrder, SAME_POSE, SHARP_H, SHARP_W, sharpArea, shotDiff, sortShots, SIG_H, SIG_W, type ShotSig } from '../src/shared/shots'

/** Fundo com uma "arma" (retângulo claro) começando em x,y. */
const foto = (gx: number, gy: number, ruido = 0, gw = 40, gh = 14): ShotSig => {
  const rgb = new Uint8Array(SIG_W * SIG_H * 3)
  for (let y = 0; y < SIG_H; y++)
    for (let x = 0; x < SIG_W; x++) {
      const arma = x >= gx && x < gx + gw && y >= gy && y < gy + gh
      for (let c = 0; c < 3; c++) rgb[(y * SIG_W + x) * 3 + c] = (arma ? 220 : 40 + x) + ruido
    }
  return { rgb }
}

describe('critério das fotos do CS2', () => {
  test('mesma pose com a câmera balançando conta como repetida', () => {
    expect(pickShots([foto(10, 20), foto(10, 20, 6), foto(12, 21), foto(10, 20)])).toEqual([true, false, false, false])
  })
  test('pose bem diferente fica', () => {
    expect(pickShots([foto(0, 5, 0, 40, 18), foto(24, 25, 0, 40, 18)])).toEqual([true, true])
    expect(shotDiff(foto(5, 5), foto(5, 5))).toBe(0)
  })
  test('roteiro no mesmo mapa: ângulos diferentes ficam, arma que não girou sai', () => {
    const lado = foto(10, 20, 0, 44, 6)
    const frente = foto(20, 16, 0, 22, 12)
    expect(shotDiff(lado, frente)).toBeLessThan(0.3) // o filtro geral jogaria fora
    expect(pickShots([lado, frente, foto(10, 20, 2, 44, 6)], { same: SAME_POSE })).toEqual([true, true, false])
  })
  test('foto preta (cenário carregando) é vazia; foto escura de verdade não', () => {
    expect(isBlank({ rgb: new Uint8Array(SIG_W * SIG_H * 3) })).toBe(true)
    expect(isBlank({ rgb: new Uint8Array(SIG_W * SIG_H * 3).fill(120) })).toBe(true)
    expect(isBlank(foto(10, 20))).toBe(false)
  })
  test('em mãos: fica a foto com mais arma nítida, seja qual for a pose mais comum', () => {
    // fundo em degradê (desfocado) e um retângulo listrado (arma, nítida) de cada tamanho
    const cena = (gw: number, gh: number): number => {
      const g = new Uint8Array(SHARP_W * SHARP_H)
      for (let y = 0; y < SHARP_H; y++)
        for (let x = 0; x < SHARP_W; x++) g[y * SHARP_W + x] = x >= SHARP_W - gw && y >= 440 - gh ? ((x >> 2) % 2 ? 200 : 40) : 60 + Math.round(x / 8)
      return sharpArea(g)
    }
    const canto = cena(120, 80)
    const lado = cena(400, 200)
    expect(cena(0, 0)).toBe(0)
    expect(lado).toBeGreaterThan(canto)
    expect(bestInHands([0, canto, canto, lado, canto])).toBe(3)
    expect(bestInHands([0, lado, lado, canto, lado])).toBe(1)
    expect(bestInHands([])).toBe(-1)
  })
  test('em mãos: arma com a ponta cortada no alto perde da arma inteira', () => {
    const cena = (y0: number, gw: number): number => {
      const g = new Uint8Array(SHARP_W * SHARP_H).fill(60)
      for (let y = y0; y < y0 + 160; y++) for (let x = 200; x < 200 + gw; x++) g[y * SHARP_W + x] = (x + y) % 4 < 2 ? 200 : 60
      return sharpArea(g)
    }
    expect(cena(60, 240)).toBeLessThan(cena(120, 200))
  })
  test('personagem: fica a pose calma, não o gesto', () => {
    const seq = [foto(40, 4, 0, 20, 30), foto(36, 6, 0, 20, 30), foto(10, 20), foto(10, 20, 2), foto(10, 20, 4), foto(11, 20), foto(10, 20)]
    expect(calmest(seq)).toBeGreaterThanOrEqual(2)
    expect(calmest([])).toBe(-1)
  })
  test('ordem na página da Steam: de lado primeiro, personagem depois das mãos, folha da linha no fim', () => {
    const page = ['last_roll_set.jpg', 'foto_09_personagem_de_nuke.png', 'foto_04_em_maos_de_nuke.png', 'foto_03_tras_de_nuke.png', 'foto_01_lateral_de_nuke.png', 'foto_05_outro_lado_frente_de_nuke.png', 'foto_02_frente_de_nuke.png'].map((name, i) => ({ id: String(i), name }))
    const names = (folder: string[]) => previewOrder(page, folder).map((id) => page[Number(id)].name)
    expect(names(page.map((p) => p.name)).map((n) => n.replace(/^foto_\d+_|_de_nuke|\.\w+$/g, ''))).toEqual(['lateral', 'frente', 'tras', 'outro_lado_frente', 'em_maos', 'personagem', 'last_roll_set'])
    expect(photoRank('foto_01_lateral_cs_italy.png')).toBe(0)
  })
  test('GIF dos desgastes entra depois do personagem e antes da folha da linha', () => {
    const page = ['tinta_sumi_e_collection.jpg', 'desgaste_ak47.gif', 'foto_12_personagem_de_vertigo.png', 'foto_08_lateral_de_vertigo.png', 'notas.txt']
    const want = ['foto_08_lateral_de_vertigo.png', 'foto_12_personagem_de_vertigo.png', 'desgaste_ak47.gif', 'tinta_sumi_e_collection.jpg']
    expect(sortShots(page)).toEqual(want)
    expect(previewOrder(page.map((name) => ({ id: name, name })), want).slice(0, 4)).toEqual(want)
  })
  test('ordem na página da Steam: foto antiga que saiu da pasta não passa na frente da nova', () => {
    const page = [{ id: 'velha', name: 'foto_01_lateral_de_dust2.png' }, { id: 'nova', name: 'foto_08_lateral_de_nuke.png' }]
    expect(previewOrder(page, ['foto_08_lateral_de_nuke.png'])).toEqual(['nova', 'velha'])
  })
  test('arma comprida usa a largura toda', () => {
    expect(cleanCrop('lateral_de_nuke', 1280, 960, true)).toMatchObject({ x: 0, width: 1280 })
    expect(cleanCrop('personagem_de_nuke', 1280, 960, true).width).toBeLessThan(1280)
  })
  test('recorte 16:9 sem título (até 103) nem botões (a partir de 892)', () => {
    for (const l of ['lateral_de_mirage', 'em_maos_de_nuke', 'personagem_cs_italy']) {
      const c = cleanCrop(l, 1280, 960)
      expect(c.width / c.height).toBeCloseTo(16 / 9, 1)
      expect(c.y).toBeGreaterThan(103)
      expect(c.y + c.height).toBeLessThan(892)
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.x + c.width).toBeLessThanOrEqual(1280)
    }
  })
})

describe('miniatura da Steam', () => {
  test('usa a foto de lado, nunca a do outro lado, o GIF ou a folha', () => {
    expect(coverPhoto(['desgaste_awp.gif', 'foto_04_outro_lado_lateral_de_vertigo.png', 'foto_02_frente_de_vertigo.png', 'foto_01_lateral_de_vertigo.png', 'colecao.jpg'])).toBe('foto_01_lateral_de_vertigo.png')
    expect(coverPhoto(['foto_02_frente_de_vertigo.png', 'desgaste_awp.gif'])).toBeNull()
  })
  test('recorta em 16:9 no meio, sem sair da foto', () => {
    for (const [w, h] of [[1280, 702], [1248, 702], [1280, 960], [900, 702]]) {
      const c = coverCrop(w, h)
      expect(Math.abs(c.width / c.height - 16 / 9)).toBeLessThan(0.01)
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.y).toBeGreaterThanOrEqual(0)
      expect(c.x + c.width).toBeLessThanOrEqual(w)
      expect(c.y + c.height).toBeLessThanOrEqual(h)
    }
    expect(coverCrop(1280, 702).width).toBe(1248)
  })
})
