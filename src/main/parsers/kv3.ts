// Leitor do formato KV3 em texto (Source 2), usado nos .vcompmat do CS2 Workshop Tools
// e nos materiais descompilados. Suporta objetos, listas, textos, números, booleanos,
// null, prefixos de tipo (resource_name:"...") e blocos binários #[ ... ] (ignorados).

export type Kv3Value = string | number | boolean | null | Kv3Value[] | { [key: string]: Kv3Value }
export type Kv3Object = { [key: string]: Kv3Value }

export function parseKv3(text: string): Kv3Value {
  let i = 0
  const n = text.length

  const fail = (msg: string): never => {
    throw new Error(`KV3 inválido (${msg}) perto da posição ${i}`)
  }

  const skip = (): void => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i)
        i = end < 0 ? n : end + 3
      } else if (text.startsWith('//', i)) {
        while (i < n && text[i] !== '\n') i++
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i)
        i = end < 0 ? n : end + 2
      } else return
    }
  }

  const readString = (): string => {
    // texto de várias linhas """ ... """
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3)
      if (end < 0) fail('texto sem fim')
      const s = text.slice(i + 3, end).replace(/^\r?\n/, '').replace(/\r?\n$/, '')
      i = end + 3
      return s
    }
    i++ // "
    let out = ''
    while (i < n && text[i] !== '"') {
      if (text[i] === '\\' && i + 1 < n) {
        const c = text[i + 1]
        out += c === 'n' ? '\n' : c === 't' ? '\t' : c
        i += 2
      } else out += text[i++]
    }
    if (i >= n) fail('texto sem fim')
    i++
    return out
  }

  const readKey = (): string => {
    if (text[i] === '"') return readString()
    const start = i
    while (i < n && /[A-Za-z0-9_.:\-]/.test(text[i])) i++
    if (start === i) fail('chave esperada')
    return text.slice(start, i)
  }

  const readValue = (): Kv3Value => {
    skip()
    const c = text[i]
    if (c === '{') {
      i++
      const obj: Kv3Object = {}
      for (;;) {
        skip()
        if (text[i] === '}') {
          i++
          return obj
        }
        if (i >= n) fail('objeto sem fim')
        const key = readKey()
        skip()
        if (text[i] !== '=') fail('"=" esperado')
        i++
        obj[key] = readValue()
        skip()
        if (text[i] === ',') i++
      }
    }
    if (c === '[') {
      i++
      const arr: Kv3Value[] = []
      for (;;) {
        skip()
        if (text[i] === ']') {
          i++
          return arr
        }
        if (i >= n) fail('lista sem fim')
        arr.push(readValue())
        skip()
        if (text[i] === ',') i++
      }
    }
    if (c === '#' && text[i + 1] === '[') {
      const end = text.indexOf(']', i)
      if (end < 0) fail('bloco binário sem fim')
      i = end + 1
      return null
    }
    if (c === '"') return readString()
    // palavra: número, true/false/null ou prefixo de tipo
    const start = i
    while (i < n && /[A-Za-z0-9_+\-.]/.test(text[i])) i++
    const word = text.slice(start, i)
    if (!word) fail('valor esperado')
    if (text[i] === ':') {
      // prefixo de tipo, ex.: resource_name:"..."
      i++
      return readValue()
    }
    if (word === 'true') return true
    if (word === 'false') return false
    if (word === 'null') return null
    const num = Number(word)
    if (!Number.isFinite(num)) fail(`valor desconhecido "${word}"`)
    return num
  }

  const v = readValue()
  return v
}

export function isKv3Object(v: Kv3Value | undefined): v is Kv3Object {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
