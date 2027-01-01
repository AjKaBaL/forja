import { describe, expect, it } from 'vitest'
import { boldText, composeIdea, forbiddenContent, parseConcept, parseIdea } from '../src/shared/ai'

describe('ideia em partes', () => {
  it('junta o principal, o cenário, as cores e o texto livre', () => {
    expect(composeIdea({ main: 'feiticeira de chifres', scene: 'castelo com espinhos', colors: 'preto e verde' }, '')).toBe(
      'Principal: feiticeira de chifres. Cenário: castelo com espinhos. Cores: preto e verde.'
    )
    expect(composeIdea({ main: '', scene: '', colors: '' }, 'ondas azuis')).toBe('ondas azuis')
    expect(composeIdea({ main: 'dragão', scene: '', colors: '' }, 'clima sombrio')).toBe('Principal: dragão. Ideia: clima sombrio')
  })
  it('lê a ideia organizada pela IA e recusa resposta sem o principal', () => {
    expect(parseIdea('```json\n{"main":"uma feiticeira","scene":"castelo","colors":"preto, roxo"}\n```')).toEqual({ main: 'uma feiticeira', scene: 'castelo', colors: 'preto, roxo' })
    expect(() => parseIdea('{"scene":"castelo"}')).toThrow()
  })
  it('tira as palavras que deixam a arte apagada', () => {
    const t = boldText('a castle with faint dark silhouettes, misty moon and thorns')
    expect(t).not.toMatch(/faint|silhouette|misty/i)
    expect(t).toContain('castle')
    expect(t).toContain('thorns')
    // não corta palavras que só começam igual
    expect(boldText('mystic palace with mistletoe')).toBe('mystic palace with mistletoe')
  })
  it('nome de personagem da Disney é proibido', () => {
    expect(forbiddenContent("Maleficent's Curse")).toBeTruthy()
    expect(forbiddenContent('a Malévola')).toBeTruthy()
    expect(forbiddenContent('Bela Adormecida, conto de fadas')).toBeNull()
  })
  it('o conceito traz o principal e o tema em inglês, sem palavras fracas', () => {
    const c = parseConcept(
      JSON.stringify({
        title: 'Curse',
        description: 'x',
        texturePrompt: 'y',
        palettes: [],
        elements: [],
        partPrompts: { body: 'a sorceress, faint silhouettes behind', magazine: 'm', stock: 's', handguard: 'h' },
        mainSubject: 'a horned sorceress casting green fire',
        themeEn: 'cursed thorn castle'
      })
    )
    expect(c.mainSubject).toBe('a horned sorceress casting green fire')
    expect(c.themeEn).toBe('cursed thorn castle')
    expect(c.partPrompts!.body).not.toMatch(/faint|silhouette/)
  })
})
