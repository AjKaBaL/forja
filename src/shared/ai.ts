// Conceito IA e Assistente: textos enviados aos provedores e leitura segura das respostas.
// A IA nunca altera arquivos sozinha: o assistente devolve propostas (alfinetes, seleções) que o
// usuário aplica com um clique.

import { aiLanguage } from './i18n'

export const THEMES = [
  'Futurista',
  'Cyberpunk',
  'Tecnológica',
  'Militar',
  'Oriental',
  'Mitológica',
  'Medieval',
  'Minimalista',
  'Abstrata',
  'Industrial',
  'Biomecânica',
  'Espacial',
  'Natureza',
  'Ficção científica',
  'Artística'
] as const

export interface ConceptInput {
  weapon: string
  themes: string[]
  customTheme: string
  palette: string[]
  finishStyle: string
  /** 1 (sutil) a 5 (intensa). */
  intensity: number
  /** 1 (limpo) a 5 (muito detalhado). */
  detail: number
  artStyle: string
  kind: 'padrao' | 'ilustracao'
  /** 1 a 5. */
  complexity: number
  /** O estilo precisa de padrão repetível sem emenda. */
  seamless: boolean
}

export interface ConceptResult {
  title: string
  description: string
  palettes: { name: string; colors: string[] }[]
  elements: string[]
  /** Pedido para gerar a textura-base (em inglês, que os modelos de imagem entendem melhor). */
  texturePrompt: string
  variations: string[]
  /** O que pintar em cada peça (em inglês): cena principal, carregador, coronha e guarda-mão. */
  partPrompts?: { body: string; magazine: string; stock: string; handguard: string }
  /** O tema principal em inglês, descrito de forma concreta (forma, pose, cores): vai grande no corpo. */
  mainSubject?: string
  /** O tema em poucas palavras em inglês (o gerador de imagem não entende bem português). */
  themeEn?: string
}

/** A ideia em partes: o que mais ajuda a IA a desenhar bem (o principal, o cenário e as cores). */
export interface IdeaBrief {
  main: string
  scene: string
  colors: string
}

/** Junta as partes da ideia num texto só (o que vai para a IA e fica salvo como tema do projeto). */
export function composeIdea(b: IdeaBrief, free: string): string {
  return [
    b.main.trim() && `Principal: ${b.main.trim()}.`,
    b.scene.trim() && `Cenário: ${b.scene.trim()}.`,
    b.colors.trim() && `Cores: ${b.colors.trim()}.`,
    free.trim() && (b.main.trim() || b.scene.trim() || b.colors.trim() ? `Ideia: ${free.trim()}` : free.trim())
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Pede à IA de texto para ORGANIZAR uma ideia solta ("uma maldição envolvendo um castelo...") nas três
 * partes que desenham bem: o principal (concreto, com aparência), o cenário e 2–3 cores fortes.
 * Troca nomes de personagens e marcas de terceiros por uma descrição original.
 */
export function ideaMessages(free: string): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content: `Você ajuda a descrever skins de armas do CS2 para um gerador de imagem. ${RULES_FOR_AI} Transforme a ideia do usuário (que pode ser uma história ou um clima) em uma descrição VISUAL. Se ela citar personagem, filme, marca ou obra de terceiros, NÃO use o nome: descreva um personagem original parecido só pela aparência. Responda SOMENTE com JSON: {"main": string (${aiLanguage()}: o personagem ou objeto principal, concreto, com aparência, pose e cores — ex.: "uma feiticeira de chifres negros curvos e manto preto, com chamas verdes nas mãos"), "scene": string (${aiLanguage()}: o cenário ou fundo, curto), "colors": string (${aiLanguage()}: 2 a 3 cores fortes com contraste, SEMPRE com uma cor viva e brilhante de destaque — não só preto, cinza ou prata —, ex.: "preto, roxo profundo e verde neon")}. Nada de "silhueta", "apagado", "névoa" ou "sutil" no principal: ele precisa ser grande e bem visível.`
    },
    { role: 'user', content: free.slice(0, 1500) }
  ]
}

export function parseIdea(text: string): IdeaBrief {
  const j = extractJson(text) as Record<string, unknown>
  const b = { main: str(j.main, 400), scene: str(j.scene, 300), colors: str(j.colors, 120) }
  if (!b.main) throw new Error('A IA não conseguiu organizar a ideia. Tente escrever o que deve aparecer na arma.')
  return b
}

/**
 * Palavras que deixam a arte APAGADA (neblina, silhueta, contorno fraco): a IA de texto adora usar para
 * "clima sombrio", e o gerador desenha tudo desbotado. Saem dos pedidos de cada peça.
 */
const WEAK_WORDS = /\b(faint(ly)?|subtle|misty|hazy|foggy|fog|mist|pale|washed[-\s]?out|translucent|dim(ly)?|barely visible|ghostly outlines?|silhouettes?)\b/gi

export function boldText(s: string): string {
  return s.replace(WEAK_WORDS, '').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').trim()
}

/** O que o gerador deve evitar em TODA ilustração (arte desbotada, sem contraste). */
export const WEAK_AVOID = 'faint, washed out, pale, foggy, misty, hazy, low contrast, desaturated, monochrome, grayscale, dull colors, blurry'

/**
 * Checagem básica de conteúdo proibido (marcas, personagens, pessoas reais, assinatura, URL, QR code).
 * Não é completa: a Inspeção sempre pede a verificação manual também.
 */
const FORBIDDEN = [
  /\b(nike|adidas|puma|supreme|gucci|louis\s*vuitton|chanel|rolex|ferrari|lamborghini|porsche|bmw|mercedes|red\s*bull|monster\s*energy|coca[-\s]?cola|pepsi|apple|google|microsoft|samsung|sony|nintendo|playstation|xbox|valve|steam|counter[-\s]?strike)\b/i,
  /\b(maleficent|mal[eé]vola|pixar|mickey|disney|pokemon|pikachu|naruto|goku|dragon\s*ball|one\s*piece|marvel|spider[-\s]?man|batman|superman|star\s*wars|darth|hello\s*kitty|sonic|mario|zelda|minecraft|fortnite|valorant|league\s*of\s*legends)\b/i,
  /(https?:\/\/|www\.|\.com\b|@[a-z0-9_]{2,}|qr\s*code|watermark|marca\s*d['’]?água|assinatura)/i,
  /\b(nazi|swastika|suástica|isis|kkk)\b/i
]

export function forbiddenContent(text: string): string | null {
  for (const re of FORBIDDEN) {
    const m = re.exec(text)
    if (m) return m[0]
  }
  return null
}

const RULES_FOR_AI = `Regras obrigatórias (Steam Workshop do CS2): nada de marcas, logos ou nomes de empresas reais; nada de personagens, obras ou símbolos de terceiros; nada de pessoas reais; nada de assinatura, marca d'água, URL, @ ou QR code; nada de conteúdo sexual, discriminatório, extremista ou político; nada de texto. Não pinte luz, sombra, sujeira nem arranhões na textura (o jogo faz isso). Tudo deve ser original.`

export function conceptMessages(input: ConceptInput): { role: 'system' | 'user'; content: string }[] {
  const themes = [...input.themes, input.customTheme.trim()].filter(Boolean).join(' + ') || 'livre'
  return [
    {
      role: 'system',
      content: `Você é diretor de arte de acabamentos de armas para a Steam Workshop do Counter-Strike 2. ${RULES_FOR_AI} Responda SOMENTE com JSON válido no formato: {"title": string, "description": string (${aiLanguage()}, 3-5 frases), "palettes": [{"name": string, "colors": ["#RRGGBB", ...4-6 cores]}] (3 paletas), "elements": [string] (5-8 elementos geométricos, símbolos originais ou ornamentos utilizáveis na textura), "texturePrompt": string (em inglês, para um gerador de imagem criar a textura-base plana vista de frente, sem arma, sem objeto 3D, sem perspectiva), "variations": [string] (3 propostas alternativas curtas), "partPrompts": {"body": string, "magazine": string, "stock": string, "handguard": string} (em inglês, para o gerador de imagem: o que ilustrar em cada peça da arma, todas no mesmo estilo — "body": o TEMA PRINCIPAL grande, nítido e bem visível no centro (um personagem ou objeto concreto, com aparência e cores), com o cenário atrás; "magazine": figuras ou símbolos do tema em composição vertical; "stock": outra cena ou paisagem do tema; "handguard": uma faixa ornamental com motivos do tema. Descreva só o desenho, sem arma), "mainSubject": string (em inglês, até 20 palavras: SÓ o personagem ou objeto principal, sem o cenário, descrito de forma concreta — forma, pose, cores — ex.: "a horned sorceress in a black cloak casting green fire"), "themeEn": string (em inglês: o tema em até 6 palavras)}. Se o pedido trouxer "Principal:", ele é o mainSubject e o centro do "body"; "Cores:" manda na primeira paleta. A arte precisa de CONTRASTE: a primeira paleta tem um escuro profundo, uma cor forte saturada e um destaque claro brilhante. Nunca faça o tema principal como silhueta, sombra, névoa ou contorno apagado — mesmo em temas sombrios ele é sólido, colorido e bem visível. Se o tema citar personagem ou obra de terceiros, crie um original parecido só pela aparência, sem o nome.`
    },
    {
      role: 'user',
      content: [
        `Arma: ${input.weapon}`,
        `Tema(s): ${themes}`,
        `Estilo de acabamento pretendido: ${input.finishStyle}`,
        input.palette.length ? `Paleta desejada: ${input.palette.join(', ')}` : 'Paleta: sugira',
        `Intensidade visual: ${input.intensity}/5 · Nível de detalhe: ${input.detail}/5 · Complexidade: ${input.complexity}/5`,
        `Estilo artístico: ${input.artStyle || 'livre'}`,
        `Tipo: ${input.kind === 'padrao' ? 'padrão (pattern)' : 'ilustração'}`,
        input.seamless ? 'A textura precisa ser repetível sem emenda (seamless).' : 'A textura segue o UV da arma (não precisa repetir).'
      ].join('\n')
    }
  ]
}

const HEX = /^#[0-9a-f]{6}$/i
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Extrai o primeiro objeto JSON de um texto (modelos às vezes cercam o JSON com ```). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '')
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('A IA não respondeu no formato esperado (JSON).')
  return JSON.parse(t.slice(start, end + 1))
}

export function parseConcept(text: string): ConceptResult {
  const j = extractJson(text) as Record<string, unknown>
  const palettes = (Array.isArray(j.palettes) ? j.palettes : [])
    .map((p) => {
      const o = p as Record<string, unknown>
      return { name: str(o.name, 60) || 'Paleta', colors: (Array.isArray(o.colors) ? o.colors : []).map((c) => str(c, 7)).filter((c) => HEX.test(c)).slice(0, 8) }
    })
    .filter((p) => p.colors.length > 0)
    .slice(0, 6)
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v.map((x) => str(x, 200)).filter(Boolean).slice(0, n) : [])
  const r: ConceptResult = {
    title: str(j.title, 80) || 'Conceito',
    description: str(j.description, 2000),
    palettes,
    elements: list(j.elements, 12),
    texturePrompt: str(j.texturePrompt, 1500),
    variations: list(j.variations, 6)
  }
  const pp = (j.partPrompts ?? {}) as Record<string, unknown>
  const parts = { body: str(pp.body, 600), magazine: str(pp.magazine, 600), stock: str(pp.stock, 600), handguard: str(pp.handguard, 600) }
  if (parts.body) r.partPrompts = { body: boldText(parts.body), magazine: boldText(parts.magazine), stock: boldText(parts.stock), handguard: boldText(parts.handguard) }
  const main = boldText(str(j.mainSubject, 300))
  if (main) r.mainSubject = main
  const themeEn = str(j.themeEn, 80)
  if (themeEn) r.themeEn = themeEn
  if (!r.description || !r.texturePrompt) throw new Error('A resposta da IA veio incompleta (faltou descrição ou pedido da textura).')
  return r
}

/** Pedido final para o gerador de imagem, sempre com as restrições de conteúdo. */
export function texturePrompt(concept: ConceptResult, palette: string[], seamless: boolean): string {
  return [
    concept.texturePrompt,
    palette.length ? `Color palette: ${palette.join(', ')}.` : '',
    'Flat 2D texture, top-down, evenly lit, no shading, no perspective, no weapon, no object, no text, no logo, no watermark, no signature, original design.',
    seamless ? 'Seamless tileable pattern.' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

/** Pedido de UMA ilustração do tema (emblema em fundo branco): a Forja recorta e põe no painel principal da arma. */
export function motifPrompt(concept: ConceptResult, palette: string[], subject: string): string {
  return [
    `A single bold emblem illustration of ${subject}, matching this concept: ${concept.texturePrompt}.`,
    palette.length ? `Use these colors: ${palette.join(', ')}.` : '',
    'Centered, fully visible, clean vector sticker art, thick dark outlines, flat vivid saturated colors, strong contrast, isolated on a pure white background.',
    'No text, no letters, no logo, no watermark, no signature, no background scene, no weapon, original design.'
  ]
    .filter(Boolean)
    .join(' ')
}

// ---------------- Assistente ----------------

export type AssistantAction =
  | { type: 'pin'; x: number; y: number; text: string }
  | { type: 'select'; x: number; y: number; w: number; h: number; label: string }

export interface AssistantReply {
  reply: string
  actions: AssistantAction[]
}

export function assistantSystem(context: string): string {
  return `Você é o assistente de design da Forja, um app para criar acabamentos de armas do CS2 para a Steam Workshop. Responda em ${aiLanguage()}, de forma curta e prática. ${RULES_FOR_AI}
Você NUNCA altera arquivos. Pode PROPOR ações que o usuário aplica com um clique:
- alfinete (anotação) num ponto da textura: {"type":"pin","x":px,"y":px,"text":"..."}
- seleção retangular de uma área: {"type":"select","x":px,"y":px,"w":px,"h":px,"label":"..."}
Coordenadas em pixels da textura. Responda SOMENTE com JSON: {"reply": string, "actions": [ ... ]} (actions pode ser vazio).
Estado atual do projeto:
${context}`
}

export function parseAssistant(text: string, width: number, height: number): AssistantReply {
  let j: Record<string, unknown>
  try {
    j = extractJson(text) as Record<string, unknown>
  } catch {
    // modelo respondeu só em texto: mostra a resposta, sem ações
    return { reply: text.trim().slice(0, 4000), actions: [] }
  }
  const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : null)
  const actions: AssistantAction[] = []
  for (const a of Array.isArray(j.actions) ? j.actions.slice(0, 20) : []) {
    const o = a as Record<string, unknown>
    if (o.type === 'pin') {
      const x = num(o.x, width - 1)
      const y = num(o.y, height - 1)
      const t = str(o.text, 300)
      if (x !== null && y !== null && t) actions.push({ type: 'pin', x, y, text: t })
    } else if (o.type === 'select') {
      const x = num(o.x, width - 1)
      const y = num(o.y, height - 1)
      const w = num(o.w, width)
      const h = num(o.h, height)
      if (x !== null && y !== null && w && h) actions.push({ type: 'select', x, y, w: Math.min(w, width - x), h: Math.min(h, height - y), label: str(o.label, 100) || 'Área sugerida' })
    }
  }
  return { reply: str(j.reply, 4000) || '(sem resposta)', actions }
}

/**
 * Nota de um conceito (0–100) para escolher a melhor resposta quando várias IAs trabalham juntas:
 * completo (título, descrição, paletas com contraste, elementos, pedido de imagem), ligado ao tema
 * e sem conteúdo proibido.
 */
export function scoreConcept(c: ConceptResult, themes: string[], idea: string): number {
  if (forbiddenContent(`${c.title} ${c.description} ${c.elements.join(' ')} ${c.texturePrompt}`)) return 0
  let s = 0
  if (c.title && c.title !== 'Conceito') s += 10
  s += Math.min(20, c.description.length / 12)
  s += Math.min(15, c.palettes.length * 5)
  const lumOf = (h: string) => {
    const n = parseInt(h.slice(1), 16)
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
  }
  const best = Math.max(0, ...c.palettes.map((p) => (p.colors.length >= 2 ? Math.max(...p.colors.map(lumOf)) - Math.min(...p.colors.map(lumOf)) : 0)))
  s += Math.min(20, best * 30)
  s += Math.min(15, c.elements.length * 4)
  s += Math.min(10, c.texturePrompt.length / 10)
  const words = `${themes.join(' ')} ${idea}`.toLowerCase().split(/[^a-zà-ú0-9]+/).filter((w) => w.length > 3)
  const text = `${c.title} ${c.description} ${c.elements.join(' ')}`.toLowerCase()
  if (words.some((w) => text.includes(w.slice(0, 5)))) s += 10
  return Math.round(Math.min(100, s))
}

/** Pedido da ARTE PRINCIPAL da skin: ilustração larga e rica, pensada para a arma vista de lado. */
export function artPrompt(concept: ConceptResult, palette: string[], theme: string): string {
  return [
    `Highly detailed digital painting for a premium CS2 weapon skin. Theme: ${theme || concept.title}. ${concept.texturePrompt}.`,
    concept.elements.length ? `Elements: ${concept.elements.slice(0, 5).join(', ')}.` : '',
    palette.length ? `Color palette: ${palette.join(', ')}.` : '',
    'Wide panoramic composition with one strong glowing focal subject left of center, ornate details and atmosphere spread across the whole frame, vivid saturated colors, dramatic lighting and rim light, high contrast, rich texture, fantasy illustration quality.',
    'No weapon, no gun, no text, no letters, no logo, no watermark, no signature, no frame, no border.'
  ]
    .filter(Boolean)
    .join(' ')
}

export interface ArtReview {
  score: number
  problems: string[]
  improvedPrompt: string
}

export function parseReview(text: string): ArtReview {
  try {
    const j = extractJson(text) as Record<string, unknown>
    const score = Math.max(0, Math.min(10, Number(j.score) || 0))
    const problems = Array.isArray(j.problems) ? j.problems.map((p) => String(p).slice(0, 200)).filter(Boolean).slice(0, 6) : []
    const improvedPrompt = typeof j.improvedPrompt === 'string' ? j.improvedPrompt.slice(0, 1500) : ''
    return { score, problems, improvedPrompt }
  } catch {
    return { score: 0, problems: ['A revisão da IA veio fora do formato.'], improvedPrompt: '' }
  }
}
