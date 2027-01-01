import { afterEach, describe, expect, it } from 'vitest'
import { DICTS, aiLanguage, getLang, langFromLcid, langFromLocale, locale, setLang, t, tLines, type Lang } from '@shared/i18n'
import { planRedo } from '@shared/redo'
import { motifFromText } from '@shared/motifs'

const OTHERS = Object.keys(DICTS) as Exclude<Lang, 'pt'>[]
const params = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join()

afterEach(() => setLang('pt'))

describe('dicionários', () => {
  it('têm os mesmos textos em todos os idiomas', () => {
    const base = Object.keys(DICTS.en).sort()
    for (const l of OTHERS) expect(Object.keys(DICTS[l]).sort(), l).toEqual(base)
  })
  it('não têm texto vazio e mantêm os valores {0}, {1}…', () => {
    for (const l of OTHERS)
      for (const [k, v] of Object.entries(DICTS[l])) {
        expect(v.trim(), `${l}: ${k}`).not.toBe('')
        expect(params(v), `${l}: ${k}`).toBe(params(k))
      }
  })
})

describe('tradução', () => {
  it('em português nada muda', () => {
    expect(getLang()).toBe('pt')
    expect(t('Criar projeto')).toBe('Criar projeto')
  })
  it('troca textos prontos, com valores e em letra minúscula', () => {
    setLang('en')
    expect(t('Criar projeto')).toBe('Create project')
    expect(t('  Criar projeto ')).toBe('  Create project ')
    expect(t('3 projeto(s).')).toBe('3 project(s).')
    expect(t('Projeto: X')).toBe('Project: X')
  })
  it('não mexe no nome que a pessoa deu', () => {
    setLang('en')
    expect(t('Projeto "Raio" criado.')).toBe('Project "Raio" created.')
    expect(t('Nome qualquer da pessoa')).toBe('Nome qualquer da pessoa')
  })
  it('traduz arquivo de texto linha por linha', () => {
    setLang('en')
    expect(tLines('CONCEITO\r\nazul\r\n')).toBe('CONCEPT\r\nblue\r\n')
  })
  it('escolhe o idioma pelo Windows e pelo instalador', () => {
    expect(langFromLocale('zh-Hans-CN')).toBe('zh')
    expect(langFromLocale('fr-FR')).toBe('en')
    expect([1033, 1046, 3082, 2052, 1049, 1042].map(langFromLcid)).toEqual(['en', 'pt', 'es', 'zh', 'ru', 'ko'])
    expect(langFromLcid(1036)).toBeNull()
  })
  it('datas e pedidos à IA seguem o idioma', () => {
    setLang('ko')
    expect(locale()).toBe('ko-KR')
    expect(aiLanguage()).toBe('coreano')
  })
})

describe('pedidos escritos nos outros idiomas', () => {
  it('entende ilustrações', () => {
    for (const s of ['a dragon', 'un dragón', 'дракон', '一条龙', '드래곤']) expect(motifFromText(s), s).toBe('dragao')
    for (const s of ['skull', 'calavera', 'череп', '骷髅', '해골']) expect(motifFromText(s), s).toBe('caveira')
  })
  it('entende cores e claro/escuro', () => {
    for (const s of ['red', 'rojo', 'красный', '红色', '빨강']) expect(planRedo(s).color, s).toEqual([214, 40, 40])
    for (const s of ['darker', 'más oscuro', 'темнее', '更暗', '더 어둡게']) expect(planRedo(s).light, s).toBe(-1)
    for (const s of ['lighter', 'más claro', 'светлее', '更亮', '더 밝게']) expect(planRedo(s).light, s).toBe(1)
  })
  it('entende "melhorar" e "outro grafismo"', () => {
    for (const s of ['improve', 'mejorar', 'улучшить', '改善', '다듬기']) expect(planRedo(s).improve, s).toBe(true)
    for (const s of ['another graphic', 'otro grafismo', 'другая графика', '其他图形', '다른 그래픽']) expect(planRedo(s).graphic, s).toBe('qualquer')
  })
})
