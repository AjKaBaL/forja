// Carrega o arquivo de regras oficiais. Uma cópia na pasta de dados do usuário com
// versão maior substitui a que vem com o app — assim as regras podem ser atualizadas
// sem lançar uma nova versão do programa.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RulesFile } from '@shared/types'

export function validateRules(data: unknown): RulesFile {
  const r = data as RulesFile
  if (!r || typeof r.version !== 'number' || !Array.isArray(r.rules) || !Array.isArray(r.weapons)) {
    throw new Error('Arquivo de regras inválido: faltam version, rules ou weapons.')
  }
  const ids = new Set<string>()
  for (const rule of r.rules) {
    for (const field of ['id', 'category', 'description', 'source', 'verifiedAt', 'status'] as const) {
      if (!rule[field]) throw new Error(`Regra ${rule.id ?? '?'} sem o campo "${field}".`)
    }
    if (ids.has(rule.id)) throw new Error(`Regra duplicada: ${rule.id}`)
    ids.add(rule.id)
  }
  return r
}

export function loadRules(bundledDir: string, userDir: string): RulesFile {
  const bundled = validateRules(JSON.parse(readFileSync(join(bundledDir, 'cs2-workshop.json'), 'utf8')))
  const userFile = join(userDir, 'cs2-workshop.json')
  if (existsSync(userFile)) {
    try {
      const user = validateRules(JSON.parse(readFileSync(userFile, 'utf8')))
      if (user.version > bundled.version) return user
    } catch {
      // cópia do usuário inválida: usa a que vem com o app
    }
  }
  return bundled
}
