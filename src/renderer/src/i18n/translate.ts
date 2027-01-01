// Traduz o que vai para a tela: textos e atributos visíveis dos elementos HTML criados pelo React.
// Elementos com translate="no" (nomes de projetos, textos da pessoa) passam sem mudança.

import { Fragment } from 'react'
import { getLang, t } from '@shared/i18n'

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'label']
type Props = Record<string, unknown>

const plain = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number'
const empty = (v: unknown) => v === null || v === undefined || typeof v === 'boolean'

/**
 * "Você tem {n} projetos" chega em pedaços (["Você tem ", 3, " projetos"]). Junta os vizinhos,
 * traduz a frase inteira e põe o resultado no primeiro lugar, sem mudar o tamanho da lista.
 */
function children(list: unknown[]): unknown[] {
  const out = [...list]
  for (let i = 0; i < out.length; ) {
    let end = i
    while (end < out.length && (plain(out[end]) || empty(out[end]))) end++
    const run = list.slice(i, end)
    const texts = run.filter(plain)
    if (texts.length > 1) {
      const whole = texts.join('')
      const done = t(whole)
      if (done !== whole) {
        let first = true
        for (let k = i; k < end; k++) {
          if (!plain(out[k])) continue
          out[k] = first ? done : null
          first = false
        }
        i = end + 1
        continue
      }
    }
    for (let k = i; k < end; k++) if (typeof out[k] === 'string') out[k] = t(out[k] as string)
    if (end < out.length && Array.isArray(out[end])) out[end] = (out[end] as unknown[]).map((c) => (typeof c === 'string' ? t(c) : c))
    i = end + 1
  }
  return out
}

export function translateProps(type: unknown, props: Props): Props {
  if (getLang() === 'pt' || !props || (typeof type !== 'string' && type !== Fragment)) return props
  if (props.translate === 'no') return props
  let next = props
  const put = (k: string, v: unknown) => {
    if (next === props) next = { ...props }
    next[k] = v
  }
  if (type !== Fragment) {
    for (const a of ATTRS) {
      const v = props[a]
      if (typeof v === 'string' && v) {
        const done = t(v)
        if (done !== v) put(a, done)
      }
    }
  }
  const c = props.children
  if (typeof c === 'string') {
    const done = t(c)
    if (done !== c) {
      // <option> sem value usa o próprio texto como valor: guarda o original
      if (type === 'option' && props.value === undefined) put('value', c)
      put('children', done)
    }
  } else if (Array.isArray(c)) put('children', children(c))
  return next
}
