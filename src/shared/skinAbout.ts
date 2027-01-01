// "Sobre a skin": um texto com o que tem na skin e o conceito usado — tema, ideia, elementos, o que foi
// pintado em cada peça, paleta, metais e acabamentos — para guardar junto dos arquivos de envio e
// servir de base para a descrição da Workshop e para o processo criativo.
import { locale, t, tLines } from './i18n'
import type { ConceptResult } from './ai'
import { colorWords } from './composition'

export interface SkinAboutInput {
  name: string
  weapon: string
  style: string
  theme: string
  concept: ConceptResult | null
  /** Cores principais da arte (hex), as mais usadas no desenho. */
  artColors: string[]
  /** Cores de metal que estão na arma (hex), a mais usada primeiro. */
  metalColors: string[]
  /** Acabamentos presentes: metal de destaque, cano, borracha... (frases curtas). */
  finishes: string[]
  createdAt?: string
}

const line = (label: string, value: string) => (value ? `${label}: ${value}` : '')

const PT: Record<string, string> = {
  red: 'vermelho', orange: 'laranja', gold: 'dourado', yellow: 'amarelo', 'lime green': 'verde-limão', green: 'verde', mint: 'menta',
  teal: 'verde-azulado', 'sky blue': 'azul-celeste', blue: 'azul', indigo: 'anil', purple: 'roxo', lilac: 'lilás', pink: 'rosa',
  rose: 'rosé', white: 'branco', black: 'preto', 'light gray': 'cinza claro', gray: 'cinza'
}

/** Nomes das cores em português ("lilás claro, azul, roxo escuro"). */
export function coresPt(hexes: string[]): string {
  const names = colorWords(hexes)
    .split(', ')
    .map((n) => {
      const m = /^(pastel|dark) (.+)$/.exec(n)
      const base = PT[m ? m[2] : n] ?? n
      return m ? `${base} ${m[1] === 'pastel' ? 'claro' : 'escuro'}` : base
    })
  return [...new Set(names)].join(', ')
}

export function skinAboutText(a: SkinAboutInput): string {
  const c = a.concept
  const out: string[] = []
  out.push(`SOBRE A SKIN — ${c?.title || a.name}`, '='.repeat(40), '')
  out.push(line('Projeto', a.name), line('Arma', a.weapon), line('Estilo de acabamento', a.style), line('Tema', a.theme))
  if (a.createdAt) out.push(line('Criada em', new Date(a.createdAt).toLocaleString(locale())))
  out.push('')
  if (c) {
    out.push('CONCEITO', c.description, '')
    if (c.elements.length) out.push('ELEMENTOS DO DESENHO', ...c.elements.map((e) => `- ${e}`), '')
    if (c.partPrompts) {
      out.push(
        'ILUSTRAÇÃO DE CADA PEÇA (pedido em inglês usado na geração)',
        `- Corpo e carregador (mesma imagem, sem corte): ${c.partPrompts.body}`,
        `- Coronha: ${c.partPrompts.stock}`,
        `- Guarda-mão: ${c.partPrompts.handguard}`,
        ''
      )
    }
    if (c.palettes.length) out.push('PALETA DO CONCEITO', ...c.palettes.map((p) => `- ${p.name}: ${p.colors.join(', ')} (${coresPt(p.colors)})`), '')
  } else {
    out.push('CONCEITO', '(este projeto não guardou o conceito da IA — escreva aqui a ideia da skin)', '')
  }
  if (a.artColors.length) out.push('CORES DA ARTE (as mais usadas)', `${a.artColors.join(', ')} — ${coresPt(a.artColors)}`, '')
  if (a.metalColors.length) out.push('METAIS DA ARMA', `${a.metalColors.join(', ')} — ${coresPt(a.metalColors)}`, '')
  if (a.finishes.length) out.push('MATERIAIS E ACABAMENTOS', ...a.finishes.map((f) => `- ${t(f)}`), '')
  out.push(
    'CUIDADOS SEGUIDOS (regras oficiais da Workshop)',
    '- Arma "novinha": sem desgaste, arranhão ou sombra pintados na textura (o jogo aplica os dele).',
    '- Dourado não usado nos metais (reservado a eventos especiais).',
    '- Sem marcas, personagens, textos ou logotipos de terceiros.',
    '',
    'Feito na Forja (projeto pessoal). A prévia é aproximada: confira no Workshop Item Editor.'
  )
  return tLines(out.filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\r\n'))
}

/** Texto curto para o "processo criativo" da submissão. */
export function processSummary(a: SkinAboutInput): string {
  const c = a.concept
  const parts = [
    c ? `Conceito "${c.title}" a partir do tema ${a.theme || 'escolhido'}.` : '',
    c?.partPrompts ? 'Uma ilustração pintada por IA para cada peça (corpo e carregador juntos, coronha e guarda-mão), montada na arma com a arte continuando por cima e por baixo e espelhada do outro lado.' : '',
    a.finishes.length ? `Acabamentos: ${a.finishes.join('; ')}.` : '',
    'Revisado à mão na Bancada 3D e na Inspeção da Forja.'
  ]
  return parts.filter(Boolean).map(t).join(' ')
}
