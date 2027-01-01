// Leitor do formato de texto KeyValues da Valve (.vdf / .acf), usado pela Steam
// em libraryfolders.vdf e appmanifest_*.acf.

export type VdfValue = string | VdfObject
export interface VdfObject {
  [key: string]: VdfValue
}

function tokenize(text: string): string[] {
  const tokens: string[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++
      continue
    }
    if (c === '{' || c === '}') {
      tokens.push(c)
      i++
      continue
    }
    if (c === '"') {
      let s = ''
      i++
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          const n = text[i + 1]
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n
          i += 2
          continue
        }
        s += text[i]
        i++
      }
      i++ // fecha aspas
      tokens.push(s)
      continue
    }
    let s = ''
    while (i < text.length && !/[\s{}"]/.test(text[i])) {
      s += text[i]
      i++
    }
    tokens.push(s)
  }
  return tokens
}

function mergeInto(target: VdfObject, src: VdfObject): void {
  for (const [k, v] of Object.entries(src)) {
    const cur = target[k]
    if (cur !== undefined && typeof cur !== 'string' && typeof v !== 'string') mergeInto(cur, v)
    else target[k] = v
  }
}

export function parseVdf(text: string): VdfObject {
  const tokens = tokenize(text.replace(/^﻿/, ''))
  let pos = 0

  function parseObject(): VdfObject {
    const obj: VdfObject = {}
    while (pos < tokens.length) {
      const key = tokens[pos++]
      if (key === '}') return obj
      const next = tokens[pos++]
      if (next === undefined) throw new Error(`VDF incompleto após a chave "${key}"`)
      const value = next === '{' ? parseObject() : next
      const prev = obj[key]
      // Chaves repetidas (o items_game.txt repete "items", "prefabs"...): blocos são juntados; texto, o último vale.
      if (prev !== undefined && typeof prev !== 'string' && typeof value !== 'string') mergeInto(prev, value)
      else obj[key] = value
    }
    return obj
  }

  return parseObject()
}

/** Lê um caminho de chaves sem diferenciar maiúsculas/minúsculas (a Steam varia). */
export function vdfGet(obj: VdfValue | undefined, ...path: string[]): VdfValue | undefined {
  let cur: VdfValue | undefined = obj
  for (const p of path) {
    if (!cur || typeof cur === 'string') return undefined
    const k = Object.keys(cur).find((key) => key.toLowerCase() === p.toLowerCase())
    cur = k === undefined ? undefined : cur[k]
  }
  return cur
}
