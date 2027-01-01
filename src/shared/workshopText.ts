// Descrição da Workshop em inglês, curta e com jeito de quem fez a skin (nada de texto de propaganda,
// que denuncia IA). A IA local escreve algumas opções; aqui fica o pedido e o filtro que escolhe.

export interface WorkshopTextInput {
  title: string
  weapon: string
  /** O que a pessoa sabe da skin: conceito guardado, elementos, cores e acabamentos. */
  facts: string
}

/** Palavras e jeitos de frase que quase só aparecem em texto de IA ou de propaganda. */
const AI_TELLS =
  /\b(unleash|embrace|elevate|immers\w*|testament|tapestry|vibrant|stunning|intricate\w*|seamless\w*|captivat\w*|mesmeri\w*|striking|sleek|bold|dynamic|evok\w*|embod\w*|showcas\w*|boasts?|featuring|features|blend(s|ing)?|fusion|essence|realm|timeless|breathtaking|meticulous\w*|crafted|adorned|exud\w*|symphony|dance[sd]?|whisper\w*|journey|perfect for|stand out|must-have|not just|more than just|where .+ meets?|battlefield|arsenal|legendary|epic|ethereal|unique|glow\w*|glint\w*|gleam\w*|shimmer\w*|delv\w*)\b|[—–;:!]|\*|#|\p{Extended_Pictographic}/iu

/** Limpa aspas e quebras; devolve null se o texto parece de IA, não está em inglês ou passou do tamanho. */
export function naturalDescription(raw: string): string | null {
  const t = raw.replace(/^[\s"'“”\-\d.)]+/, '').replace(/["“”\s]+$/, '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
  const words = t.split(' ').length
  if (words < 8 || words > 45) return null
  if (AI_TELLS.test(t)) return null
  if (/[ãõçáéíóúâêô]|\b(uma|com|para|não|que|dos|das)\b/i.test(t)) return null
  // três coisas em lista ("x, y, z") é outra marca registrada: no máximo uma vírgula por frase
  if (t.split(/[.?]/).some((f) => f.split(',').length > 2)) return null
  return /[.?]$/.test(t) ? t : `${t}.`
}

/** Nomes das peças: a IA pequena traduz "coronha" como "crown" (coroa) se ninguém avisar. */
const PARTS: [RegExp, string][] = [
  [/\bcoronha\b/gi, 'stock'],
  [/\bcarregador(es)?\b/gi, 'magazine'],
  [/\bguarda-m[ãa]os?\b/gi, 'handguard'],
  [/\bempunhadura\b/gi, 'grip'],
  [/\bferrolho\b/gi, 'bolt'],
  [/\bcano\b/gi, 'barrel'],
  [/\bmiras?\b/gi, 'sights'],
  [/\bgatilho\b/gi, 'trigger'],
  [/\bcorpo\b/gi, 'receiver']
]

export function descriptionMessages(i: WorkshopTextInput): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content: `You make CS2 weapon skins as a hobby and you are typing the description for your Steam Workshop page. Write like a normal person: plain everyday English, one or two short sentences, 12 to 35 words in total. Say what is on the gun and maybe one small honest detail or a dry joke. Only use facts given to you. Never sell it, never use big adjectives, no "features", "blend", "vibrant", "bold", "unique", no colons, dashes, exclamation marks, emojis, hashtags, or lists of three. Do not mention AI. Do not repeat the skin name.
Good examples, for other skins:
"Old ship tattoos on a Deagle. The anchor took me longer than the rest of the gun."
"I wanted a Glock that looks like it was left out in the rain for a year. Rust on the slide, paint still hanging on around the grip."
"Koi pond on an AWP. Look at it from above and you can see the fish go under the scope."
Answer ONLY with JSON: {"options": [string, string, string, string, string]} with five different descriptions. Two of them start with "I". Write real sentences with a verb, not a list of things with commas.`
    },
    { role: 'user', content: `Weapon: ${i.weapon}\nSkin name: ${i.title}\nWhat is on it (may be in another language, answer in English):\n${PARTS.reduce((t, [re, en]) => t.replace(re, en), i.facts.slice(0, 1800))}` }
  ]
}

/** As opções da resposta que passaram no filtro, sem repetir. */
export function descriptionOptions(answer: string): string[] {
  let list: unknown
  try {
    list = (JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) as { options?: unknown }).options
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return [...new Set(list.map((x) => naturalDescription(String(x))).filter((x): x is string => !!x))]
}
