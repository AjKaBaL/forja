import { describe, expect, test } from 'vitest'
import { descriptionMessages, descriptionOptions, naturalDescription } from '../src/shared/workshopText'

describe('descrição da Workshop com jeito de gente', () => {
  test('aceita texto simples e limpa aspas', () => {
    expect(naturalDescription('"Old ship tattoos on a Deagle. The anchor took me longer than the rest of the gun"')).toBe('Old ship tattoos on a Deagle. The anchor took me longer than the rest of the gun.')
  })
  test.each([
    'Unleash your style with this vibrant AK covered in tape and yellow strips.',
    'A bold fusion of black tape and yellow strips — made to stand out in any match.',
    'Black tape, yellow strips, and white accents all over the gun from front to back.',
    'Uma AK toda enrolada em fita isolante preta com tiras amarelas e brancas.',
    'Black raven in pink flowers, a temple on the stock, a sunset on the magazine.',
    'Black tape AK.'
  ])('recusa: %s', (t) => expect(naturalDescription(t)).toBeNull())
  test('lê as opções da resposta e tira as ruins e repetidas', () => {
    const ok = 'Somebody taped this AK back together one time too many. It still shoots fine.'
    expect(descriptionOptions(JSON.stringify({ options: [ok, ok, 'Epic battlefield legend awaits you in this stunning skin now.'] }))).toEqual([ok])
    expect(descriptionOptions('nada')).toEqual([])
  })
  test('coronha vira stock, nunca crown', () => {
    expect(descriptionMessages({ title: 'X', weapon: 'M4A4', facts: 'Templo na coronha' })[1].content).toContain('Templo na stock')
  })
  test('os exemplos do pedido passam no próprio filtro', () => {
    const ex = [...descriptionMessages({ title: 'X', weapon: 'AK-47', facts: 'y' })[0].content.matchAll(/^"(.+)"$/gm)].map((m) => m[1])
    expect(ex.length).toBe(3)
    for (const e of ex) expect(naturalDescription(e)).toBe(e)
  })
})
