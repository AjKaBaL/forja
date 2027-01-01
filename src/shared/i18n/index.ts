// Idiomas da Forja. O texto de origem é o português que está no código; cada idioma é um arquivo
// JSON { "texto em português": "tradução" }. Os trechos que mudam viram {0}, {1}… nos dois lados.
// A tradução acontece na hora de mostrar (ver src/renderer/src/i18n), então nenhuma regra do app
// depende do idioma: nomes salvos, comparações e arquivos continuam iguais.

import en from './en.json'
import es from './es.json'
import ko from './ko.json'
import ru from './ru.json'
import zh from './zh.json'

export const LANGS = ['en', 'pt', 'es', 'zh', 'ru', 'ko'] as const
export type Lang = (typeof LANGS)[number]

/** Nome de cada idioma no próprio idioma (o que aparece na lista). */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', pt: 'Português (Brasil)', es: 'Español', zh: '简体中文', ru: 'Русский', ko: '한국어' }
/** Como pedir o idioma para a IA de texto. */
const AI_NAMES: Record<Lang, string> = { en: 'inglês', pt: 'português do Brasil', es: 'espanhol', zh: 'chinês simplificado', ru: 'russo', ko: 'coreano' }
const LOCALES: Record<Lang, string> = { en: 'en-US', pt: 'pt-BR', es: 'es-ES', zh: 'zh-CN', ru: 'ru-RU', ko: 'ko-KR' }

export const DICTS: Record<Exclude<Lang, 'pt'>, Record<string, string>> = { en, es, ru, zh, ko }

export const isLang = (v: unknown): v is Lang => LANGS.includes(v as Lang)

/** "pt-BR", "zh-Hans-CN"… → idioma da Forja; o que não existe vira inglês. */
export function langFromLocale(locale: string): Lang {
  const two = locale.slice(0, 2).toLowerCase()
  return isLang(two) ? two : 'en'
}

/** Número de idioma do Windows (gravado pelo instalador) → idioma da Forja, ou null. */
export function langFromLcid(lcid: number): Lang | null {
  const primary: Record<number, Lang> = { 0x09: 'en', 0x16: 'pt', 0x0a: 'es', 0x04: 'zh', 0x19: 'ru', 0x12: 'ko' }
  return primary[lcid & 0x3ff] ?? null
}

interface Pattern {
  re: RegExp
  order: number[]
  /** Trecho fixo mais longo: descarta o padrão sem rodar a expressão. */
  probe: string
  /** Lugares entre aspas: nomes dados pela pessoa, que não se traduzem. */
  quoted: boolean[]
  out: string
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function compile(dict: Record<string, string>): Pattern[] {
  const list: { p: Pattern; weight: number }[] = []
  for (const [key, out] of Object.entries(dict)) {
    if (!/\{\d+\}/.test(key)) continue
    const parts = key.split(/\{(\d+)\}/)
    const order: number[] = []
    const quoted: boolean[] = []
    let src = ''
    let weight = 0
    let probe = ''
    parts.forEach((part, i) => {
      if (i % 2) {
        order.push(Number(part))
        quoted.push(parts[i - 1].endsWith('"') && parts[i + 1].startsWith('"'))
        src += '([\\s\\S]*?)'
      } else {
        src += escapeRe(part)
        weight += part.length
        if (part.length > probe.length) probe = part
      }
    })
    list.push({ p: { re: new RegExp(`^${src}$`), order, probe, quoted, out }, weight })
  }
  return list.sort((a, b) => b.weight - a.weight).map((x) => x.p)
}

let lang: Lang = 'pt'
let dict: Record<string, string> = {}
let patterns: Pattern[] = []
let cache = new Map<string, string>()

export const getLang = (): Lang => lang
/** Para datas e números: toLocaleString(locale()). */
export const locale = (): string => LOCALES[lang]
export const aiLanguage = (): string => AI_NAMES[lang]

export function setLang(next: Lang): void {
  lang = next
  dict = next === 'pt' ? {} : DICTS[next]
  patterns = compile(dict)
  cache = new Map()
}

const LETTER = /\p{L}/u

function exact(s: string): string | null {
  if (Object.hasOwn(dict, s)) return dict[s]
  // "criar" quando o dicionário tem "Criar"
  const up = s.charAt(0).toUpperCase() + s.slice(1)
  if (up !== s && Object.hasOwn(dict, up)) return dict[up].charAt(0).toLowerCase() + dict[up].slice(1)
  return null
}

function list(s: string, sep: string): string | null {
  if (!s.includes(sep)) return null
  const parts = s.split(sep)
  const done = parts.map((p) => (LETTER.test(p) ? find(p.trim(), 1) : p))
  return done.some((d, i) => d !== null && d !== parts[i]) ? done.map((d, i) => d ?? parts[i]).join(sep) : null
}

function find(s: string, depth: number): string | null {
  const e = exact(s)
  if (e !== null) return e
  for (const p of patterns) {
    if (!s.includes(p.probe)) continue
    const m = p.re.exec(s)
    if (!m) continue
    const args: string[] = []
    p.order.forEach((n, i) => (args[n] = p.quoted[i] || depth > 2 ? m[i + 1] : inner(m[i + 1], depth + 1)))
    return p.out.replace(/\{(\d+)\}/g, (_x, n: string) => args[Number(n)] ?? '')
  }
  return null
}

function inner(s: string, depth: number): string {
  const body = s.trim()
  if (!body || !LETTER.test(body)) return s
  const r = find(body, depth) ?? list(body, ', ')
  return r === null ? s : s.replace(body, () => r)
}

/** Traduz um texto pronto (com os valores já dentro). O que não está no dicionário volta igual. */
export function t(text: string): string {
  if (lang === 'pt' || !text) return text
  const hit = cache.get(text)
  if (hit !== undefined) return hit
  const body = text.trim()
  let out = text
  if (body && LETTER.test(body)) {
    const r = find(body, 0) ?? list(body, ' · ')
    if (r !== null) out = text.replace(body, () => r)
  }
  if (cache.size > 4000) cache.clear()
  cache.set(text, out)
  return out
}

/** Traduz um texto de várias linhas, linha por linha (arquivos gerados para a pessoa ler). */
export const tLines = (text: string): string => text.split('\n').map((l) => t(l)).join('\n')
