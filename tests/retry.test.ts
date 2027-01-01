import { describe, expect, test, vi } from 'vitest'
import { retryWhileOpening } from '../src/shared/retry'

const base = { tries: 4, wait: async () => undefined, fatal: (m: string) => m.includes('não está no editor'), alive: async () => true, closed: 'O CS2 foi fechado.' }

describe('abrir a skin enquanto o CS2 ainda está carregando', () => {
  test('tempo limite no começo: tenta de novo até abrir', async () => {
    const task = vi.fn().mockRejectedValueOnce(new Error('O tempo limite da operação acabou.')).mockRejectedValueOnce(new Error('x')).mockResolvedValue('ok')
    expect(await retryWhileOpening(task, base)).toBe('ok')
    expect(task).toHaveBeenCalledTimes(3)
  })
  test('skin não instalada: avisa na hora', async () => {
    const task = vi.fn().mockRejectedValue(new Error('A skin "x" não está no editor do CS2.'))
    await expect(retryWhileOpening(task, base)).rejects.toThrow('não está no editor')
    expect(task).toHaveBeenCalledTimes(1)
  })
  test('CS2 fechado no meio: diz isso, sem ficar tentando', async () => {
    const task = vi.fn().mockRejectedValue(new Error('tempo limite'))
    await expect(retryWhileOpening(task, { ...base, alive: async () => false })).rejects.toThrow('O CS2 foi fechado.')
    expect(task).toHaveBeenCalledTimes(1)
  })
  test('sempre falha: devolve o último erro', async () => {
    const task = vi.fn().mockRejectedValue(new Error('tempo limite'))
    await expect(retryWhileOpening(task, base)).rejects.toThrow('tempo limite')
    expect(task).toHaveBeenCalledTimes(4)
  })
})
