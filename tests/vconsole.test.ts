import { describe, expect, it } from 'vitest'
import { agentMenu, chooseMap, encodeCommand, INSPECT_MAPS, inspectButton, isBothSidesPistol, isLongWeapon, isPistol, lastInspected, LEVEL_TILT, mapSetting, parsePackets, poseDrags, printText, RESET_DRAGS, restPoint, shotPlan, sideTurn, writtenShot } from '../src/shared/vconsole'

function packet(type: string, text: string): Uint8Array {
  const body = new TextEncoder().encode(text)
  const out = new Uint8Array(12 + body.length)
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i)
  new DataView(out.buffer).setUint16(4, 0xd4)
  new DataView(out.buffer).setUint32(6, out.length)
  out.set(body, 12)
  return out
}

describe('console remoto do CS2', () => {
  it('monta o comando como o jogo espera', () => {
    const p = encodeCommand('png_screenshot forja_01')
    expect(String.fromCharCode(...p.subarray(0, 4))).toBe('CMND')
    const v = new DataView(p.buffer)
    expect(v.getUint16(4)).toBe(0xd4)
    expect(v.getUint32(6)).toBe(p.length)
    expect(p[p.length - 1]).toBe(0)
    expect(new TextDecoder().decode(p.subarray(12, p.length - 1))).toBe('png_screenshot forja_01')
  })

  it('separa pacotes e guarda o pedaço incompleto', () => {
    const a = packet('PRNT', 'oi')
    const b = packet('CVRB', 'x'.repeat(70000)) // maior que 64 KB: o tamanho é de 32 bits
    const all = new Uint8Array(a.length + b.length)
    all.set(a)
    all.set(b, a.length)
    const half = parsePackets(all.subarray(0, a.length + 100))
    expect(half.packets.map((p) => p.type)).toEqual(['PRNT'])
    expect(half.rest.length).toBe(100)
    const full = parsePackets(all)
    expect(full.packets.map((p) => p.type)).toEqual(['PRNT', 'CVRB'])
    expect(full.packets[1].body.length).toBe(70000)
    expect(full.rest.length).toBe(0)
  })

  it('lê o texto, o item do Inspect e a foto salva', () => {
    expect(printText(new Uint8Array([0, 1, 2, ...new TextEncoder().encode('Inspect: m4a4_sakura_raven')]))).toBe('Inspect: m4a4_sakura_raven')
    expect(lastInspected(['x', 'Inspect: ak_47_lilac_hollow', 'y', ' "j tUpdInspect: m4a4_sakura_raven', 'z'])).toBe('m4a4_sakura_raven')
    expect(lastInspected(['nada'])).toBeNull()
    expect(writtenShot('  F  posScreenshot written to: screenshots\\forja_01_lateral_0000.png')).toBe('forja_01_lateral_0000.png')
    expect(writtenShot('Screenshot async write queued for : x')).toBeNull()
  })

  it('acha os botões das vistas no painel (conferido no jogo em 1024×768)', () => {
    // na foto 1280×960 os ícones ficam em x 236, 289, 341 e y 926
    expect(inspectButton('maos', 1280, 960)).toEqual({ x: 289, y: 926 })
    expect(inspectButton('maos', 1024, 768)).toEqual({ x: 231, y: 741 })
    // tela larga: a barra fica centralizada
    const wide = inspectButton('arma', 1920, 1080)
    expect(wide.x).toBe(Math.round(960 + (236 - 640) * 1.125))
    const r = restPoint(1024, 768)
    expect(r.y).toBeLessThan(60)
  })

  it('roteiro: todas as fotos da skin no mesmo cenário, trocado antes de pegar a arma nas mãos', () => {
    const plan = shotPlan('de_nuke')
    const maps = plan.filter((s) => s.kind === 'map')
    expect(maps).toHaveLength(1)
    expect(plan.indexOf(maps[0])).toBeLessThan(plan.findIndex((s) => s.kind === 'view' && s.view === 'maos'))
    expect(plan.filter((s) => s.kind === 'shot').map((s) => (s.kind === 'shot' ? s.label : ''))).toEqual(['lateral_de_nuke', 'frente_de_nuke', 'tras_de_nuke'])
    expect(plan.filter((s) => s.kind === 'burst').map((s) => (s.kind === 'burst' ? s.label : ''))).toEqual(['em_maos_de_nuke', 'personagem_de_nuke'])
  })

  it('rifles de precisão usam ângulos em que a arma cabe inteira', () => {
    expect(isLongWeapon('AWP Tape Job')).toBe(true)
    expect(isLongWeapon('AK-47 Tape Job')).toBe(false)
    expect(shotPlan('de_nuke', true)).not.toEqual(shotPlan('de_nuke'))
    expect(shotPlan('de_nuke', true)).toHaveLength(shotPlan('de_nuke').length)
  })
  it('a foto de lado sai com a arma reta, câmera olhando direto para ela', () => {
    for (const long of [false, true])
      for (const pistol of [false, true]) {
        const plan = shotPlan('de_nuke', long, pistol)
        for (const side of ['lateral_de_nuke']) {
          const pose = plan[plan.findIndex((s) => 'label' in s && s.label === side) - 1]
          expect(pose).toMatchObject({ kind: 'pose', tilt: LEVEL_TILT })
          // de lado = múltiplo de meia volta (650 px); arma comprida pode ter um tico a mais para caber
          const turn = pose.kind === 'pose' ? Math.abs(pose.turn) % 650 : 99
          expect(turn).toBeLessThanOrEqual(20)
        }
      }
  })

  it('pistola ganha um ângulo e também tem a foto do personagem', () => {
    expect(isPistol('Glock-18 Tape Job')).toBe(true)
    expect(isPistol('AWP Tape Job')).toBe(false)
    const labels = shotPlan('de_nuke', false, true).flatMap((s) => ('label' in s ? [s.label] : []))
    expect(labels).toEqual(['lateral_de_nuke', 'frente_de_nuke', 'tras_de_nuke', 'outro_lado_frente_de_nuke', 'em_maos_de_nuke', 'personagem_de_nuke'])
  })
  it('pistola dos dois lados: fotografa também o terrorista, que levanta a arma de lado', () => {
    expect(['Desert Eagle X', 'P250 X', 'CZ75-Auto X', 'Dual Berettas X', 'R8 Revolver X'].every(isBothSidesPistol)).toBe(true)
    expect(['Glock-18 X', 'USP-S X', 'AK-47 X'].some(isBothSidesPistol)).toBe(false)
    const plan = shotPlan('de_nuke', false, true, { bothSides: true })
    const agent = plan.findIndex((s) => s.kind === 'agent')
    expect(plan[agent - 1]).toMatchObject({ kind: 'burst', label: 'personagem_de_nuke' })
    expect(plan[agent + 1]).toMatchObject({ kind: 'burst', label: 'personagem_de_nuke' })
    expect(shotPlan('de_nuke', false, true).some((s) => s.kind === 'agent')).toBe(false)
    // medido no jogo em 1280×960
    expect(agentMenu(1280, 960)).toEqual({ open: { x: 560, y: 926 }, last: { x: 450, y: 888 } })
    expect(agentMenu(1024, 768).open).toEqual({ x: 448, y: 741 })
  })
  it('a AWP de lado sai sem giro (com ele a coronha era cortada); a Scout mantém o tico a mais', () => {
    expect(sideTurn('AWP Last Roll')).toBe(0)
    expect(sideTurn('AK-47 Last Roll')).toBe(0)
    expect(sideTurn('SSG 08 Last Roll')).toBe(-20)
    expect(shotPlan('de_nuke', true, false, { side: sideTurn('AWP Last Roll') }).find((s) => s.kind === 'pose')).toMatchObject({ turn: 0, tilt: LEVEL_TILT })
  })

  it('cada skin nova pega um mapa ainda não usado', () => {
    const used = INSPECT_MAPS.slice(0, -1).map((m) => `foto_01_lateral_${m}.png`)
    expect(chooseMap(used)).toBe(INSPECT_MAPS.at(-1))
    expect(INSPECT_MAPS).toContain(chooseMap([], () => 0.99))
  })

  it('o mapa das últimas skins não se repete, mesmo sendo o menos usado', () => {
    // a Ancient tem menos fotos que as outras, mas foi a da skin anterior
    const old = INSPECT_MAPS.filter((m) => m !== 'de_anubis').flatMap((m) => [1, 2, 3].map((i) => `foto_0${i}_lateral_${m}.png`))
    const photos = [...old, 'foto_01_lateral_de_anubis.png']
    for (const x of [0, 0.3, 0.6, 0.99]) expect(chooseMap(photos, () => x)).not.toBe('de_anubis')
    // com todos os mapas usados igual, continua escolhendo um deles
    expect(INSPECT_MAPS).toContain(chooseMap(old, () => 0.5))
  })

  it('giro: volta ao fim de curso antes de cada posição e nunca sai da janela', () => {
    for (const [turn, tilt] of [[0, LEVEL_TILT], [-650, LEVEL_TILT], [-1150, -190]]) {
      const ds = poseDrags(turn, tilt)
      // depois dos dois arrastes até o fim de curso, a soma dos pedaços é o giro pedido
      const go = ds.slice(RESET_DRAGS)
      expect(go.reduce((a, d) => a + d.dx, 0)).toBe(turn)
      expect(go.reduce((a, d) => a + d.dy, 0)).toBe(tilt)
      for (const d of go) expect(Math.abs(d.x - 640)).toBeLessThanOrEqual(150)
      for (const d of ds) for (const [x, y] of [[d.x, d.y], [d.x + d.dx, d.y + d.dy]]) {
        expect(x).toBeGreaterThan(0)
        expect(x).toBeLessThan(1280)
        expect(y).toBeGreaterThan(0)
        expect(y).toBeLessThan(880)
      }
    }
  })

  it('lê a opção do cenário na saída do console', () => {
    expect(mapSetting(['@ name value', '@ ui_inspect_bkgnd_map_C2AEBB5E de_dust2 warehouse client archive Inspect background map'])).toEqual({ name: 'ui_inspect_bkgnd_map_C2AEBB5E', value: 'de_dust2' })
    expect(mapSetting(['find ui_inspect_bkgnd_map'])).toBeNull()
  })
})
