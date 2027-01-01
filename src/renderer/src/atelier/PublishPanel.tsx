// Publicação (janela com passo a passo, aberta pelo botão "Publicar"): dados da submissão, versões, capturas promocionais (identificadas), arquivos de envio
// com os parâmetros para digitar no Workshop Item Editor, roteiro passo a passo e confirmação da
// submissão pela Steam. Nunca pede senha, nunca simula publicação, nunca aceita termos pelo usuário.

import { locale } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { DocVersion, FinishStyleInfo, Project, Weapon, WorkshopCover, WorkshopForm, WorkshopItem, WorkshopSubmitResult } from '@shared/types'
import type { InspectionReport } from '@shared/inspection'
import { isRangeParam, isVisible, valueMap, valueOf } from '@shared/finish'
import type { AtelierEngine } from './engine'
import type { BenchView } from './Bench3D'
import { canvasToPng } from '../aiGuard'
import type { ConceptResult } from '@shared/ai'
import { artSwatches } from '@shared/materials'
import { colorWords } from '@shared/composition'
import { descriptionMessages, descriptionOptions } from '@shared/workshopText'
import { buildEconItem, itemSlug, TEXTURE_MAPS, workshopTitle } from '@shared/cs2item'
import { t, tLines } from '@shared/i18n'
import { coresPt, processSummary, skinAboutText, type SkinAboutInput } from '@shared/skinAbout'

type Run = (fn: () => void | Promise<void>) => void
type Step = 'conferir' | 'info' | 'imagens' | 'arquivos' | 'workshop' | 'confirmar'

interface PublishData {
  title: string
  description: string
  tags: string[]
  coauthors: string
  process: string
  inGameShots: boolean
  published: { id: string; url: string; title: string; at: string } | null
  /** Fotos já enviadas para a página da Steam (nome do arquivo). */
  uploadedShots?: string[]
  exportedAt: string | null
}

const EMPTY: PublishData = { title: '', description: '', tags: [], coauthors: '', process: '', inGameShots: false, published: null, exportedAt: null }

const PROMO_VIEWS: [BenchView, string][] = [
  ['lado', 'lateral'],
  ['outro-lado', 'outro-lado'],
  ['inspecao', 'inspecao'],
  ['detalhe', 'detalhe'],
  ['primeira-pessoa', 'em-maos-aproximada']
]

/** Campo do Workshop Item Editor (nome como aparece lá) e caixa que liga o campo, por mapa da Forja. */
const CS2_FIELDS: Record<string, { suffix: string; field: string; toggle: string | null }> = {
  TexturePattern: { suffix: '', field: 'Albedo Texture', toggle: null },
  TexturePaintRoughness: { suffix: '_rough', field: 'Roughness Texture', toggle: 'Use Roughness Texture' },
  TexturePaintMetalness: { suffix: '_metal', field: 'Paint Metalness Mask', toggle: 'Use Paint Metalness Mask' },
  TextureNormal: { suffix: '_normal', field: 'Normal Map', toggle: 'Use Custom Normal Map' },
  TexturePearlescenceMask: { suffix: '_pearl', field: 'Pearlescence Mask', toggle: 'Use Pearlescence Mask' },
  TextureOverlay: { suffix: '_overlay', field: 'Overlay Texture', toggle: 'Enable Overlay' },
  TextureOverlayMask: { suffix: '_overlay_mask', field: 'Overlay Mask', toggle: 'Use Overlay Mask' },
  TexturePatinaAgeMask: { suffix: '_patina', field: 'Patina Age Mask', toggle: null }
}

export function PublishPanel(props: {
  engine: AtelierEngine
  project: Project
  style: FinishStyleInfo | null
  weapon: Weapon | undefined
  capture: ((view: BenchView, width: number) => HTMLCanvasElement | null) | null
  captureWears: ((wears: number[], width: number) => string[]) | null
  run: Run
  onSave(): Promise<void>
  onClose(): void
  /** Fecha a publicação e abre a aba Inspeção do Ateliê. */
  onOpenInspection(): void
}) {
  const { engine, project, style, weapon, run } = props
  const [d, setD] = useState<PublishData>(EMPTY)
  const [versions, setVersions] = useState<DocVersion[]>([])
  const [insp, setInsp] = useState<InspectionReport | null>(null)
  const [promos, setPromos] = useState<{ name: string; url: string; canvas: HTMLCanvasElement }[]>([])
  const [link, setLink] = useState('')
  const [found, setFound] = useState<WorkshopItem | null>(null)
  const [versionName, setVersionName] = useState('')
  const [aboutMsg, setAboutMsg] = useState('')
  const [step, setStep] = useState<Step>('conferir')
  const [cs2Fields, setCs2Fields] = useState<{ field: string; toggle: string | null; path: string }[]>([])
  const [cs2Result, setCs2Result] = useState<{ item: string | null; cs2Running: boolean } | null>(null)
  const [editorMsg, setEditorMsg] = useState('')
  const [shots, setShots] = useState<{ name: string; thumb: string }[] | null>(null)
  const [shotsRemoved, setShotsRemoved] = useState(0)
  const loadShots = async () => setShots(await window.forja.publish.listShots(shotsFolder()))
  const [hiddenId, setHiddenId] = useState<string | null>(null)
  // fotos do CS2 já guardadas: aparecem ao abrir o passo Imagens
  useEffect(() => {
    if (step === 'imagens' && shots === null) loadShots().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])
  /** Pasta das fotos da skin (Imagens\Forja Workshop\<título>). */
  const shotsFolder = () => (d.title || project.name).replace(/\s*\|\s*/g, ' ')
  const copy = (text: string) => run(async () => void (await navigator.clipboard.writeText(text)))

  /** O que tem na skin, lido do conceito guardado e da própria textura (cores da arte e metais). */
  const aboutInput = async (): Promise<SkinAboutInput> => {
    const saved = await window.forja.projectData.get<{ result: ConceptResult | null; at?: string }>(project.id, 'concept')
    const concept = saved?.result ?? null
    let artColors: string[] = []
    let metalColors: string[] = []
    try {
      const flat = engine.flatten('TexturePattern')
      const hasMetal = engine.meta.maps.some((m) => m.id === 'TexturePaintMetalness')
      const mt = hasMetal ? engine.flatten('TexturePaintMetalness').data : null
      artColors = artSwatches({ width: flat.width, height: flat.height, data: new Uint8Array(flat.data.buffer) }, 6, mt ? (i) => mt[i * 4] > 150 : undefined)
      metalColors = hasMetal ? engine.metalColors() : []
    } catch {
      // sem textura legível: o texto sai só com o conceito
    }
    const finishes: string[] = []
    if (metalColors.length)
      finishes.push(`Metal polido de destaque em ${coresPt([metalColors[0]])} (${metalColors[0]}): mecanismo, ferrolho, frente da arma e peças pequenas, todos iguais`)
    if (metalColors.length > 1) finishes.push(`Outros metais na arma: ${metalColors.slice(1).join(', ')} (${coresPt(metalColors.slice(1))}) — o cano fica na segunda cor de metal, no tom da arte`)
    if (concept?.partPrompts) {
      finishes.push('Ilustração em tinta esmaltada brilhante, contínua do corpo ao carregador e dobrando por cima e por baixo da arma')
      finishes.push('Empunhadura em borracha fosca com quadriculado em diamante e moldura lisa, no tom escuro da arte')
    }
    return {
      name: project.name,
      weapon: weapon?.name ?? project.weaponId,
      style: style ? `${style.name}${style.variant !== 'base' ? ` (${style.variant})` : ''}` : project.finishStyle,
      theme: project.theme,
      concept,
      artColors,
      metalColors,
      finishes,
      createdAt: saved?.at
    }
  }

  // processo criativo vazio: preenche com o conceito da skin (a descrição tem o botão que escreve em inglês)
  useEffect(() => {
    let alive = true
    window.forja.projectData.get<PublishData>(project.id, 'publish').then(async (x) => {
      if (x?.process) return
      const a = await aboutInput()
      if (!alive || !a.concept) return
      setD((cur) => ({ ...cur, process: cur.process || processSummary(a) }))
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  // descrição em inglês, com jeito de gente: a IA local dá opções e o filtro tira as que parecem propaganda
  const [descOptions, setDescOptions] = useState<string[]>([])
  const writeDescription = () =>
    run(async () => {
      const a = await aboutInput()
      const facts = [
        a.concept ? `${a.concept.description}\n${a.concept.elements.join('; ')}` : '',
        d.description ? `Current description: ${d.description}` : '',
        a.theme ? `Theme: ${a.theme}` : '',
        a.artColors.length ? `Main colors: ${colorWords(a.artColors)}` : '',
        a.metalColors.length ? `Metal parts: ${colorWords(a.metalColors)}` : ''
      ].filter(Boolean)
      if (!facts.length) throw new Error('Ainda não sei nada desta skin. Escreva uma frase no campo Descrição (pode ser em português) e clique de novo.')
      let options: string[] = []
      for (let i = 0; i < 3 && options.length < 3; i++)
        options = [...new Set([...options, ...descriptionOptions(await window.forja.ai.chat(descriptionMessages({ title: d.title || project.name, weapon: a.weapon, facts: facts.join('\n') }), true))])]
      if (!options.length) throw new Error('A IA só devolveu textos com cara de propaganda. Clique de novo, ou escreva uma frase sua no campo.')
      setDescOptions(options.slice(0, 5))
    })

  const saveAbout = () =>
    run(async () => {
      const text = skinAboutText(await aboutInput())
      const dir = await window.forja.publish.exportPackage(t(`${project.name} - sobre a skin`), [{ name: 'sobre_a_skin.txt', bytes: new TextEncoder().encode(text) }])
      if (dir) setAboutMsg(`Salvo na pasta ${dir} (arquivo sobre_a_skin.txt)`)
    })

  useEffect(() => {
    window.forja.projectData.get<PublishData>(project.id, 'publish').then((x) =>
      setD(x ? { ...EMPTY, ...x } : { ...EMPTY, title: workshopTitle(project.name, weapon?.name ?? project.weaponId), tags: [weapon?.name ?? project.weaponId, style?.name ?? project.finishStyle] })
    )
    window.forja.versions.list(project.id).then(setVersions)
    window.forja.projectData.get<{ report: InspectionReport | null }>(project.id, 'inspection').then((x) => setInsp(x?.report ?? null))
  }, [project.id, project.name, project.theme, project.weaponId, project.finishStyle, weapon, style])

  const save = (next: PublishData) =>
    run(async () => {
      setD(next)
      await window.forja.projectData.set(project.id, 'publish', next)
    })

  // ---- capturas promocionais ----
  const makePromos = () =>
    run(() => {
      if (!props.capture) throw new Error('Abra o 3D (botão "3D") para gerar as capturas promocionais.')
      const out: { name: string; url: string; canvas: HTMLCanvasElement }[] = []
      for (const [view, name] of PROMO_VIEWS) {
        const c = props.capture(view, 1600)
        if (!c) continue
        label(c)
        out.push({ name: `promocional_${name}.png`, url: c.toDataURL('image/png'), canvas: c })
      }
      if (props.captureWears) {
        const shots = props.captureWears([0.03, 0.8], 800)
        if (shots.length === 2) {
          const c = document.createElement('canvas')
          const imgs = shots.map((s) => {
            const im = new Image()
            im.src = s
            return im
          })
          // as imagens são data URLs já prontas: desenha quando carregarem
          Promise.all(imgs.map((im) => im.decode())).then(() => {
            c.width = imgs[0].width * 2
            c.height = imgs[0].height
            const g = c.getContext('2d')!
            g.drawImage(imgs[0], 0, 0)
            g.drawImage(imgs[1], imgs[0].width, 0)
            g.fillStyle = 'rgba(0,0,0,0.6)'
            g.font = `${Math.round(c.height / 22)}px sans-serif`
            g.fillText(t('Pouco desgaste'), 16, c.height - 16)
            g.fillText(t('Muito desgaste'), imgs[0].width + 16, c.height - 16)
            label(c)
            setPromos((p) => [...p, { name: 'promocional_comparacao_desgaste.png', url: c.toDataURL('image/png'), canvas: c }])
          })
        }
      }
      setPromos(out)
    })

  // ---- texturas direto no CS2 ----
  /** Nome do item no editor do CS2 (vem do título da publicação; sem título, do nome do projeto). */
  const cs2ItemName = () => itemSlug(d.title.replace(/\s*\|\s*/g, ' ') || project.name, `skin_${project.id}`)
  const [shooting, setShooting] = useState(false)
  const [shootMsg, setShootMsg] = useState('')
  /** Fotos no próprio CS2: a Forja passa pelas vistas do Inspect e tira as fotos sozinha. */
  const shootInGame = () =>
    run(async () => {
      setShooting(true)
      setShootMsg('')
      try {
        const r = await window.forja.publish.shootInGame(shotsFolder(), cs2ItemName())
        setShootMsg(`${r.files.length} foto(s) escolhidas de ${r.taken} tiradas no CS2, cada uma num ângulo, todas no mesmo mapa.${r.archived ? ` As ${r.archived} de antes foram para a subpasta "anteriores".` : ''}`)
        await loadShots()
        if (!d.inGameShots) {
          const next = { ...d, inGameShots: true }
          setD(next)
          await window.forja.projectData.set(project.id, 'publish', next)
        }
      } finally {
        setShooting(false)
      }
    })
  // ---- envio pela janela oficial do CS2 (a Forja preenche; o Submit só com a confirmação) ----
  const [wsVis, setWsVis] = useState<'Hidden' | 'Friends-Only' | 'Public'>('Hidden')
  const [wsCta, setWsCta] = useState('No Enlistment')
  const [wsForm, setWsForm] = useState<WorkshopForm | null>(null)
  const [wsCover, setWsCover] = useState<WorkshopCover>(null)
  const [wsConfirm, setWsConfirm] = useState(false)
  const [wsResult, setWsResult] = useState<WorkshopSubmitResult | null>(null)
  const wsTitle = () => d.title.trim() || project.name
  const wsPrepare = () =>
    run(async () => {
      setWsConfirm(false)
      setWsResult(null)
      const r = await window.forja.publish.workshopPrepare({
        item: cs2ItemName(),
        title: wsTitle(),
        description: d.description,
        visibility: wsVis,
        weapon: weapon?.name ?? '',
        callToArms: wsCta,
        folderName: shotsFolder()
      })
      setWsForm(r.form)
      setWsCover(r.cover)
    })
  const wsSubmit = () =>
    run(async () => {
      setWsConfirm(false)
      const r = await window.forja.publish.workshopSubmit(wsTitle())
      setWsResult(r)
      setWsForm(null)
      if (r.ok && r.id) {
        const url = `https://steamcommunity.com/sharedfiles/filedetails/?id=${r.id}`
        await save({ ...d, published: { id: r.id, url, title: wsTitle(), at: new Date().toISOString() } })
      }
    })
  const wsCancel = () =>
    run(async () => {
      setWsConfirm(false)
      await window.forja.publish.workshopCancel()
      setWsForm(null)
    })
  const [previewMsg, setPreviewMsg] = useState('')
  const uploadPreviews = () =>
    run(async () => {
      if (!d.published) return
      setPreviewMsg('Abrindo a página de imagens da skin na Steam. Se pedir, entre na sua conta na janela que abrir (dá para usar o QR code do app da Steam).')
      const done = d.uploadedShots ?? []
      try {
        const r = await window.forja.publish.uploadPreviews(d.published.id, shotsFolder(), done)
        await save({ ...d, uploadedShots: [...done, ...r.uploaded] })
        setPreviewMsg(
          `${r.uploaded.length} foto(s) enviada(s) para a Steam.` +
            (r.ordered ? ' A foto de lado ficou em primeiro.' : r.uploaded.length ? ' Não deu para pôr as fotos em ordem: arraste a de lado para o começo na página da Steam.' : '') +
            (r.failed.length ? ` ${r.failed.length} não foram: ${r.failed.map((x) => `${x.file} (${x.reason})`).join('; ')}` : '')
        )
      } catch (e) {
        setPreviewMsg('')
        throw e
      }
    })
  const VIS_PT: Record<string, string> = { Hidden: 'Oculto', 'Friends-Only': 'Só amigos', Public: 'Público' }
  const CTA_PT = (o: string) => (o === 'No Enlistment' ? 'Nenhum (No Enlistment)' : o.replace(/^Enlist for /, 'Chamado: '))
  const installCs2 = () =>
    run(async () => {
      await props.onSave()
      await engine.noPaint
      // nome do item vem do título da publicação (único por skin); sem título, do nome do projeto
      const base = cs2ItemName()
      const editorDir = 'items/assets/paintkits/workshop'
      const files: { name: string; bytes: Uint8Array }[] = []
      const fields: { field: string; toggle: string | null; path: string }[] = []
      const textures: Record<string, string> = {}
      for (const m of engine.meta.maps) {
        const t = CS2_FIELDS[m.id]
        if (!t) continue
        const name = `${base}${t.suffix}.tga`
        files.push({ name, bytes: engine.exportTga(m.id).bytes })
        fields.push({ field: t.field, toggle: t.toggle, path: `${editorDir}/${name}` })
        const tex = Object.entries(TEXTURE_MAPS).find(([, x]) => x.map === m.id)?.[0]
        if (tex) textures[tex] = `${editorDir}/${name}`
      }
      const settings = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
      const text = style?.spec ? buildEconItem({ name: base, weaponId: project.weaponId, spec: style.spec, settings, textures }) : null
      const r = await window.forja.publish.installToCs2(files, text ? { name: base, text } : null)
      setCs2Fields(fields)
      setCs2Result({ item: r.itemFile ? base : null, cs2Running: r.cs2Running })
    })

  // ---- arquivos de envio ----
  const parametersText = (): string => {
    const lines = [`Projeto: ${project.name}`, `Arma: ${weapon?.name ?? project.weaponId}`, `Estilo: ${style ? `${style.name}${style.variant !== 'base' ? ` (${style.variant})` : ''}` : project.finishStyle}`, '', 'Valores para o Workshop Item Editor (nomes como aparecem no editor):']
    const spec = style?.spec
    const settings = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
    if (spec) {
      const values = valueMap(spec, settings)
      for (const p of spec.params) {
        if (!isVisible(p, values) || p.type === 'texture' || p.type === 'material') continue
        const v = valueOf(p, settings)
        if (v === null) continue
        const show = isRangeParam(p) && typeof v === 'object' && !Array.isArray(v) ? `${v.min.join(', ')} até ${v.max.join(', ')}` : Array.isArray(v) ? v.join(', ') : String(v)
        lines.push(`- ${p.group} › ${p.label}: ${show}`)
      }
    }
    if (cs2Fields.length) {
      lines.push('', 'Texturas (já copiadas para o CS2 — cole cada caminho no campo do editor):')
      for (const f of cs2Fields) lines.push(`- ${f.toggle ? `marque "${f.toggle}" e ` : ''}${f.field}: ${f.path}`)
    }
    lines.push('', 'Texturas: use os arquivos .tga desta pasta nos campos de textura do editor (Albedo/Pattern, Normal, Rugosidade...).', 'A prévia da Forja é aproximada: confira tudo no Workshop Item Editor antes de publicar.')
    return tLines(lines.join('\r\n'))
  }

  const exportFiles = () =>
    run(async () => {
      await props.onSave()
      await engine.noPaint
      const files: { name: string; bytes: Uint8Array }[] = []
      for (const m of engine.meta.maps) {
        if (m.id === 'PatternAlpha') continue // vai junto do TexturePattern (TGA 32 bits)
        const { bytes } = engine.exportTga(m.id)
        files.push({ name: `${m.id}.tga`, bytes })
      }
      files.push({ name: 'parametros_workshop.txt', bytes: new TextEncoder().encode(parametersText()) })
      files.push({ name: 'sobre_a_skin.txt', bytes: new TextEncoder().encode(skinAboutText(await aboutInput())) })
      files.push({ name: 'descricao.txt', bytes: new TextEncoder().encode(`${d.title}\r\n\r\n${d.description}\r\n\r\nTags: ${d.tags.join(', ')}\r\n${t('Coautores')}: ${d.coauthors || '-'}\r\n\r\n${t('Processo criativo')}:\r\n${d.process}`) })
      for (const p of promos) files.push({ name: p.name, bytes: await canvasToPng(p.canvas) })
      const dir = await window.forja.publish.exportPackage(t(`${project.name} - envio`), files)
      if (dir) await save({ ...d, exportedAt: new Date().toISOString() })
    })

  const verify = () =>
    run(async () => {
      const items = await window.forja.steam.details([link])
      setHiddenId(null)
      if (!items.length) {
        // item recém-enviado fica Oculto: a Steam não mostra para consultas públicas
        const id = /[?&]id=(\d{5,})/.exec(link)?.[1] ?? null
        if (!id) throw new Error('Não achei o número do item no link. Cole o link da página da skin (…filedetails/?id=…).')
        setHiddenId(id)
        return
      }
      setFound(items[0])
    })

  // ---- checklist ----
  const errors = insp?.items.filter((i) => i.status === 'erro').length ?? null
  const manualPending = insp?.items.filter((i) => i.status === 'manual').length ?? null
  const legal = insp?.items.find((i) => i.id === 'manual.submit.legal')?.status === 'ok'
  const checks: [string, boolean, string][] = [
    ['Título e descrição preenchidos', !!d.title.trim() && !!d.description.trim(), ''],
    ['Inspeção rodada', !!insp, 'Rode a Inspeção (aba Inspeção).'],
    ['Inspeção sem erros', errors === 0, errors ? `${errors} erro(s) na última Inspeção.` : ''],
    ['Verificações manuais confirmadas', manualPending === 0, manualPending ? `${manualPending} item(ns) para conferir na Inspeção.` : ''],
    ['Termos da Workshop aceitos por você', legal, 'Confirme na Inspeção depois de ler o Steam Workshop Legal Agreement.'],
    ['Arquivos de envio gerados', !!d.exportedAt, ''],
    ['Capturas promocionais geradas (identificadas como promocionais)', promos.length > 0, ''],
    ['Capturas in-game tiradas no próprio CS2 (inspeção, em mãos, lateral, sem edição)', d.inGameShots, 'Marque depois de tirar as capturas no jogo.']
  ]

  // ---- passo a passo (janela grande, aberta pelo botão "Publicar" no alto do Ateliê) ----
  const steps: { id: Step; title: string; done: boolean }[] = [
    { id: 'conferir', title: 'Conferir a skin', done: errors === 0 && manualPending === 0 && legal },
    { id: 'info', title: 'Título e descrição', done: !!d.title.trim() && !!d.description.trim() },
    { id: 'imagens', title: 'Imagens', done: promos.length > 0 && d.inGameShots },
    { id: 'arquivos', title: 'Arquivos de envio', done: !!d.exportedAt },
    { id: 'workshop', title: 'Enviar pelo Workshop', done: !!d.published },
    { id: 'confirmar', title: 'Confirmar a publicação', done: !!d.published }
  ]
  const idx = steps.findIndex((x) => x.id === step)
  const go = (k: number) => setStep(steps[Math.max(0, Math.min(steps.length - 1, k))].id)

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal publish-wizard" role="dialog" aria-label="Publicar na Steam Workshop" data-testid="publish-panel">
        <header className="pw-head">
          <div>
            <h2>Publicar na Steam Workshop</h2>
            <p className="muted tiny">
              {d.published ? (
                <span className="ok-text" data-testid="published">
                  Publicado: <a href={d.published.url} onClick={(e) => (e.preventDefault(), void window.forja.steam.openUrl(d.published!.url))} translate="no">{d.published.title}</a> (confirmado pela Steam em {new Date(d.published.at).toLocaleString(locale())})
                </span>
              ) : (
                'Siga os passos na ordem. A Forja prepara tudo; o envio e o aceite dos termos são feitos por você no editor oficial.'
              )}
            </p>
          </div>
          <button className="btn sm" onClick={props.onClose} aria-label="Fechar publicação">
            Fechar
          </button>
        </header>
        <div className="pw-body">
          <nav className="pw-steps" aria-label="Passos da publicação">
            {steps.map((x, k) => (
              <button key={x.id} className={`pw-step${x.id === step ? ' on' : ''}${x.done ? ' done' : ''}`} onClick={() => setStep(x.id)}>
                <span className="pw-num">{x.done ? '✓' : k + 1}</span> {x.title}
              </button>
            ))}
            <div className="subhead">Checklist</div>
            <ul className="checklist" data-testid="publish-checklist">
              {checks.map(([t, ok]) => (
                <li key={t} className={ok ? 'ok-text' : ''}>
                  {ok ? '✓' : '○'} {t}
                </li>
              ))}
            </ul>
          </nav>
          <section className="pw-content">
            {step === 'conferir' && (
              <>
                <h3>1. Conferir a skin</h3>
                <p>Antes de enviar, a Inspeção confere a skin nas regras oficiais da Workshop. Tudo aqui precisa estar com ✓.</p>
                <ul className="checklist big">
                  {checks.slice(1, 5).map(([t, ok, hint]) => (
                    <li key={t} className={ok ? 'ok-text' : ''}>
                      {ok ? '✓' : '○'} {t}
                      {!ok && hint && <span className="muted"> — {hint}</span>}
                    </li>
                  ))}
                </ul>
                <button className="btn primary" onClick={props.onOpenInspection}>
                  Abrir a Inspeção
                </button>
              </>
            )}
            {step === 'info' && (
              <>
                <h3>2. Título e descrição</h3>
                <p className="muted">É o que aparece na página da skin na Workshop. A descrição vai em inglês, curta e simples: clique em <strong>Sugerir em inglês</strong>, escolha uma e ajuste como quiser.</p>
                <label className="tiny-label">
                  Título
                  <input className="input" value={d.title} aria-label="Título da submissão" onChange={(e) => setD({ ...d, title: e.target.value })} onBlur={() => save(d)} />
                </label>
                <label className="tiny-label">
                  Descrição
                  <textarea className="input" rows={6} value={d.description} aria-label="Descrição da submissão" onChange={(e) => setD({ ...d, description: e.target.value })} onBlur={() => save(d)} />
                </label>
                <div>
                  <button className="btn sm" data-testid="write-description" onClick={writeDescription}>
                    Sugerir em inglês
                  </button>
                </div>
                {descOptions.map((t) => (
                  <button
                    key={t}
                    className="btn sm"
                    data-testid="description-option"
                    style={{ whiteSpace: 'normal', textAlign: 'left', height: 'auto' }}
                    onClick={() => {
                      const next = { ...d, description: t }
                      setD(next)
                      save(next)
                      setDescOptions([])
                    }}
                  >
                    {t}
                  </button>
                ))}
                <label className="tiny-label">
                  Tags (separadas por vírgula)
                  <input className="input" value={d.tags.join(', ')} aria-label="Tags" onChange={(e) => setD({ ...d, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} onBlur={() => save(d)} />
                </label>
                <label className="tiny-label">
                  Coautores (links dos perfis Steam, se houver)
                  <input className="input" value={d.coauthors} aria-label="Coautores" onChange={(e) => setD({ ...d, coauthors: e.target.value })} onBlur={() => save(d)} />
                </label>
                <label className="tiny-label">
                  Processo criativo (documentação)
                  <textarea className="input" rows={4} value={d.process} aria-label="Processo criativo" onChange={(e) => setD({ ...d, process: e.target.value })} onBlur={() => save(d)} />
                </label>
              </>
            )}
            {step === 'imagens' && (
              <>
                <h3>3. Imagens</h3>
                <p>
                  <strong>Capturas promocionais:</strong> a Forja tira fotos da arma na Bancada 3D com a marca "PROMOCIONAL" (para a página da skin).
                </p>
                <button className="btn primary" disabled={!props.capture} title={props.capture ? '' : 'Abra o 3D'} onClick={makePromos}>
                  Gerar capturas promocionais
                </button>
                {!props.capture && <p className="muted tiny">Ligue o 3D no Ateliê (botão "3D") para gerar as capturas.</p>}
                {promos.length > 0 && (
                  <div className="wear-shots" data-testid="promo-shots">
                    {promos.map((x) => (
                      <figure key={x.name}>
                        <img src={x.url} alt={x.name} />
                        <figcaption translate="no">{x.name}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
                <p>
                  <strong>Capturas do jogo:</strong> a Workshop pede fotos tiradas no próprio CS2, sem edição — inspeção, em mãos e de lado. A Forja tira essas fotos sozinha no jogo:
                </p>
                <ol className="steps-guide">
                  <li>
                    Uma vez só: instale a skin no editor (passo 5: <strong>Instalar no editor do CS2</strong>).
                  </li>
                  <li>
                    Clique em <strong>Tirar fotos no CS2</strong> e não mexa no mouse nem no teclado até a Forja voltar. Se o CS2 estiver fechado, ela abre o editor (leva 1 a 2 minutos). Depois abre <strong>{cs2ItemName()}</strong>, aperta <strong>Inspect</strong>, fotografa a arma de lado, a frente, a traseira, em mãos e com o personagem (um mapa por skin), guarda só as melhores e volta para cá (de 2 a 3 minutos). A foto do personagem é a que mostra melhor a arma; outras duas poses ficam na pasta <strong>outras poses</strong>.
                  </li>
                </ol>
                <button className="btn primary" data-testid="shoot-in-game" disabled={shooting} onClick={shootInGame}>
                  {shooting ? 'Abrindo o CS2 e tirando as fotos…' : 'Tirar fotos no CS2'}
                </button>
                {shootMsg && (
                  <p className="ok-text tiny" data-testid="shoot-in-game-msg">
                    {shootMsg}
                  </p>
                )}
                {shots && shots.length > 0 && (
                  <div className="pw-shots" data-testid="ingame-shots">
                    {shots.map((f) => (
                      <figure key={f.name} className="pw-shot">
                        {f.thumb ? <img src={f.thumb} alt={f.name} /> : <div className="muted tiny">{f.name}</div>}
                        <button
                          className="btn sm"
                          title="Tirar esta foto da pasta"
                          aria-label={`Remover ${f.name}`}
                          onClick={() =>
                            run(async () => {
                              await window.forja.publish.deleteShot(shotsFolder(), f.name)
                              await loadShots()
                            })
                          }
                        >
                          Remover
                        </button>
                      </figure>
                    ))}
                  </div>
                )}
                <label className="check-label">
                  <input type="checkbox" checked={d.inGameShots} onChange={(e) => save({ ...d, inGameShots: e.target.checked })} /> Já tenho as capturas do CS2 (inspeção, em mãos, lateral)
                </label>
              </>
            )}
            {step === 'arquivos' && (
              <>
                <h3>4. Arquivos de envio</h3>
                <p>Um clique gera a pasta com tudo o que o editor oficial pede: o .tga de cada mapa no formato oficial, os valores para digitar, a descrição, o "sobre a skin" e as capturas promocionais.</p>
                <button className="btn primary" onClick={exportFiles}>
                  Preparar arquivos de envio
                </button>
                {d.exportedAt && <p className="ok-text tiny">Arquivos gerados em {new Date(d.exportedAt).toLocaleString(locale())}.</p>}
                <button className="btn sm" title="Um .txt com o que tem na skin: tema, conceito, elementos, ilustração de cada peça, paleta, metais e acabamentos" onClick={saveAbout}>
                  Salvar "sobre a skin" (.txt)
                </button>
                {aboutMsg && (
                  <p className="ok-text tiny" data-testid="about-saved">
                    {aboutMsg}
                  </p>
                )}
                <div className="subhead">Versões (opcional)</div>
                <p className="muted tiny">Guarde esta versão para poder voltar a ela depois.</p>
                <div className="row wrap">
                  <input className="input sm" placeholder="Nome da versão" value={versionName} aria-label="Nome da versão" onChange={(e) => setVersionName(e.target.value)} />
                  <button
                    className="btn sm"
                    onClick={() =>
                      run(async () => {
                        await props.onSave()
                        await window.forja.versions.snapshot(project.id, versionName || `Versão ${versions.length + 1}`)
                        setVersionName('')
                        setVersions(await window.forja.versions.list(project.id))
                      })
                    }
                  >
                    Guardar versão
                  </button>
                </div>
                <ul className="tiny version-list" data-testid="versions">
                  {versions.map((v) => (
                    <li key={v.id}>
                      {v.label} · {new Date(v.at).toLocaleString(locale())}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {step === 'workshop' && (
              <>
                <h3>5. Enviar pelo Workshop</h3>
                <ol className="steps-guide big">
                  <li>
                    Instale a skin no editor do CS2:{' '}
                    <button className="btn sm primary" data-testid="install-cs2" onClick={installCs2}>
                      Instalar no editor do CS2
                    </button>
                    <div className="muted tiny">
                      A Forja copia a cor, o brilho e o metal para a pasta do addon (workshop_items) e cria o item já com tudo ligado. Fora dessa pasta o editor mostra a arma rosa, como textura faltando.
                    </div>
                    {cs2Result && (
                      <div className="ok-text tiny" data-testid="cs2-installed">
                        {cs2Result.item ? (
                          <>
                            Pronto: no Item Editor a skin aparece como <strong translate="no">{cs2Result.item}</strong>, na pasta <strong>{style?.name ?? project.finishStyle}</strong>{style?.variant === 'extended' ? ' Extended' : ''}, com as texturas, o brilho e o metal ligados.
                            {cs2Result.cs2Running && <> O CS2 já está aberto: feche e abra o Workshop Tools de novo para a skin aparecer na lista.</>}
                          </>
                        ) : (
                          <>Texturas copiadas. Este estilo ainda precisa ser montado à mão no editor (passos abaixo).</>
                        )}
                      </div>
                    )}
                  </li>
                  <li>
                    Abra o editor:{' '}
                    <button
                      className="btn sm primary"
                      data-testid="launch-editor"
                      onClick={() => run(async () => setEditorMsg((await window.forja.env.launchItemEditor()).message))}
                    >
                      Abrir o editor do CS2
                    </button>{' '}
                    <span className="muted tiny">
                      (ou{' '}
                      <button className="link" onClick={() => run(async () => void (await window.forja.env.openWorkshopTools()))}>
                        pela Steam
                      </button>
                      , clicando em Launch Workshop Item Tools)
                    </span>
                    {editorMsg && <div className="ok-text tiny">{editorMsg}</div>}
                  </li>
                  <li>
                    Na lista da esquerda, clique na skin e em <strong>Inspect</strong> (Ctrl+I). Logo depois de abrir ou salvar, espere uns segundos: enquanto o editor compila, a arma aparece rosa.
                  </li>
                  <li>
                    Fotos em vários ângulos: no menu <strong>»</strong> do editor, clique em <strong>Screenshot</strong> em cada vista — de lado, com o personagem (3º ícone do jogo) e girada (arraste a arma). Use <strong>Preview Map: workshop_preview_dust2</strong>.
                    <div className="muted tiny">
                      Em mãos (2º ícone): o jogo toca a animação de inspecionar. Clique em Screenshot várias vezes seguidas — no começo a arma está numa mão só, no meio ela vira de lado mostrando a arte. A Forja descarta sozinha as fotos repetidas.
                    </div>
                    <button
                      className="btn sm"
                      data-testid="collect-shots"
                      onClick={() =>
                        run(async () => {
                          const r = await window.forja.publish.collectShots(shotsFolder())
                          setShotsRemoved(r.removed)
                          await loadShots()
                        })
                      }
                    >
                      Juntar as fotos do editor
                    </button>{' '}
                    <button className="btn sm" onClick={() => run(loadShots)}>
                      Ver fotos da skin
                    </button>
                    {shots && (
                      <div data-testid="shots-collected">
                        <div className="ok-text tiny">
                          {shots.length} foto(s) em Imagens\Forja Workshop\{shotsFolder()}
                          {shotsRemoved > 0 && <> · {shotsRemoved} repetida(s) descartada(s)</>}.{' '}
                          <button className="link" onClick={() => run(() => window.forja.publish.openShots(shotsFolder()))}>
                            Abrir a pasta
                          </button>
                        </div>
                        <div className="pw-shots">
                          {shots.map((f) => (
                            <figure key={f.name} className="pw-shot">
                              {f.thumb ? <img src={f.thumb} alt={f.name} /> : <div className="muted tiny">{f.name}</div>}
                              <button
                                className="btn sm"
                                title="Tirar esta foto da pasta"
                                aria-label={`Remover ${f.name}`}
                                onClick={() =>
                                  run(async () => {
                                    await window.forja.publish.deleteShot(shotsFolder(), f.name)
                                    await loadShots()
                                  })
                                }
                              >
                                Remover
                              </button>
                            </figure>
                          ))}
                        </div>
                      </div>
                    )}
                  </li>
                  <li>
                    Envie pela Forja: deixe a skin aberta no editor (clicada na lista da esquerda, com <strong>Inspect</strong>). A Forja abre o envio no CS2, preenche tudo e mostra aqui para você conferir. Nada é enviado sem você confirmar.
                    <div className="row wrap pw-ws-opts">
                      <label>
                        Visibilidade{' '}
                        <select className="input" data-testid="ws-visibility" value={wsVis} onChange={(e) => setWsVis(e.target.value as typeof wsVis)}>
                          <option value="Hidden">Oculto (recomendado no 1º envio)</option>
                          <option value="Friends-Only">Só amigos</option>
                          <option value="Public">Público</option>
                        </select>
                      </label>
                      <label>
                        Call to Arms{' '}
                        <select className="input" data-testid="ws-cta" value={wsCta} onChange={(e) => setWsCta(e.target.value)}>
                          {(wsForm?.callToArmsOptions.length ? wsForm.callToArmsOptions : ['No Enlistment', 'Enlist for Fairy Tales']).map((o) => (
                            <option key={o} value={o}>
                              {CTA_PT(o)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="muted tiny">Call to Arms é a convocação de tema da Valve aberta agora no editor. Só inscreva a skin se ela combina com o tema.</div>
                    <button className="btn sm primary" data-testid="ws-prepare" onClick={wsPrepare}>
                      {wsForm ? 'Preencher de novo' : 'Preencher o envio no CS2'}
                    </button>
                    {wsForm && (
                      <div className="found-item" data-testid="ws-form">
                        <div className="subhead">Assim está o envio no CS2</div>
                        <ul className="pw-ws-read">
                          <li>
                            Título: <strong translate="no" data-testid="ws-form-title">{wsForm.title}</strong>
                          </li>
                          <li>
                            Descrição: <pre className="pw-ws-desc" translate="no">{wsForm.description || '—'}</pre>
                          </li>
                          <li>
                            Arma: <strong>{wsForm.weapon || '—'}</strong> · Visibilidade: <strong>{VIS_PT[wsForm.visibility ?? ''] ?? '—'}</strong> · Call to Arms: <strong>{CTA_PT(wsForm.callToArms)}</strong>
                          </li>
                          <li>
                            Arquivos: <strong>{wsForm.files.length}</strong> ({wsForm.size || '?'}) — {wsForm.files.map((f) => f.split('/').pop()).join(', ')}
                          </li>
                          <li>Capa: {wsCover === 'foto' ? 'a foto de lado da skin, sem os textos do jogo.' : wsCover ? 'a arma de lado, tirada agora do Inspect.' : 'o que estava na tela do jogo. Confira a imagem no formulário do CS2 (os botões Browse e Capture trocam).'}</li>
                        </ul>
                        {wsForm.description !== d.description && <div className="warn-text tiny">A descrição no CS2 ficou diferente da Forja. Confira antes de enviar.</div>}
                        {!wsConfirm ? (
                          <div className="row wrap">
                            <button className="btn primary" data-testid="ws-submit" onClick={() => setWsConfirm(true)}>
                              Enviar agora
                            </button>
                            <button className="btn sm" data-testid="ws-cancel" onClick={wsCancel}>
                              Cancelar o envio no CS2
                            </button>
                          </div>
                        ) : (
                          <div className="row wrap" data-testid="ws-confirm-box">
                            <span>
                              Enviar <strong translate="no">{wsForm.title}</strong> para a Workshop como <strong>{VIS_PT[wsForm.visibility ?? ''] ?? '—'}</strong>?
                            </span>
                            <button className="btn primary" data-testid="ws-confirm" onClick={wsSubmit}>
                              Sim, enviar
                            </button>
                            <button className="btn sm" onClick={() => setWsConfirm(false)}>
                              Não
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {wsResult && (
                      <div className={wsResult.ok ? 'ok-text tiny' : 'warn-text tiny'} data-testid="ws-result">
                        {wsResult.ok
                          ? wsResult.id
                            ? `Enviado! Número na Workshop: ${wsResult.id}. Veja o passo 6.`
                            : 'O CS2 terminou o envio, mas não achei o número na lista. Cole o link no passo 6.'
                          : 'O envio não deu certo.'}
                        {wsResult.messages.length > 0 && <> O CS2 disse: {wsResult.messages.join(' · ')}</>}
                      </div>
                    )}
                    <details className="pw-manual">
                      <summary>Enviar à mão no editor (se preferir)</summary>
                    No menu <strong>»</strong>, clique em <strong>Publish</strong> e depois em <strong>New</strong>. Cole o título e a descrição:
                    <div className="pw-copy-row">
                      <code translate="no">{d.title || project.name}</code>
                      <button className="btn sm" onClick={() => copy(d.title || project.name)}>
                        Copiar título
                      </button>
                    </div>
                    <div className="pw-copy-row">
                      <code translate="no">{d.description || '—'}</code>
                      <button className="btn sm" disabled={!d.description} onClick={() => copy(d.description)}>
                        Copiar descrição
                      </button>
                    </div>
                    <span className="muted tiny">A foto principal sai da inspeção que está na tela. Deixe <strong>Hidden</strong> no primeiro envio e clique em <strong>Submit</strong>.</span>
                    </details>
                  </li>
                  <li>No primeiro envio, a Steam pede que você aceite o acordo legal da Workshop na página do item. Leia e aceite você mesmo: a Forja nunca aceita termos por você.</li>
                </ol>
                {cs2Fields.length > 0 && (
                  <details className="pw-manual">
                    <summary>Montar à mão no editor (se precisar)</summary>
                    <ul className="pw-cs2-fields" data-testid="cs2-fields">
                      <li>
                        Crie um item de arma: <strong>{weapon?.name ?? project.weaponId}</strong>, estilo <strong>"{style?.name ?? project.finishStyle}"</strong>. Deixe <strong>Texture Rotation</strong> e <strong>Texture Offset X/Y</strong> em 0.
                      </li>
                      {cs2Fields.map((f) => (
                        <li key={f.path}>
                          {f.toggle && (
                            <>
                              Marque <strong>{f.toggle}</strong>, depois em{' '}
                            </>
                          )}
                          <strong>{f.field}</strong> cole: <code>{f.path}</code>{' '}
                          <button className="btn sm" onClick={() => run(async () => void (await navigator.clipboard.writeText(f.path)))}>
                            Copiar
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="row">
                  <div className="subhead">Valores para digitar no editor</div>
                  <button className="btn sm" onClick={() => run(async () => void (await navigator.clipboard.writeText(parametersText())))}>
                    Copiar
                  </button>
                </div>
                <pre className="pw-params">{parametersText()}</pre>
              </>
            )}
            {step === 'confirmar' && (
              <>
                <h3>6. Confirmar a publicação</h3>
                <p>Depois de publicar no editor, cole aqui o link da página da skin na Steam. A Forja confere na Steam que ela existe e marca o projeto como publicado.</p>
                <div className="row wrap">
                  <input className="input" placeholder="https://steamcommunity.com/sharedfiles/filedetails/?id=…" value={link} aria-label="Link da submissão" onChange={(e) => setLink(e.target.value)} />
                  <button className="btn primary" disabled={!link.trim()} onClick={verify}>
                    Confirmar na Steam
                  </button>
                </div>
                {found && (
                  <div className="found-item" data-testid="found-item">
                    <p>
                      Encontrado na Steam: <strong translate="no">{found.title}</strong> (id {found.id}, autor {found.creator || '—'}). É a sua submissão?
                    </p>
                    <button className="btn primary" onClick={() => save({ ...d, published: { id: found.id, url: found.url, title: found.title, at: new Date().toISOString() } })}>
                      Sim, marcar como publicado
                    </button>
                  </div>
                )}
                {hiddenId && (
                  <div className="found-item" data-testid="hidden-item">
                    <p>
                      A Steam não mostra este item para a Forja. É normal enquanto ele está <strong>Oculto</strong> ou esperando a moderação. É mesmo a sua skin (id {hiddenId})?
                    </p>
                    <button
                      className="btn primary"
                      onClick={() =>
                        save({ ...d, published: { id: hiddenId, url: `https://steamcommunity.com/sharedfiles/filedetails/?id=${hiddenId}`, title: d.title || project.name, at: new Date().toISOString() } })
                      }
                    >
                      Sim, marcar como enviado
                    </button>
                  </div>
                )}
                {d.published && (
                  <div className="pw-after">
                    <div className="subhead">Mais fotos na página da Steam</div>
                    <p className="muted tiny">
                      O CS2 manda só a capa. A Forja envia as outras fotos desta skin para a página da Steam e põe a de lado em primeiro. Na primeira vez, entre na sua conta Steam na janela que abrir (senha ou QR code do app da Steam): a Forja não vê sua senha.
                    </p>
                    <div className="row wrap">
                      <button className="btn primary" data-testid="upload-previews" onClick={uploadPreviews}>
                        Enviar as fotos para a Steam
                      </button>
                      <button
                        className="btn sm"
                        data-testid="open-previews"
                        onClick={() =>
                          run(async () => {
                            await window.forja.steam.openUrl(`https://steamcommunity.com/sharedfiles/managepreviews/?id=${d.published!.id}`)
                            await window.forja.publish.openShots(shotsFolder()).catch(() => undefined)
                          })
                        }
                      >
                        Fazer à mão no navegador
                      </button>
                      <button className="btn sm" onClick={() => run(() => window.forja.steam.openUrl(d.published!.url))}>
                        Abrir a página da skin
                      </button>
                    </div>
                    {previewMsg && (
                      <p className="ok-text tiny" data-testid="upload-previews-msg">
                        {previewMsg}
                      </p>
                    )}
                    {(d.uploadedShots?.length ?? 0) > 0 && <p className="muted tiny">Já enviadas: {d.uploadedShots!.length} foto(s). Clicar de novo envia só as novas.</p>}
                    <p className="muted tiny">Na página da skin: confirme o envio pelo e-mail da Steam, preencha os dados de pagamento e troque a visibilidade para Pública quando quiser mostrar.</p>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
        <footer className="pw-foot">
          <button className="btn" disabled={idx <= 0} onClick={() => go(idx - 1)}>
            ← Voltar
          </button>
          <span className="muted tiny">
            Passo {idx + 1} de {steps.length}
          </span>
          {idx < steps.length - 1 ? (
            <button className="btn primary" onClick={() => go(idx + 1)}>
              Próximo →
            </button>
          ) : (
            <button className="btn primary" onClick={props.onClose}>
              Concluir
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}

/** Marca a imagem como promocional (canto inferior direito). */
function label(c: HTMLCanvasElement): void {
  const g = c.getContext('2d')!
  const s = Math.max(12, Math.round(c.width / 60))
  g.font = `bold ${s}px sans-serif`
  const text = t('PROMOCIONAL — prévia da Forja')
  const w = g.measureText(text).width
  g.fillStyle = 'rgba(0,0,0,0.65)'
  g.fillRect(c.width - w - s * 1.5, c.height - s * 2.2, w + s, s * 1.6)
  g.fillStyle = '#fff'
  g.fillText(text, c.width - w - s, c.height - s * 0.95)
}
