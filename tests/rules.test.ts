import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadRules, validateRules } from '../src/main/rules'

const RULES_DIR = resolve(__dirname, '../rules')

describe('rules/cs2-workshop.json', () => {
  const rules = loadRules(RULES_DIR, join(tmpdir(), 'forja-inexistente'))

  it('é válido e cada regra tem fonte e data', () => {
    expect(rules.rules.length).toBeGreaterThan(20)
    for (const r of rules.rules) {
      expect(r.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      if (r.sourceUrl) expect(r.sourceUrl).toMatch(/^https:\/\//)
    }
  })

  it('tem a AK-47 e ids de arma únicos', () => {
    const ids = rules.weapons.map((w) => w.id)
    expect(ids).toContain('weapon_ak47')
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('as faixas de desgaste cobrem 0 a 1 sem buracos', () => {
    const bands = Object.values(rules.rules.find((r) => r.id === 'wear.bands')!.value as Record<string, [number, number]>)
    expect(bands[0][0]).toBe(0)
    expect(bands.at(-1)![1]).toBe(1)
    for (let i = 1; i < bands.length; i++) expect(bands[i][0]).toBe(bands[i - 1][1])
  })

  it('uma cópia do usuário com versão maior substitui a do app; inválida é ignorada', () => {
    const userDir = mkdtempSync(join(tmpdir(), 'forja-rules-'))
    try {
      mkdirSync(userDir, { recursive: true })
      writeFileSync(join(userDir, 'cs2-workshop.json'), JSON.stringify({ ...rules, version: rules.version + 1 }))
      expect(loadRules(RULES_DIR, userDir).version).toBe(rules.version + 1)
      writeFileSync(join(userDir, 'cs2-workshop.json'), '{ quebrado')
      expect(loadRules(RULES_DIR, userDir).version).toBe(rules.version)
    } finally {
      rmSync(userDir, { recursive: true, force: true })
    }
  })

  it('rejeita regra sem fonte ou duplicada', () => {
    const base = { version: 1, updatedAt: 'x', weapons: [] }
    const rule = { id: 'a', category: 'c', description: 'd', source: 's', verifiedAt: '2026-01-01', status: 'confirmada' }
    expect(() => validateRules({ ...base, rules: [{ ...rule, source: '' }] })).toThrow(/source/)
    expect(() => validateRules({ ...base, rules: [rule, rule] })).toThrow(/duplicada/)
  })
})
