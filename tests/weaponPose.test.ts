import { describe, expect, test } from 'vitest'
import { characterCrop, POSE_H, POSE_W, weaponPoses, type PoseFrame } from '../src/shared/weaponPose'

type Paint = (x: number, y: number) => [number, number, number] | null
const at = (x: number, y: number, r: number[]) => x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3]

/** Cenário liso (desfocado) com o que `paint` desenhar por cima. */
const frame = (paint: Paint): PoseFrame => {
  const rgb = new Uint8Array(POSE_W * POSE_H * 3)
  for (let y = 0; y < POSE_H; y++)
    for (let x = 0; x < POSE_W; x++) rgb.set(paint(x, y) ?? [120, 130, 140], (y * POSE_W + x) * 3)
  return { rgb }
}
/** Arma: preta com faixas amarelas. */
const gun = (x: number, y: number): [number, number, number] => ((x + y) % 10 < 3 ? [230, 180, 20] : (x + y) % 2 ? [45, 45, 45] : [15, 15, 15])
/** Personagem: camuflado verde e marrom. */
const body = (x: number, y: number): [number, number, number] => ((x * 3 + y * 5) % 7 < 3 ? [90, 100, 60] : [60, 50, 35])

const weapon = [frame((x, y) => (at(x, y, [80, 90, 160, 40]) ? gun(x, y) : null)), frame((x, y) => (at(x, y, [120, 130, 100, 40]) ? gun(x, y) : null)), frame((x, y) => (at(x, y, [60, 40, 100, 40]) ? gun(x, y) : null))]
/** Personagem com um pedaço da arma aparecendo. */
const person = (r: number[]) => frame((x, y) => (at(x, y, r) ? gun(x, y) : at(x, y, [125, 50, 60, 145]) ? body(x, y) : null))

describe('pose do personagem', () => {
  test('fica a foto em que a arma aparece mais', () => {
    const seq = [person([0, 0, 0, 0]), person([130, 100, 12, 8]), person([110, 80, 50, 24]), person([0, 0, 0, 0]), person([130, 100, 20, 8])]
    const r = weaponPoses(weapon, seq)!
    const order = r.map((_, i) => i).sort((a, b) => r[b].score - r[a].score)
    expect(order.slice(0, 3)).toEqual([2, 4, 1])
    expect(r[2].score).toBeGreaterThan(5 * r[0].score)
  })
  test('sabe se a arma está no peito ou ao lado da perna', () => {
    const r = weaponPoses(weapon, [person([110, 55, 40, 24]), person([110, 160, 40, 24]), person([0, 0, 0, 0])])!
    expect(r[0].height).toBeLessThan(r[1].height)
  })
  test('sem fotos da arma para aprender, avisa em vez de chutar', () => {
    expect(weaponPoses(weapon.slice(0, 1), [person([0, 0, 0, 0])])).toBeNull()
    expect(weaponPoses(weapon, [])).toBeNull()
    expect(weaponPoses([weapon[0], weapon[0]], [person([0, 0, 0, 0])])).toBeNull()
  })
  test('recorte 16:9, sem o título (até 103) nem a descrição (a partir de 812)', () => {
    for (const o of [{}, { pistol: true }, { low: true }]) {
      const c = characterCrop(1280, 960, o)
      expect(c.width / c.height).toBeCloseTo(16 / 9, 1)
      expect(c.y).toBeGreaterThan(103)
      expect(c.y + c.height).toBeLessThan(806)
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.x + c.width).toBeLessThanOrEqual(1280)
    }
  })
})
