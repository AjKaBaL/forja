// Registro de recursos por versão do CS2 / Workshop Tools: a cada verificação do ambiente, a Forja
// guarda um resumo do que a build instalada oferece (estilos e parâmetros com limites) e compara
// com a build anterior registrada. Assim dá para ver o que mudou quando o jogo atualiza.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FinishStyleInfo, FeatureRegistry } from '@shared/types'

export interface BuildSnapshot {
  build: string
  firstSeen: string
  /** template → "container.nome" → assinatura (tipo, limites, padrão, se a semente sorteia). */
  styles: Record<string, Record<string, string>>
}

export function snapshotOf(build: string, styles: FinishStyleInfo[], now = new Date().toISOString()): BuildSnapshot {
  const out: BuildSnapshot['styles'] = {}
  for (const s of styles) {
    const params: Record<string, string> = {}
    for (const p of s.spec?.params ?? []) {
      params[`${p.container}.${p.name}`] = JSON.stringify([p.type, p.exposed, p.rolled, p.min ?? null, p.max ?? null, p.default])
    }
    out[s.templateFile] = params
  }
  return { build, firstSeen: now, styles: out }
}

/** Diferenças em linguagem simples entre duas builds. */
export function diffSnapshots(prev: BuildSnapshot, cur: BuildSnapshot): string[] {
  const changes: string[] = []
  for (const t of Object.keys(cur.styles)) if (!prev.styles[t]) changes.push(`Estilo novo: ${t}`)
  for (const t of Object.keys(prev.styles)) if (!cur.styles[t]) changes.push(`Estilo removido: ${t}`)
  for (const [t, params] of Object.entries(cur.styles)) {
    const old = prev.styles[t]
    if (!old) continue
    for (const k of Object.keys(params)) {
      if (!(k in old)) changes.push(`${t}: parâmetro novo ${k}`)
      else if (old[k] !== params[k]) changes.push(`${t}: ${k} mudou (limites, padrão ou sorteio)`)
    }
    for (const k of Object.keys(old)) if (!(k in params)) changes.push(`${t}: parâmetro removido ${k}`)
  }
  return changes
}

const fileFor = (dir: string, build: string): string => join(dir, `build-${build.replace(/[^\w.-]/g, '_')}.json`)

/** Grava o resumo da build atual (se ainda não existe) e compara com a build registrada mais recente antes dela. */
export function updateRegistry(dir: string, build: string | null, styles: FinishStyleInfo[]): FeatureRegistry | null {
  if (!build || !styles.length) return null
  mkdirSync(dir, { recursive: true })
  const file = fileFor(dir, build)
  let cur: BuildSnapshot
  if (existsSync(file)) {
    cur = JSON.parse(readFileSync(file, 'utf8')) as BuildSnapshot
    const fresh = snapshotOf(build, styles, cur.firstSeen)
    // Mesma build, mas o Workshop Tools pode ter sido atualizado à parte: guarda o mais novo.
    if (JSON.stringify(fresh.styles) !== JSON.stringify(cur.styles)) {
      cur = fresh
      writeFileSync(file, JSON.stringify(cur))
    }
  } else {
    cur = snapshotOf(build, styles)
    writeFileSync(file, JSON.stringify(cur))
  }
  const others = readdirSync(dir)
    .filter((f) => f.startsWith('build-') && f.endsWith('.json') && join(dir, f) !== file)
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8')) as BuildSnapshot
      } catch {
        return null
      }
    })
    .filter((s): s is BuildSnapshot => !!s && s.firstSeen <= cur.firstSeen)
    .sort((a, b) => b.firstSeen.localeCompare(a.firstSeen))
  const prev = others[0]
  return {
    build,
    firstSeen: cur.firstSeen,
    styleCount: Object.keys(cur.styles).length,
    paramCount: Object.values(cur.styles).reduce((n, p) => n + Object.keys(p).length, 0),
    previousBuild: prev?.build ?? null,
    changes: prev ? diffSnapshots(prev, cur) : []
  }
}
