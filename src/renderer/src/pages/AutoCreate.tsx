// Criar skin com IA (automático): a partir da arma, do estilo e do tema, a Forja gera o conceito,
// a textura, as cores e o acabamento, aplica as correções das regras oficiais e abre o projeto no
// Ateliê com a Inspeção rodando e os pontos a revisar marcados. O ajuste fino fica com você.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { AiStatus, FinishStyleInfo } from '@shared/types'
import { artPrompt, composeIdea, conceptMessages, forbiddenContent, ideaMessages, parseConcept, parseIdea, parseReview, scoreConcept, texturePrompt, THEMES, WEAK_AVOID, type ConceptResult, type IdeaBrief } from '@shared/ai'
import { candidatePalettes, designScore, kindWeight, parseMemory, type DesignVariant } from '@shared/designMemory'
import { DURABLE_ALPHA, STYLE_TRAITS, styleCode } from '@shared/finishModel'
import { paramKey } from '@shared/finish'
import { cropBorder, fitAlbedoRange, fourColors, softenExtremes, tilePattern, toPaintByNumber } from '@shared/autofix'
import { extractPalette, toHex, type Rgba } from '@shared/imaging/analysis'
import { styleLabel } from '../labels'
import { errorText, useStore } from '../store'
import { AtelierEngine } from '../atelier/engine'
import { canvasToPng, pngToImageData } from '../aiGuard'
import { AiReadyBanner } from '../components/AiReadyBanner'
import { uiConfirm } from '../components/Dialogs'
import {
  classifyParts,
  gunmetal,
  lowerParts,
  LIVERY_LABELS,
  liveryDesign,
  motifBand,
  motifPlace,
  motifSpots,
  gripParts,
  muzzleAtMax,
  projectDesign,
  gentleLevels,
  placeArt,
  projectionFrame,
  sideAspect,
  type LiveryKind
} from '@shared/livery'
import { defaultBody, paintTriangles, parseGlb, type ModelBody } from '@shared/model/glb'
import { rubberTone, RUBBER_ART } from '@shared/materials'
import { gripPixel, gripSurface, magazineBase, type GripSurface } from '@shared/grip'
import { branchMotif, DETAIL_LABELS, detailColor, materialMaps, partRoles, colorWords, contrastMetal, toneMetal, smallPanelParts, metalPlan, coverBox, unionBox, frontParts, mechanismParts, partSubjects, pickDetailTone, richPaint, ROLE_CODE, roleBoxes, wrapBoxes, coverBand, stockBandBottom, fadeEdgesTo, mirrorX, salientSide, scatterStickers, scopeLip, artTones, towerSide, shiftToward, sceneLayout, neutralBlur, WEAPON_TUNING, duotone, emblemPattern, gripRegion, paintGrip, placeSubject, quietScene, repeatMotif, triRoles, veinMaterial, widenWithScene, type DetailTone, type PartRole, type SideBox } from '@shared/composition'
import { artDesign, artPalette, ART_LABELS, paletteHexes, type ArtKind } from '@shared/art'

type StepState = 'wait' | 'run' | 'ok' | 'error' | 'skip'
interface Step {
  id: string
  label: string
  state: StepState
  detail?: string
}

const STEPS: [string, string][] = [
  ['ai', 'Conferir a IA'],
  ['concept', 'Conceito, paleta e elementos'],
  ['texture', 'Arte principal (gerar, revisar e melhorar)'],
  ['assemble', 'Montar a textura no tamanho oficial'],
  ['finish', 'Cores e acabamento (parâmetros oficiais)'],
  ['fix', 'Correções automáticas (regras oficiais)'],
  ['save', 'Criar o projeto e salvar'],
  ['review', 'Abrir para revisão (Inspeção + alfinetes)']
]

const labelOf = (k: string) => (k in ART_LABELS ? ART_LABELS[k as ArtKind] : ((LIVERY_LABELS as Record<string, string>)[k] ?? k)).split(' (')[0]

/**
 * Punho decorado dos rifles de precisão (arabesco + friso em volta do buraco da coronha): DESLIGADO —
 * ele testou e preferiu a AWP sem (14/11/2026). O código fica para outra tentativa.
 */
const GRIP_DECOR = false

/**
 * Arma comprida com o tema numa imagem À PARTE posta na coronha (+ o cenário): DESLIGADO — sempre parecia
 * colado/desenquadrado; por isso o corpo tem uma arte completa só dele.
 */
const SPLIT_BODY = false
// arma comprida: a arte do corpo começa um pouco abaixo do alto da coronha (o alto fica atrás da caixa da
// culatra e cortava o castelo)
// a PINTURA vai até a emenda de cima da coronha (nada de cor de fundo aparecendo lá); o alto da
// faixa (16%) fica atrás da caixa da culatra, então o cenário do esboço começa abaixo disso
// (0.4.68 pôs 0 para a pintura chegar na emenda, mas o enquadramento piorou — o castelo saiu de vista. Volta o da
// 0.4.67 e a pintura do céu continua refletida até a emenda, no coverBand)
const BAND_TOP = 0.16
// o trecho escondido só existe nos rifles de precisão (culatra por cima da coronha); nas pistolas é 0
let bandTop = BAND_TOP
const HIDDEN_TOP = 0.16
// imagem separada para o punho: desligada (ficavam duas artes diferentes no corpo); o horizonte da arte única
// é que põe o castelo na faixa e o primeiro plano no punho
const GROUND_IMAGE = false
// luneta dos rifles de precisão: pintada lisa, nas cores da arte do corpo, e a borda larga da campânula noutra
// cor (a imagem na luneta criava emendas e cortes)
const SIMPLE_SCOPE = true
// pintar só a faixa da coronha e a IA continuar a imagem para baixo: DESLIGADO (a arte saiu ampliada, sem o
// castelo nem a rosa; a arte do corpo inteiro, com o horizonte pedido, ficou melhor)
const CONTINUE_BODY = false
// arte do corpo da arma comprida a partir de um ESBOÇO com as posições certas (gerador do PC)
const SKETCH_BODY = true

/**
 * Arma comprida, arte ÚNICA do corpo (coronha + punho): de onde a arte começa (`top`, abaixo do alto escondido
 * atrás da culatra) e a altura do horizonte dentro da imagem (`horizon`, 0–1 de cima), de modo que o cenário
 * (castelo) fique na faixa principal da coronha e o primeiro plano desça pelo punho — tudo num desenho só.
 */
function bodyBand(body: ModelBody, tris: Uint32Array, isStock: (t: number) => boolean, box: SideBox, atMax: boolean, mag?: SideBox): { top: number; horizon: number } {
  const b1 = stockBandBottom(body, tris, isStock, box, atMax)
  const top = box.v0 + (b1 - box.v0) * bandTop
  const span = Math.max(1e-6, box.v1 - top)
  let horizon = ((b1 - top) / span) * 0.85
  // o castelo fica de pé no horizonte: ele tem de passar ACIMA do alto do carregador (senão o corpo do castelo
  // fica atrás do carregador e do gatilho e só as pontas das torres aparecem)
  if (mag) horizon = Math.min(horizon, (mag.v0 - top) / span - 0.04)
  return { top, horizon: Math.max(0.3, Math.min(0.85, horizon)) }
}

/**
 * CONTINUA uma imagem para baixo no gerador do PC (img2img com máscara, desenho novo na área de baixo): a imagem
 * fica em cima e a IA pinta o resto, emendando com ela. `ratio` = altura final / altura da imagem. A parte de
 * cima volta com a resolução original; só a de baixo vem do gerador.
 */
async function extendDown(img: Rgba, ratio: number, prompt: string): Promise<Rgba | null> {
  if (!(ratio > 1.05)) return img
  const cw = 1024
  const bh = Math.max(64, Math.round((cw * img.height) / img.width))
  const ch = Math.min(1536, Math.max(bh + 128, Math.round((bh * ratio) / 64) * 64))
  const src = new OffscreenCanvas(img.width, img.height)
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  const canvas = new OffscreenCanvas(cw, ch)
  const g = canvas.getContext('2d')!
  g.drawImage(src, 0, 0, cw, bh)
  // embaixo: a última faixa esticada (só um ponto de partida; a IA redesenha tudo ali)
  g.drawImage(src, 0, img.height - 2, img.width, 2, 0, bh, cw, ch - bh)
  const overlap = 32
  const mask = new OffscreenCanvas(cw, ch)
  const m = mask.getContext('2d')!
  m.fillStyle = '#000'
  m.fillRect(0, 0, cw, ch)
  m.fillStyle = '#fff'
  m.fillRect(0, bh - overlap, cw, ch - bh + overlap)
  const bytes = await window.forja.ai.inpaint(await canvasToPng(canvas), await canvasToPng(mask), prompt, 1024, undefined, { width: cw, height: ch, denoise: 1, fill: 2, avoid: WEAK_AVOID })
  const res = await pngToImageData(bytes)
  // monta no tamanho original: em cima a imagem como estava, embaixo a continuação (mistura curta na emenda)
  const W = img.width
  const H = Math.round(img.height * ratio)
  const out = new Uint8Array(W * H * 4)
  out.set(img.data.subarray(0, W * img.height * 4))
  const sy = res.height / ch
  const sx = res.width / cw
  const blend = Math.max(2, Math.round((overlap / 2) * (img.height / bh)))
  for (let y = img.height - blend; y < H; y++) {
    // linha correspondente no resultado (a parte de baixo dele é esticada até o fim)
    const ry = y < img.height ? (y / img.height) * bh : bh + ((y - img.height) / Math.max(1, H - img.height)) * (ch - bh)
    const yy = Math.min(res.height - 1, Math.floor(ry * sy))
    const a = y < img.height ? (y - (img.height - blend)) / blend : 1
    for (let x = 0; x < W; x++) {
      const xx = Math.min(res.width - 1, Math.floor(((x + 0.5) / W) * cw * sx))
      const q = (y * W + x) * 4
      const r = (yy * res.width + xx) * 4
      for (let c = 0; c < 3; c++) out[q + c] = Math.round((y < img.height ? img.data[q + c] : 0) * (1 - a) + res.data[r + c] * a)
      out[q + 3] = 255
    }
  }
  return { width: W, height: H, data: out }
}

/**
 * Esboço da arte do corpo (cores da paleta, cada coisa no lugar) e o mesmo em profundidade, em PNG, no tamanho
 * que o gerador do PC vai usar para essa proporção.
 */
async function bodySketch(
  asp: number,
  o: { horizon: number; sceneTop: number; sceneX: number; subjectY?: number; subjectR?: number; towers: boolean; subjectX: number; flower: boolean; moon: boolean; ap: ReturnType<typeof artPalette>; trueAsp: number }
): Promise<{ image: Uint8Array; depth: Uint8Array; denoise: number }> {
  // mesmo cálculo de tamanho do gerador (lado de 1024, múltiplos de 64)
  const a = Math.max(0.25, Math.min(4, asp))
  const W = a < 1 ? Math.round(1024 / Math.sqrt(a) / 64) * 64 : 1024
  const H = a < 1 ? Math.max(256, Math.round((W * a) / 64) * 64) : 1024
  // a área da arma pode ser mais baixa que o mínimo do gerador (1:4): a imagem cobre a largura e sobra altura,
  // que a Forja corta (60% do corte em cima — o mesmo do encaixe). O esboço já põe tudo dentro do que fica.
  const k = Math.max(1, a / Math.max(1e-6, o.trueAsp))
  const off = 0.6 * (1 - 1 / k)
  const Y = (v: number) => off + v / k
  const ap = o.ap
  const mix = (x: number[], y: number[], t: number): [number, number, number] => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]
  const lay = sceneLayout(W, H, {
    horizon: Y(o.horizon),
    // cenário largo (a faixa da coronha é baixa e comprida: mais coisa nela, menos céu vazio)
    scene: { x: o.sceneX, width: 0.42, top: Y(o.sceneTop), kind: o.towers ? 'towers' : 'hills' },
    // criaturas não entram no esboço (uma mancha virava bola ou uma criatura gigante): só pelo texto
    // o tema no tamanho de antes (dividir pelo corte o deixava pequeno demais)
    subject: { x: o.subjectX, y: Y(o.subjectY ?? Math.min(0.75, o.horizon + 0.14)), r: o.subjectR ?? 0.26, kind: o.flower ? 'flower' : 'none' },
    moon: o.moon,
    colors: {
      skyTop: mix(ap.ink, [0, 0, 0], 0.3),
      skyBottom: mix(ap.deep, ap.base, 0.4),
      groundTop: mix(ap.ink, [60, 70, 30], 0.6),
      groundBottom: mix(ap.ink, [40, 45, 20], 0.5),
      scene: mix([75, 65, 85], ap.light, 0.25),
      subject: [ap.base[0], ap.base[1], ap.base[2]],
      subjectLight: [ap.light[0], ap.light[1], ap.light[2]],
      subjectDark: [ap.deep[0], ap.deep[1], ap.deep[2]],
      stem: [ap.accent[0], ap.accent[1], ap.accent[2]],
      moon: [240, 225, 170]
    }
  })
  const png = async (img: Rgba) => {
    const cv = new OffscreenCanvas(img.width, img.height)
    cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
    return canvasToPng(cv)
  }
  return { image: await png(lay.color), depth: await png(lay.depth), denoise: 0.85 }
}

/** Saturação média (0–1) de uma imagem RGBA — para notar arte que veio em preto e branco. */
function meanSaturation(px: Uint8ClampedArray | Uint8Array): number {
  let sum = 0
  let n = 0
  for (let i = 0; i < px.length; i += 4 * 9) {
    const mx = Math.max(px[i], px[i + 1], px[i + 2])
    const mn = Math.min(px[i], px[i + 1], px[i + 2])
    sum += mx ? (mx - mn) / mx : 0
    n++
  }
  return n ? sum / n : 0
}

/** Adesivos do tema no carregador dos rifles de precisão: DESLIGADO — o carregador liso fica melhor. */
const STICKERS = false

/** O que o gerador deve evitar no guarda-mão: criaturas e rostos (no topo, espelhados, ficam estranhos). */
const GUARD_AVOID = 'dragon, creature, animal, monster, beast, snake, head, eyes, character, figure, frame lines, stripes at the edges'

export function AutoCreatePage() {
  const { rules, env, notify, loadProjects, openProject, setAtelierTab } = useStore()
  const styles = env?.workshop.finishStyles ?? []
  const [weaponId, setWeaponId] = useState('weapon_ak47')
  const [style, setStyle] = useState('')
  const [themes, setThemes] = useState<string[]>([])
  // a ideia em partes (o principal, o cenário, as cores) + o texto livre; tudo vira um texto só para a IA
  const [free, setFree] = useState('')
  const [brief, setBrief] = useState<IdeaBrief>({ main: '', scene: '', colors: '' })
  const [organizing, setOrganizing] = useState(false)
  const custom = composeIdea(brief, free)
  const [palette, setPalette] = useState<string[]>([])
  const [steps, setSteps] = useState<Step[]>(STEPS.map(([id, label]) => ({ id, label, state: 'wait' })))
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [concept, setConcept] = useState<ConceptResult | null>(null)
  const [look, setLook] = useState<ArtKind | LiveryKind | 'surpresa'>('surpresa')
  const [darkGrip, setDarkGrip] = useState(true)
  // composição por peça (coronha, guarda-mão, metais de destaque), como nas skins lançadas
  const [byPart, setByPart] = useState(true)
  const [detailPick, setDetailPick] = useState<DetailTone | 'auto'>('auto')
  const [mix, setMix] = useState(true)
  const [materials, setMaterials] = useState(true)
  const [options, setOptions] = useState<{ v: DesignVariant; score: number; url: string; chosen: boolean }[]>([])
  const [teamNote, setTeamNote] = useState<string | null>(null)
  const chosenRef = useRef<DesignVariant | null>(null)
  const lastConcept = useRef<{ c: ConceptResult; all: ConceptResult[] } | null>(null)
  // arte principal: pintada pela IA (com revisão em rodadas) ou grafismo da Forja
  const [artMode, setArtMode] = useState<'ia' | 'grafismo'>('ia')
  const [rounds, setRounds] = useState<{ url: string; score: number; note: string; chosen: boolean }[]>([])

  useEffect(() => {
    window.forja.ai
      .status()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])
  useEffect(() => {
    if (!style && styles.length) setStyle(styleLabel(styles.find((s) => s.name === 'Custom Paint Job' && s.variant === 'extended') ?? styles.find((s) => s.name === 'Custom Paint Job' && s.variant === 'base') ?? styles[0]))
  }, [styles, style])
  const styleInfo: FinishStyleInfo | undefined = styles.find((s) => styleLabel(s) === style)
  const byCat = useMemo(() => {
    const m = new Map<string, { id: string; name: string }[]>()
    for (const w of rules?.weapons ?? []) m.set(w.category, [...(m.get(w.category) ?? []), w])
    return [...m]
  }, [rules])

  const set = (id: string, state: StepState, detail?: string) => setSteps((s) => s.map((x) => (x.id === id ? { ...x, state, detail } : x)))

  const start = async (forcedVariant: DesignVariant | null = null) => {
    if (!rules || !styleInfo) return
    setRunning(true)
    setPreview(null)
    setConcept(null)
    setRounds([])
    setSteps(STEPS.map(([id, label]) => ({ id, label, state: 'wait' })))
    let current = 'ai'
    try {
      const weapon = rules.weapons.find((w) => w.id === weaponId)!
      const code = styleCode(styleInfo.templateFile)
      const traits = STYLE_TRAITS[code]

      // 1. IA
      set('ai', 'run')
      const st = await window.forja.ai.status()
      setStatus(st)
      if (!st.text.ready) throw new Error(`${st.text.reason} Use "Configurar IA grátis automaticamente" em Configurações.`)
      // estilos de arte completa no UV (Custom Paint Job, Gunsmith, Antique): a arte é pintada pela IA
      // (ou desenhada pela Forja). Padrões repetidos pelo jogo precisam de uma imagem sem emenda.
      const livery = traits.color === 'pattern' && traits.mapping === 'uv'
      const needsPattern = traits.color !== 'pbnWeapon' && traits.color !== 'solid' && !livery
      const aiArtMode = livery && artMode === 'ia' && st.image.ready
      const needsImage = needsPattern || aiArtMode
      if (needsPattern && !st.image.ready) throw new Error(`${st.image.reason} Use "Configurar IA grátis automaticamente" em Configurações.`)
      if (st.text.paid || (needsImage && st.image.paid)) {
        // estimativa de cada serviço pago envolvido (a arte da IA pode levar até 3 imagens)
        const notes: string[] = []
        if (st.text.paid) notes.push(`Texto: ${(await window.forja.ai.estimate('text', 2000)).note}`)
        if (needsImage && st.image.paid) notes.push(`Imagem (${st.image.label}): ${(await window.forja.ai.estimate('image', aiArtMode ? 3 : 1)).note}`)
        if (!(await uiConfirm(`A criação automática vai usar um serviço PAGO. ${notes.join(' ')} Continuar?`, 'Usar o serviço pago'))) throw new Error('Cancelado: nada foi enviado ao serviço pago.')
      }
      set('ai', 'ok', `texto: ${st.text.label}${needsImage ? ` · imagem: ${st.image.label}` : livery && artMode === 'ia' ? ' · sem IA de imagem configurada: a Forja desenha a arte' : ''}`)

      // 2. Conceito (tenta de novo se a IA sugerir algo proibido)
      current = 'concept'
      set('concept', 'run')
      const bad = forbiddenContent(custom)
      if (bad) throw new Error(`O tema cita "${bad}", que é proibido na Workshop (marcas, personagens, pessoas reais, URL…).`)
      let c: ConceptResult | null = null
      const allConcepts: ConceptResult[] = []
      // "Criar com esta": reaproveita o conceito da última criação (não pergunta às IAs de novo)
      if (forcedVariant && lastConcept.current) {
        c = lastConcept.current.c
        allConcepts.push(...lastConcept.current.all)
      }
      for (let attempt = 0; attempt < 2 && !c; attempt++) {
        // as IAs trabalham juntas: o mesmo pedido vai para todas, cada resposta ganha nota e fica a melhor
        set('concept', 'run', 'pedindo o conceito a todas as IAs disponíveis (pode levar até 2 minutos)…')
        const answers = await window.forja.ai.chatTeam(
          conceptMessages({
            weapon: weapon.name,
            themes,
            customTheme: custom,
            palette,
            finishStyle: styleLabel(styleInfo),
            intensity: 4,
            detail: 4,
            artStyle: '',
            kind: 'padrao',
            complexity: 4,
            seamless: true
          }),
          true
        )
        const scored = answers
          .map((a) => {
            if (!a.content) return { a, c: null as ConceptResult | null, score: -1 }
            try {
              const r = parseConcept(a.content)
              return { a, c: r, score: scoreConcept(r, themes, custom) }
            } catch {
              return { a, c: null as ConceptResult | null, score: -1 }
            }
          })
          .sort((x, y) => y.score - x.score)
        scored.forEach((x) => x.c && x.score > 0 && allConcepts.push(x.c))
        const top = scored[0]
        if (top?.c && top.score > 0) c = top.c
        setTeamNote(scored.map((x) => `${x.a.label}: ${x.a.error ? 'não respondeu' : x.score <= 0 ? 'recusada' : `nota ${x.score}`} (${Math.round(x.a.ms / 1000)} s)`).join(' · '))
      }
      if (!c) throw new Error('Nenhuma IA trouxe um conceito aproveitável (ou sugeriram conteúdo proibido). Mude o tema e tente de novo.')
      lastConcept.current = { c, all: allConcepts }
      setConcept(c)
      const pal = palette.length ? palette : (c.palettes[0]?.colors ?? [])
      set('concept', 'ok', `"${c.title}" · paleta ${pal.join(' ')}`)

      // 3. Arte principal (estilos de padrão repetido: a imagem sem emenda; arte completa: pintada na montagem)
      current = 'texture'
      let pattern: ImageData | null = null
      if (needsPattern) {
        set('texture', 'run', 'pedindo a imagem ao serviço (pode levar até 1 minuto nos serviços grátis)…')
        const bytes = await window.forja.ai.image(texturePrompt(c, pal, true), 1024)
        pattern = await pngToImageData(bytes)
        set('texture', 'ok', `${pattern.width}×${pattern.height}`)
      } else if (!aiArtMode) set('texture', 'skip', livery ? 'arte desenhada pela Forja (grafismo)' : 'este estilo usa as máscaras da arma e as cores da paleta (não precisa de imagem)')

      // 4. Montar no tamanho oficial
      current = 'assemble'
      set('assemble', 'run')
      const fitted = (rules.rules.find((r) => r.id === 'texture.fitted_size')?.value as { fitted?: number } | undefined)?.fitted ?? 2048
      const size = traits.mapping === 'uv' ? fitted : 1024
      const engine = AtelierEngine.createBlank(size, size)
      engine.finishStyle = styleInfo.templateFile
      let assembled: Rgba | null = null
      let overlay: Rgba | null = null
      let assembleNote = ''
      // papel de cada pixel do mapa (para os mapas de metal e rugosidade) e a cor de destaque
      let roleCodes: Rgba | null = null
      // empunhadura de borracha (onde fica, base) e a rugosidade dela, para os mapas de material
      let grip: GripSurface | null = null
      let gripRough: Uint8Array | null = null
      let magBase: Uint8Array | null = null
      let matAccent: [number, number, number] = [214, 164, 64]
      let matOriginal = false
      let matIllustrated = false
      if (livery) {
        // arte desenhada para a arma vista de lado e projetada no modelo oficial
        try {
          const loaded = await window.forja.models.load(weaponId)
          const body = defaultBody(parseGlb(loaded.bytes))
          const tris = paintTriangles(body)
          const aspect = sideAspect(projectionFrame(body, tris))
          const artKinds = Object.keys(ART_LABELS) as ArtKind[]
          const seed = Math.floor(Math.random() * 100000)
          const W = 2048
          const H = Math.max(64, Math.round(W * aspect))
          // paleta com hierarquia: uma cor principal, a versão profunda, um escuro e UM destaque
          const ap = artPalette(pal)
          const apHex: string[] = paletteHexes(ap)
          // texturas oficiais da arma: a original (aço x madeira), a oclusão e a cavidade (sombras das frestas)
          const comp = await window.forja.models.compositeInputs(weaponId).catch(() => null)
          const decode = async (k: string) => (comp?.textures[k] ? await pngToImageData(comp.textures[k]).catch(() => null) : null)
          const toRgba = (d: ImageData | null) =>
            d
              ? {
                  width: d.width,
                  height: d.height,
                  data: new Uint8Array(d.data.buffer)
                }
              : null
          const original = toRgba(await decode('color'))
          const ao = toRgba(await decode('ao'))
          const cavity = toRgba(await decode('cavity'))
          // peças: a arte vai nos painéis; cano e hastes ficam em metal escuro; peças pequenas em aço ou destaque
          const parts = classifyParts(body, tris, original)
          const atMax = muzzleAtMax(body, tris, parts)
          // papel de cada peça (corpo, guarda-mão, coronha...): usado no rascunho para a IA e na montagem
          const roles: PartRole[] = byPart ? partRoles(body, tris, parts, weaponId) : parts.kinds.map((k) => (k === 'painel' ? 'principal' : (k as PartRole)))
          const roleOfTri = triRoles(body, tris, parts.partOfTri, roles, weaponId)
          // pistola com arte só no ferrolho (USP-S): onde ficam o silenciador e o ferrolho na vista de lado
          const slideOnly = !!WEAPON_TUNING[weaponId]?.slideOnly
          bandTop = roles.includes('luneta') ? BAND_TOP : 0
          const silencerU = (() => {
            if (!slideOnly) return null
            const pf = projectionFrame(body, tris)
            const la = pf.lengthAxis
            const len = Math.max(1e-6, pf.max[la] - pf.min[la])
            const ps = body.positions
            const uOf = (t: number) => ((ps[tris[t * 3] * 3 + la] + ps[tris[t * 3 + 1] * 3 + la] + ps[tris[t * 3 + 2] * 3 + la]) / 3 - pf.min[la]) / len
            let f0 = 1
            let f1 = 0
            for (let t = 0; t < tris.length / 3; t++) if (roleOfTri[t] === 'empunhadura') ((f0 = Math.min(f0, uOf(t))), (f1 = Math.max(f1, uOf(t))))
            if (f1 <= f0) return null
            // o silenciador fica do lado da arma que passa mais da armação
            let a0 = 1
            let a1 = 0
            for (let t = 0; t < tris.length / 3; t++)
              if (roleOfTri[t] === 'principal') {
                const u = uOf(t)
                a0 = Math.min(a0, u)
                a1 = Math.max(a1, u)
              }
            const front = a1 - f1 > f0 - a0 ? [f1, a1] : [a0, f0]
            return { mid: (front[0] + front[1]) / 2, slideMid: (f0 + f1) / 2, frame: [f0, f1] as [number, number] }
          })()
          const boxes = roleBoxes(body, tris, roleOfTri)
          // a caixa em que a arte de cada peça é encaixada: com a sobra que dá a volta em cima e embaixo
          const artBoxes = wrapBoxes(body, tris, roleOfTri)
          // a IA "demora mais": gera várias versões (visual, segundo visual, paleta), dá nota a cada
          // uma — pelo que as skins lançadas têm em comum e pelo que você aprovou antes — e fica a melhor
          const mem = parseMemory(await window.forja.memory.get().catch(() => null))
          const pals = candidatePalettes(
            palette,
            allConcepts.flatMap((cc) => cc.palettes.map((pp) => pp.colors)),
            mem,
            themes
          )
          const pick = (rnd: number, avoid?: string) => {
            // segundo visual (avoid definido): qualquer visual de skin lançada diferente do principal
            const pool = (look === 'surpresa' || avoid ? artKinds : [look]).filter((k) => k !== avoid)
            const ws = pool.map((k) => kindWeight(mem, k))
            let t = rnd * ws.reduce((a, b) => a + b, 0)
            for (let i = 0; i < pool.length; i++) if ((t -= ws[i]) <= 0) return pool[i]
            return pool[pool.length - 1]
          }
          const draw = (v: DesignVariant, w: number, h: number) => {
            const pa = artPalette(v.palette)
            const mk = (k: string, sd: number, palSwap: boolean) => {
              const pp = palSwap ? artPalette([v.palette[1] ?? v.palette[0], v.palette[0], ...v.palette.slice(2)]) : pa
              return k in ART_LABELS
                ? artDesign(w, h, {
                    kind: k as ArtKind,
                    palette: pp,
                    seed: sd,
                    muzzleAtMax: atMax
                  })
                : liveryDesign(w, h, {
                    kind: k as LiveryKind,
                    palette: paletteHexes(pp),
                    seed: sd
                  })
            }
            return {
              main: mk(v.kind, v.seed, false),
              second: v.secondary ? mk(v.secondary, v.seed + 1, true) : null
            }
          }
          const rnd = (() => {
            let a = seed >>> 0
            return () => (a = (a * 1664525 + 1013904223) >>> 0) / 4294967296
          })()
          const variants: DesignVariant[] = []
          const N = look === 'surpresa' ? 6 : 4
          for (let i = 0; i < N; i++) {
            const k = i === 0 && look !== 'surpresa' ? look : pick(rnd())
            const second = rnd() < 0.6 ? pick(rnd(), k) : null
            variants.push({
              kind: k,
              secondary: second === k ? null : second,
              palette: pals[i % pals.length],
              seed: seed + i * 101
            })
          }
          const thumbs = variants.map((v) => {
            const tw = 360
            const th = Math.max(24, Math.round(tw * aspect))
            const d = draw(v, tw, th)
            // na miniatura, o segundo visual vai na metade de baixo (carregador/empunhadura)
            if (d.second) for (let y = Math.floor(th * 0.58); y < th; y++) d.main.data.set(d.second.data.subarray(y * tw * 4, (y + 1) * tw * 4), y * tw * 4)
            const sc = designScore(d.main).score
            const bonus = Math.round(10 * Math.log(kindWeight(mem, v.kind)))
            const cvs = document.createElement('canvas')
            cvs.width = tw
            cvs.height = th
            cvs.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(d.main.data), tw, th), 0, 0)
            return { v, score: sc + bonus, url: cvs.toDataURL('image/png') }
          })
          const best = forcedVariant ?? thumbs.slice().sort((a, b) => b.score - a.score)[0].v
          setOptions(thumbs.map((t) => ({ ...t, chosen: t.v === best })))
          chosenRef.current = best
          const ap2 = artPalette(best.palette)
          Object.assign(ap, ap2)
          apHex.splice(0, apHex.length, ...paletteHexes(ap2))
          // ARTE PINTADA PELA IA: gera, a IA revisa (olhando a imagem quando o serviço tem visão) e
          // melhora o pedido; repete até a nota ficar boa (máx. 3 rodadas) e fica com a melhor
          let aiMain: Rgba | null = null
          // arma comprida: o tema isolado e o cenário, montados depois (tema no maior painel, cenário em gravura)
          let longArt: { subject: Rgba; scene: Rgba } | null = null
          let longBand: { cu: number; cv: number; w: number; h: number } | null = null
          // rifles de precisão: o PUNHO decorado (em volta do buraco da coronha, onde vai a mão)
          let gripMask: { weight: Uint8Array; trim: Uint8Array; hole: Uint8Array } | null = null
          // rifles de precisão: o buraco da coronha (as paredes de dentro dele saem numa cor lisa)
          let stockHole: { weight: Uint8Array; trim: Uint8Array; hole: Uint8Array } | null = null
          let subjAvoid: { data: Uint8Array; width: number; height: number } | null = null
          // UMA ILUSTRAÇÃO POR PEÇA (como as skins lançadas): no gerador do PC (grátis) a IA pinta uma cena
          // para o corpo, figuras para o carregador, outra cena para a coronha e uma faixa ornamental para o
          // guarda-mão — cada uma preenchendo a sua peça inteira, todas no mesmo estilo e paleta
          // arma comprida: a arte do corpo já cobre do alto da coronha até o pé do punho (continuada pela IA)
          let bodyExtended = false
          let partArt: { corpo: Rgba; carregador: Rgba | null; coronha: Rgba | null; guarda: Rgba | null; luneta: Rgba | null; padrao: Rgba | null; arabesco: Rgba | null; adesivo: Rgba | null; chao: Rgba | null } | null = null
          const perPart = aiArtMode && byPart && st.image.label.includes('Automatic1111')
          if (perPart) {
            // o gerador de imagem entende inglês: o tema vem do conceito em inglês quando a IA mandou
            const themeTxt = c.themeEn || [...themes, custom].filter(Boolean).join(', ') || c.title
            const subj = partSubjects(c, themeTxt)
            // o tema principal GRANDE e nítido no corpo (nunca silhueta ou névoa: a AWP saiu desbotada assim)
            // (o peso entre parênteses é do Forge/A1111: sem ele o cenário "ganhava" e a criatura sumia)
            if (c.mainSubject) subj.corpo = `(${c.mainSubject}:1.35), large, solid and clearly visible in the center, ${subj.corpo}`
            // o tema principal olha e avança para a BOCA DO CANO (como nas skins lançadas): na imagem de lado,
            // a boca do cano fica à direita ou à esquerda conforme o modelo
            const toward = atMax ? 'right' : 'left'
            const facing = `The main subject faces and moves toward the ${toward}: its head and gaze point to the ${toward} edge of the image.`
            // a faixa de cima de cada imagem dobra para o topo da peça (os dois lados se encontram espelhados):
            // ali só fundo; o tema principal fica no meio e embaixo
            const place = 'Keep the top quarter of the image as plain background pattern only (no main subject there); place the main subject in the middle and lower part of the image.'
            // a arte sempre NA LINHA DO HORIZONTE: uma paisagem de lado, de pé, com o horizonte reto ao longo da
            // arma (nada inclinado, girado ou refletido) — vale para todas as armas
            const horizon = 'Side view landscape composition: one straight level horizon line running across the whole width of the image, sky above it, ground below it, every element standing upright on the ground, nothing tilted, rotated, upside down or mirrored, no reflections, no vertical symmetry.'
            const style = `${facing} ${place} ${horizon} Theme: ${themeTxt}. Colors: (vivid ${colorWords([...pal, ...paletteHexes(artPalette(best.palette)).slice(1)])}:1.15). Clean dark ink outlines, cel shading, strong contrast, bold saturated colors, highly detailed, densely packed, filling the entire image edge to edge, no empty background, decorative weapon skin illustration. No text, no letters, no logo, no watermark, no frame, no border.`
            // cada imagem no FORMATO da sua peça (altura/largura da caixa dela na vista de lado): numa arma
            // comprida como a AWP, uma imagem quase quadrada era ampliada para cobrir o corpo e só o meio
            // sobrava (pedaços de asa em vez da criatura inteira)
            const rawAsp = (b: SideBox) => ((b.v1 - b.v0) * H) / Math.max(1e-6, (b.u1 - b.u0) * W)
            const boxAsp = (b: SideBox | undefined, fb: number) => (b ? Math.max(0.35, Math.min(1, rawAsp(b))) : fb)
            const bodyBox = boxes.principal ? unionBox(boxes.principal, boxes.carregador) : undefined
            // onde fica o CARREGADOR dentro da imagem do corpo (0 = esquerda, 1 = direita): ali vai o castelo
            const magX = (bb: SideBox | undefined) => (bb && boxes.carregador ? Math.max(0.1, Math.min(0.9, ((boxes.carregador.u0 + boxes.carregador.u1) / 2 - bb.u0) / Math.max(1e-6, bb.u1 - bb.u0))) : atMax ? 0.7 : 0.3)
            // corpo MUITO comprido (AWP): o tema numa imagem quase quadrada (numa faixa comprida o gerador faz
            // paisagem e a criatura vira detalhe) + o cenário numa faixa comprida; depois a Forja junta os dois
            const longBody = !!bodyBox && rawAsp(bodyBox) < 0.5
            // arma comprida (ref. AWP Dragon Lore): o tema numa FAIXA comprida da coronha, no tamanho dela
            stockHole = roles.includes('secundario') ? gripRegion(body, tris, (t) => roleOfTri[t] === 'principal' || roleOfTri[t] === 'empunhadura', W, H, atMax) : null
            gripMask = GRIP_DECOR ? stockHole : null
            // o tema principal só ATRÁS do buraco da coronha (entre ele e a soleira): na queda que desce do alto da
            // coronha para o buraco a arte ficava torta
            if (stockHole) {
              let hx0 = W
              let hx1 = 0
              for (let i = 0; i < stockHole.hole.length; i++)
                if (stockHole.hole[i]) {
                  const x = i % W
                  hx0 = Math.min(hx0, x)
                  hx1 = Math.max(hx1, x)
                }
              if (hx1 > hx0) {
                const m = new Uint8Array(W * H)
                for (let y = 0; y < H; y++)
                  for (let x = 0; x < W; x++) if (atMax ? x >= hx0 : x <= hx1) m[y * W + x] = 1
                if (gripMask) for (let i = 0; i < m.length; i++) if (gripMask.weight[i]) m[i] = 1
                subjAvoid = { data: m, width: W, height: H }
              }
            } else if (gripMask) subjAvoid = { data: gripMask.weight, width: W, height: H }
            longBand = longBody ? motifBand(body, tris, parts, new Set(roles.flatMap((r, p) => (r === 'empunhadura' || r === 'luneta' || r === 'secundario' || r === 'lente' ? [p] : []))), subjAvoid) : null
            const bandAsp = longBand ? Math.max(0.3, Math.min(1, (longBand.h * H) / (longBand.w * W))) : 1
            const jobs: ['corpo' | 'cena' | 'carregador' | 'coronha' | 'guarda' | 'luneta' | 'padrao' | 'arabesco' | 'adesivo' | 'chao', string, string, number][] = [
              // corpo comprido: o fundo do tema é o MESMO cenário (escuro, mesmas cores), senão a junção com a
              // faixa do cenário mostra uma "janela" clara (a AWP saiu com a criatura num fundo creme)
              // (com o tema principal, o cenário entra PEQUENO: escrito por extenso ele "ganhava" e a criatura sumia)
              // arma comprida: o tema ISOLADO num fundo liso (a Forja recorta e põe no maior painel, inteiro)
              // arma comprida: UMA arte completa para o corpo (sem imagem separada no fim da arma), com
              // o tema grande no terço de trás e o cenário (castelo, lua) na frente — cobre a caixa do corpo exata
              ['corpo', 'corpo', longBody && !SPLIT_BODY ? `one continuous panoramic illustration: (${c.mainSubject || subj.corpo}:1.25) large in the ${atMax ? 'left' : 'right'} third of the image, ${subj.coronha} standing at about ${Math.round(magX(bodyBox) * 100)}% from the left edge of the image, ${CONTINUE_BODY ? 'the whole castle visible from its base to the top of its towers, the ground line near the bottom of the image, ' : ''}filling the whole image edge to edge, all standing on the same horizon line${!CONTINUE_BODY && bodyBox ? `, the horizon line at about ${Math.round(bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).horizon * 100)}% from the top of the image, below the horizon a close foreground of dense smaller copies of the main subject with leaves and thorny vines, continuing the same scene down to the bottom edge` : ''}` : longBody ? `ornate decorative composition of (${c.mainSubject || subj.corpo}:1.3)${bandAsp < 0.6 ? ' stretched along the whole width in side view, long horizontal composition' : ''}, the whole figure visible, intertwined with thorny vines and ornamental scrollwork of the theme, rich intricate detail, engraved tattoo art style, isolated on a plain pure white background` : subj.corpo, longBody && SPLIT_BODY ? bandAsp : longBody && bodyBox ? Math.max(0.25, Math.min(1, rawAsp({ ...bodyBox, v0: bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).top, ...(CONTINUE_BODY ? { v1: stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax) } : {}) }))) : boxAsp(bodyBox, 0.85)],
              // arma comprida: embaixo da faixa principal (punho, soleira) um PRIMEIRO PLANO próprio, nítido (repetir
              // a ponta da arte fazia listras; borrar deixava metade da skin desfocada)
              ...(GROUND_IMAGE && longBody && !SPLIT_BODY && bodyBox
                ? ([['chao', 'primeiro plano do punho', `a close-up foreground of dense ${c.elements.slice(0, 2).join(' and ') || 'flowers and leaves'} with thorny vines and leaves growing thick, seen from the side, filling the whole image edge to edge, no sky, no buildings, no horizon`, Math.max(0.35, Math.min(1, rawAsp({ ...bodyBox, v0: stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax) })))]] as ['chao', string, string, number][])
                : []),
              ...(longBody && SPLIT_BODY
                ? // o destaque do cenário (lua, torres) na FRENTE da coronha, onde o painel é grande e livre (perto do
                  // gatilho e do buraco ele ficava escondido)
                  ([['cena', 'cenário do corpo', `a wide panoramic background scene of ${subj.coronha}, no main subject, no creature, the moon and the tallest towers in the ${atMax ? 'right' : 'left'} half of the image`, boxAsp(bodyBox, 0.35)]] as ['cena', string, string, number][])
                : []),
              // só as peças que a arma TEM (a AWP não tem coronha nem guarda-mão à parte: eram 2 imagens à toa)
              ...(boxes.coronha ? ([['coronha', 'coronha', subj.coronha, boxAsp(artBoxes.coronha, 0.5)]] as ['coronha', string, string, number][]) : []),
              // guarda-mão (redondo em muitas armas: o topo aparece muito e os dois lados se encontram lá
              // espelhados): só motivos de fundo, sem criatura (o dragão da M4A4 virou uma "lagartixa" no topo)
              ...(boxes.guarda ? ([['guarda', 'guarda-mão', 'an ornamental band of the background motifs of the theme (clouds, waves, flowers, patterns), no main subject', boxAsp(artBoxes.guarda, 0.375)]] as ['guarda', string, string, number][]) : []),
              // rifles de precisão (divisão das AWPs lançadas): a LUNETA com arte própria do tema, diferente do corpo
              // e o SEGUNDO VISUAL (cano, carregador, bipé, apoio de rosto): um motivo pequeno do tema repetido
              ...(roles.includes('secundario')
                ? ([['padrao', 'padrão do segundo visual', c.elements[0] || themeTxt, 1]] as ['padrao', string, string, number][])
                : []),
              // rifles de precisão: a LUNETA e o CARREGADOR com artes próprias, simples e diferentes entre si
              ...(!SIMPLE_SCOPE && roles.includes('secundario') && boxes.luneta
                ? ([['luneta', 'luneta', `a single small ${c.elements[0] || 'motif of the theme'} exactly in the center of the image, the whole of it visible and well away from every edge (it takes only the middle third of the image in width and height), a few thin simple ornaments beside it, the rest a plain simple background pattern, nothing touching the top, bottom, left or right edges`, boxAsp(boxes.luneta, 0.35)]] as ['luneta', string, string, number][])
                : []),
              // rifles de precisão: o CARREGADOR com adesivos do tema espalhados (é lugar de detalhe, não de arte)
              ...(STICKERS && roles.includes('secundario') && boxes.carregador
                ? ([['adesivo', 'adesivo do carregador', c.mainSubject ? c.elements[0] || c.mainSubject : c.elements[0] || themeTxt, 1]] as ['adesivo', string, string, number][])
                : []),
              // punho decorado (rifles de precisão): um arabesco fino, como couro trabalhado
              ...(GRIP_DECOR && roles.includes('secundario') ? ([['arabesco', 'arabesco do punho', 'damask', 1]] as ['arabesco', string, string, number][]) : [])
            ]
            const got: Partial<Record<string, Rgba>> = {}
            for (let j = 0; j < jobs.length; j++) {
              const [key, label, what, asp] = jobs[j]
              set('texture', 'run', `a IA está pintando o ${label} (${j + 1} de ${jobs.length}; no seu PC cada uma leva 1 a 2 minutos)…`)
              try {
                // guarda-mão: sem o tema do pedido (que traz a criatura) e com as criaturas na lista do que evitar
                const plain = key === 'guarda' || key === 'cena' || key === 'luneta' || key === 'padrao' || key === 'arabesco' || (key === 'carregador' && roles.includes('secundario'))
                // luneta e carregador dos rifles de precisão: arte SIMPLES (pouco detalhe), no fundo escuro da skin
                const simple = roles.includes('secundario') && (key === 'luneta' || key === 'carregador')
                // padrão: motivo pequeno espaçado num fundo escuro da paleta, sem emenda (o Forge repete em ladrilho)
                const prompt = key === 'adesivo'
                  ? `A single small cute ${what} sticker, flat vector illustration, bold colors (${colorWords([...pal])}), thick white outline around it, centered, on a plain pure white background. No text, no letters, no logo, no watermark, no frame, no border.`
                  : simple
                  ? `Illustration: ${what}, on a plain dark ${colorWords([paletteHexes(ap)[2] ?? paletteHexes(ap)[0]])} background. Colors: ${colorWords([...pal])}. Clean thin ink outlines, flat colors, elegant, low detail, decorative, plenty of empty background. No text, no letters, no logo, no watermark, no frame, no border.`
                  : key === 'arabesco'
                  ? 'Seamless tileable damask filigree arabesque ornament pattern, thin elegant curling vine lines and leaves, dense, single dark line color on a plain light background, flat, engraved leather tooling style. No text, no letters, no logo, no watermark, no frame, no border.'
                  : key === 'padrao'
                  ? `A single small simple ornamental emblem of ${what}, flat vector icon, solid black silhouette, centered with lots of empty space around it, on a plain pure white background. Clean elegant shape, minimal detail. No text, no letters, no logo, no watermark, no frame, no border.`
                  : key === 'chao'
                  ? `Illustration: ${what}. ${style.replace(horizon, '')}`
                  : plain ? `Illustration: ${what}. ${style.replace(`Theme: ${themeTxt}.`, `Background motifs inspired by: ${themeTxt}.`)}` : `Illustration: ${what}. ${style}`
                // arte do corpo da arma comprida no gerador do PC: a Forja desenha o ESBOÇO com cada coisa no lugar
                // (calculado da arma) e a IA termina a pintura a partir dele — as posições não dependem da sorte
                const sketchFlower = /rose|flower|lotus|lily|blossom|tulip|orchid|bloom|tree|plant/i.test(c.mainSubject || subj.corpo)
                const sketch =
                  SKETCH_BODY && key === 'corpo' && longBody && !SPLIT_BODY && !CONTINUE_BODY && bodyBox && st.image.inpaint && !st.image.paid
                    ? await bodySketch(asp, {
                        horizon: (() => {
                          const bt = bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).top
                          const b1 = stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax)
                          if (slideOnly) return 0.68
                          return Math.max(0.18, Math.min(0.6, (b1 - bt) / Math.max(1e-6, bodyBox.v1 - bt) - 0.04))
                        })(),
                        // o cenário começa abaixo do trecho escondido atrás da culatra
                        sceneTop:
                          bandTop > 0
                            ? 0.03
                            : (() => {
                                const b1 = stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax)
                                return ((b1 - bodyBox.v0) * HIDDEN_TOP) / Math.max(1e-6, bodyBox.v1 - bodyBox.v0) + 0.03
                              })(),
                        sceneX: slideOnly && silencerU ? (silencerU.slideMid - bodyBox.u0) / Math.max(1e-6, bodyBox.u1 - bodyBox.u0) : magX(bodyBox),
                        towers: /castle|tower|city|cathedral|church|palace|fortress|temple|ruin|kingdom|village|building/i.test(`${subj.coronha} ${themeTxt}`),
                        // pistola com silenciador: o tema grande no silenciador (o maior trecho liso e comprido)
                        // no ferrolho/silenciador (faixa baixa) o tema vai grande e no meio da altura
                        ...(slideOnly ? { subjectY: 0.5, subjectR: 0.4 } : {}),
                        subjectX: slideOnly && silencerU ? (silencerU.mid - bodyBox.u0) / Math.max(1e-6, bodyBox.u1 - bodyBox.u0) : atMax ? 0.15 : 0.85,
                        flower: sketchFlower,
                        moon: /moon|night|lua|noite/i.test(`${subj.coronha} ${themeTxt}`),
                        ap,
                        trueAsp: rawAsp({ ...bodyBox, v0: bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).top })
                      })
                    : undefined
                // com esboço as posições vêm dele: sem o pedido de "topo vazio", que brigava com o esboço
                const bytes = await window.forja.ai.image(sketch ? prompt.replace(place, '') : prompt, 1024, asp, key === 'adesivo' ? 'text, letters, watermark, multiple objects, background details, scenery, shadow' : key === 'padrao' ? 'text, letters, watermark, frame, border, pattern, multiple objects, background details, gradient, shading' : plain ? `${GUARD_AVOID}, ${WEAK_AVOID}` : longBody && SPLIT_BODY && key === 'corpo' ? `castle, building, tower, church, landscape, scenery, background details, cropped, cut off, ${WEAK_AVOID}` : WEAK_AVOID, sketch)
                let d = await pngToImageData(bytes)
                // a IA às vezes devolve a arte em preto e branco (lápis/gravura): pede de novo, uma vez, em cores
                if ((key === 'corpo' || key === 'chao' || key === 'coronha' || key === 'guarda') && meanSaturation(d.data) < 0.12) {
                  const again = await window.forja.ai.image(`(full color painting, vivid saturated colors:1.3), not monochrome, not grayscale, not a pencil sketch. ${prompt}`, 1024, asp, `monochrome, grayscale, black and white, pencil sketch, engraving, ${WEAK_AVOID}`, sketch).catch(() => null)
                  if (again) {
                    const d2 = await pngToImageData(again)
                    if (meanSaturation(d2.data) > meanSaturation(d.data)) d = d2
                  }
                }
                got[key] = gentleLevels({ width: d.width, height: d.height, data: new Uint8Array(d.data.buffer) })
                // arma comprida (arte única do corpo): o tema tem de ficar no lado de TRÁS (coronha). O gerador não
                // obedece esquerda/direita com segurança: se a parte que mais chama atenção caiu na frente, espelha
                // tema que não entra no esboço (criatura): confere o lado dele e espelha se caiu na frente
                if (key === 'corpo' && sketch && !sketchFlower) {
                  const side = salientSide(got.corpo!)
                  if (atMax ? side > 0.55 : side < 0.45) got.corpo = mirrorX(got.corpo!)
                }
                // (com o esboço as posições já vêm certas: nada de espelhar nem reenquadrar)
                if (key === 'corpo' && longBody && !SPLIT_BODY && !sketch) {
                  const side = salientSide(got.corpo!)
                  const wantLeft = atMax
                  if (wantLeft ? side > 0.55 : side < 0.45) got.corpo = mirrorX(got.corpo!)
                  // o CENÁRIO (castelo) tem de ficar na ponta da frente, em cima do carregador — o pedido sozinho
                  // não garante: a Forja acha as torres na imagem e, se caíram no meio (no buraco), pede de novo uma
                  // vez e fica com a que deixou o castelo mais perto da frente
                  const target = magX(bodyBox)
                  const fromFront = (img: Rgba) => Math.abs(towerSide(img) - target)
                  if (fromFront(got.corpo!) > 0.12) {
                    set('texture', 'run', 'o castelo caiu longe do carregador: a IA está pintando o corpo de novo…')
                    const again = await window.forja.ai.image(prompt, 1024, asp, WEAK_AVOID).catch(() => null)
                    if (again) {
                      const d2 = await pngToImageData(again)
                      let img2 = gentleLevels({ width: d2.width, height: d2.height, data: new Uint8Array(d2.data.buffer) })
                      const side2 = salientSide(img2)
                      if (wantLeft ? side2 > 0.55 : side2 < 0.45) img2 = mirrorX(img2)
                      if (fromFront(img2) < fromFront(got.corpo!)) got.corpo = img2
                    }
                  }
                  // o que ainda faltar: aproxima um pouco a imagem (até 30%) e escolhe o enquadramento que põe o
                  // castelo em cima do carregador, mantendo o horizonte na mesma altura
                  if (bodyBox) got.corpo = shiftToward(got.corpo!, towerSide(got.corpo!), target, CONTINUE_BODY ? 0.9 : bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).horizon)
                  // a arte foi feita só para a FAIXA da coronha (o castelo inteiro, em cima do carregador); o gerador
                  // do PC CONTINUA a mesma imagem para baixo, pelo punho — um desenho só, sem emenda
                  if (CONTINUE_BODY && bodyBox && st.image.inpaint) {
                    const bt = bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax, boxes.carregador).top
                    const b1 = stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bodyBox, atMax)
                    set('texture', 'run', 'a IA está continuando a arte do corpo para baixo, pelo punho…')
                    const ext = await extendDown(got.corpo!, (bodyBox.v1 - bt) / Math.max(1e-6, b1 - bt), `${prompt.replace(/the whole castle visible[^,]*,|the ground line near the bottom of the image,/g, '')} The lower part continues the same scene: a close foreground of ${c.elements.slice(0, 2).join(' and ') || 'flowers'} and thorny vines on the ground.`).catch(() => null)
                    if (ext) {
                      got.corpo = ext
                      bodyExtended = true
                    }
                  }
                }
              } catch (e) {
                // sem a arte principal a skin saía só com o grafismo ("porcaria", nas palavras dele): para e avisa
                if (key === 'corpo') throw new Error(`A IA de imagem do seu PC não respondeu (${errorText(e)}). A skin não foi criada, para não sair sem arte. Tente de novo; se repetir, feche e abra a Forja (ou reinicie o PC).`)
              }
            }
            // corpo comprido: o tema inteiro no meio do cenário, no formato da peça
            if (longBody && got.corpo && got.cena && bodyBox) {
              longArt = { subject: got.corpo, scene: got.cena }
              // (a prévia das rodadas mostra os dois juntos; a montagem põe o tema no maior painel)
              got.corpo = widenWithScene(got.corpo, got.cena, rawAsp(bodyBox))
            }
            if (got.corpo) {
              partArt = { corpo: got.corpo, carregador: got.carregador ?? null, coronha: got.coronha ?? null, guarda: got.guarda ?? null, luneta: got.luneta ?? null, padrao: got.padrao ?? null, arabesco: got.arabesco ?? null, adesivo: got.adesivo ?? null, chao: got.chao ?? null }
              aiMain = got.corpo
              chosenRef.current = { ...best, kind: 'ia', secondary: null }
              const thumb = (img: Rgba) => {
                const cv = document.createElement('canvas')
                cv.width = img.width
                cv.height = img.height
                cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
                return cv.toDataURL('image/jpeg', 0.8)
              }
              setRounds(jobs.filter(([k]) => got[k]).map(([k, label]) => ({ url: thumb(got[k]!), score: 0, note: label, chosen: true })))
              setOptions([])
              set('texture', 'ok', `uma ilustração para cada peça: ${jobs.filter(([k]) => got[k]).map(([, l]) => l).join(', ')}`)
            }
          } else if (aiArtMode) {
            // o tema principal olha para a boca do cano (lado da imagem conforme o modelo)
            let prompt = `${artPrompt(c, ap ? paletteHexes(artPalette(best.palette)) : pal, c.themeEn || [...themes, custom].filter(Boolean).join(', '))}${c.mainSubject ? ` Main subject: ${c.mainSubject}, large and clearly visible.` : ''} The main subject faces and moves toward the ${atMax ? 'right' : 'left'} edge of the image.`
            let top: { art: Rgba; total: number; url: string } | null = null
            const made: {
              url: string
              score: number
              note: string
              art: Rgba
            }[] = []
            for (let round = 1; round <= 3; round++) {
              set('texture', 'run', `rodada ${round}: a IA está pintando a arte (até 1 minuto nos serviços grátis)…`)
              let bytes: Uint8Array
              try {
                bytes = await window.forja.ai.image(prompt, 1024, Math.max(0.3, Math.min(0.6, aspect)), WEAK_AVOID)
              } catch (e) {
                // serviço de imagem fora do ar: na 1ª rodada para e avisa (sem arte a skin não presta); depois, fica
                // com a melhor rodada que já veio
                if (round === 1) throw new Error(`A IA de imagem do seu PC não respondeu (${errorText(e)}). A skin não foi criada, para não sair sem arte. Tente de novo; se repetir, feche e abra a Forja (ou reinicie o PC).`)
                break
              }
              const d = await pngToImageData(bytes)
              const raw = {
                width: d.width,
                height: d.height,
                data: new Uint8Array(d.data.buffer)
              }
              // a marca da Pollinations grátis fica no canto de baixo: corta a borda; níveis suaves (não estoura a cor)
              const art = gentleLevels(st.image.label === 'Pollinations' ? cropBorder(raw, 0.07) : raw)
              const m = designScore(art)
              const cvs = document.createElement('canvas')
              cvs.width = art.width
              cvs.height = art.height
              cvs.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(art.data), art.width, art.height), 0, 0)
              set('texture', 'run', `rodada ${round}: a IA está revisando a arte…`)
              let rv = {
                score: m.score / 10,
                problems: [] as string[],
                improvedPrompt: ''
              }
              try {
                const r = await window.forja.ai.review(
                  await canvasToPng(cvs),
                  `Tema: ${[...themes, custom].filter(Boolean).join(', ') || c.title}. Conceito: ${c.description.slice(0, 300)}. Pedido usado: ${prompt.slice(0, 600)}. Medidas da Forja: ${m.hues} matizes marcantes, contraste ${m.contrast.toFixed(2)}, detalhe ${m.detail.toFixed(2)}, nota técnica ${m.score}/100. Rodada ${round} de 3.`
                )
                rv = parseReview(r.content)
              } catch {
                /* sem revisão: fica a nota técnica */
              }
              const total = Math.round(m.score * 0.4 + rv.score * 6)
              const note = `rodada ${round}: nota ${total}${rv.problems.length ? ` — ${rv.problems.slice(0, 2).join('; ')}` : ''}`
              made.push({
                url: cvs.toDataURL('image/jpeg', 0.8),
                score: total,
                note,
                art
              })
              setRounds(
                made.map((x) => ({
                  url: x.url,
                  score: x.score,
                  note: x.note,
                  chosen: false
                }))
              )
              if (!top || total > top.total) top = { art, total, url: made[made.length - 1].url }
              if (total >= 80) break
              prompt = rv.improvedPrompt || `${prompt} Brighter glowing focal subject, stronger contrast, more vivid colors, richer detail.`
            }
            if (top) {
              aiMain = top.art
              // a avaliação vale para o que foi usado: a arte da IA (e a paleta), não o grafismo
              chosenRef.current = { ...best, kind: 'ia', secondary: null }
              const chosenUrl = top.url
              setRounds(
                made.map((x) => ({
                  url: x.url,
                  score: x.score,
                  note: x.note,
                  chosen: x.url === chosenUrl
                }))
              )
              setOptions([])
              set('texture', 'ok', `${made.length} rodada(s) de gerar → revisar → melhorar · escolhida a de nota ${top.total}`)
            }
          }
          // o centro da arte (o tema) vai no maior painel plano, longe das pontas da arma
          // o desenho principal nunca em cima da borracha, da luneta ou das peças do segundo visual
          const focus = motifSpots(body, tris, parts, 1, new Set(roles.flatMap((r, p) => (r === 'empunhadura' || r === 'luneta' || r === 'secundario' || r === 'lente' ? [p] : []))))[0]
          const focusU = Math.min(0.85, Math.max(0.15, focus ? focus.cu : 0.5))
          // a arte fica do tamanho do painel: o tema cabe inteiro nele e o resto da imagem continua em volta
          const focusV = focus ? focus.cv : 0.5
          const artH = Math.min(1.1, Math.max(0.45, (focus ? focus.side : 0.6) * 1.8))
          // tema da arma comprida: do tamanho da faixa (inteiro dentro dela) e na posição em que o MIOLO
          // dele cai em painel inteiro (a cabeça não fica no buraco da coronha)
          const subjH = longArt && longBand ? Math.min(longBand.h * H, (longBand.w * W * longArt.subject.height) / longArt.subject.width) : focus ? focus.side * H * 1.45 : 0
          const subjAt =
            longArt && longBand
              ? motifPlace(body, tris, parts, (subjH * longArt.subject.width) / longArt.subject.height / W, subjH / H, longBand.cu, longBand.cv, new Set(roles.flatMap((r, p) => (r === 'empunhadura' || r === 'luneta' || r === 'secundario' || r === 'lente' ? [p] : []))), subjAvoid)
              : { cu: focus?.cu ?? 0.5, cv: focus?.cv ?? 0.5 }
          const full = aiMain
            ? {
                // ilustração por peça: a do corpo cobre a caixa do corpo inteira
                // o carregador continua a arte do corpo (a mesma imagem cobre os dois: sem corte na emenda)
                main:
                  longArt && boxes.principal && (longBand || focus)
                    ? // fundo: o cenário colorido, mais escuro (não briga com o tema); o tema inteiro no maior
                      // painel plano da coronha, do tamanho dele — menor e bem visível
                      placeSubject(
                        coverBox(quietScene(longArt.scene, [ap.deep[0], ap.deep[1], ap.deep[2]], 0.2), W, H, unionBox(artBoxes.principal ?? boxes.principal, artBoxes.carregador)),
                        longArt.subject,
                        subjAt.cu * W,
                        subjAt.cv * H,
                        subjH,
                        // tira só o fundo da ilustração (o que encosta na borda): o tema fica direto sobre o cenário,
                        // sem o "quadro" de outra cor (se o recorte não servir, a ilustração entra inteira)
                        'border'
                      )
                    : partArt && boxes.principal
                      ? !SPLIT_BODY && (() => { const bb = unionBox(boxes.principal!, boxes.carregador); return ((bb.v1 - bb.v0) * H) / Math.max(1e-6, (bb.u1 - bb.u0) * W) < 0.5 })()
                        ? // arma comprida: UMA arte só do alto visível da coronha até o pé do punho, com o horizonte
                          // pedido na altura da faixa principal (o castelo fica em cima do carregador)
                          ((bx) =>
                            bodyExtended || !CONTINUE_BODY
                              ? coverBand(partArt.corpo, W, H, bx, bx.v1, (bodyBand(body, tris, (t) => roleOfTri[t] === 'principal', bx, atMax).top - bx.v0) / Math.max(1e-6, bx.v1 - bx.v0))
                              : // sem o gerador do PC: a arte na faixa e o chão continuado embaixo
                                coverBand(partArt.corpo, W, H, bx, stockBandBottom(body, tris, (t) => roleOfTri[t] === 'principal', bx, atMax), bandTop))(unionBox(boxes.principal, boxes.carregador))
                        : coverBox(partArt.corpo, W, H, unionBox(artBoxes.principal ?? boxes.principal, artBoxes.carregador))
                      : placeArt(aiMain, W, H, focusU, focusV, artH),
                second: null
              }
            : draw(best, W, H)
          // tinta com mescla: degradê nas bordas, luz e manchas leves (a arte da IA já vem pintada: só um toque)
          const graphic = mix && !partArt ? richPaint(full.main, seed, aiMain ? 0.25 : 0.65) : full.main
          // COMPOSIÇÃO POR PEÇA (como as skins lançadas): cada peça com o seu papel — ilustração no corpo e
          // no carregador, desenho próprio no guarda-mão, outro material na coronha, empunhadura escura,
          // cano em metal escuro e peças pequenas no metal de destaque (dourado ou prata)
          const grips = darkGrip ? new Set(roles.flatMap((r, p) => (r === 'empunhadura' ? [p] : []))) : new Set<number>()
          if (darkGrip && !byPart) for (const g of gripParts(body, tris, parts)) grips.add(g)
          const metal = gunmetal(apHex)
          // peças pequenas: a cor que encaixa na skin (destaque da paleta, aço ou a cor original da arma)
          const tone: DetailTone = detailPick === 'auto' ? (partArt ? 'destaque' : pickDetailTone(pal, ap.base)) : detailPick
          // skin ilustrada: peças pequenas em ouro (como nas lançadas); senão, a cor que encaixa na paleta
          // skin ilustrada: metal num tom da própria arte que contrasta com ela (peças destacadas)
          const gold = partArt && detailPick === 'auto' ? contrastMetal(graphic) : detailColor(tone, ap.accent, metal)
          const rgba = (c: number[]): [number, number, number, number] => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), 255]
          const steel = byPart && tone !== 'original' ? rgba(gold) : rgba([metal[0] * 1.7, metal[1] * 1.7, metal[2] * 1.7])
          const keepOriginal = byPart && tone === 'original' && !!original
          const inkDark = rgba([ap.ink[0] * 1.6 + 6, ap.ink[1] * 1.6 + 6, ap.ink[2] * 1.6 + 6])
          // skin ilustrada: o PLANO DE METAIS (o mesmo do "Destacar metais", com os ajustes finos de cada arma):
          // metal de destaque, cano na segunda cor, empunhadura de borracha e peças que seguem a arte
          const plan = byPart && partArt && tone !== 'original' ? metalPlan(body, tris, parts, weaponId, roles) : null
          // sem ilustração: mecanismo em destaque e a frente da arma no metal da skin
          const mech = plan ? plan.highlight : byPart && tone !== 'original' ? mechanismParts(body, tris, parts) : new Set<number>()
          if (!plan && byPart && partArt) for (const p of smallPanelParts(parts)) mech.add(p)
          const front = plan ? plan.front : byPart ? frontParts(body, tris, parts) : { all: new Set<number>(), long: new Set<number>() }
          if (plan) for (const p of plan.rubber) grips.add(p)
          const skinMetal = rgba([ap.deep[0] * 0.6 + metal[0] * 0.4 + 30, ap.deep[1] * 0.6 + metal[1] * 0.4 + 30, ap.deep[2] * 0.6 + metal[2] * 0.4 + 30])
          // cano: na skin ilustrada, metal no tom da arte (segunda cor); senão, o metal da skin mais escuro
          const skinMetalDark = partArt ? rgba(toneMetal(graphic)) : rgba([skinMetal[0] * 0.55, skinMetal[1] * 0.55, skinMetal[2] * 0.55])
          // rifles de precisão: o CANO leva o segundo visual (padrão do tema), como nas AWPs lançadas
          const secBarrel = !!plan && roles.includes('secundario')
          // tons dos metais do ferrolho: claro (o destaque puxado para o branco) e escuro (a base do segundo visual)
          const lightTone = rgba([steel[0] + (245 - steel[0]) * 0.55, steel[1] + (242 - steel[1]) * 0.55, steel[2] + (235 - steel[2]) * 0.55])
          const darkTone = rgba([ap.deep[0] * 0.55, ap.deep[1] * 0.55, ap.deep[2] * 0.55])
          // PUNHO decorado (ref. AWP Queen's Gambit — só onde fica): o padrão do tema pequeno num tom abaixo do
          // corpo (motivo mais escuro, como couro trabalhado), friso claro por dentro da borda e a ponteira
          // de baixo no metal de destaque
          if (gripMask && partArt) {
            const mb = [0, 0, 0]
            let nb = 0
            for (let i = 0; i < gripMask.weight.length; i += 7)
              if (gripMask.weight[i] > 200) {
                for (let k = 0; k < 3; k++) mb[k] += graphic.data[i * 4 + k]
                nb++
              }
            const avg = nb ? mb.map((v) => v / nb) : [ap.base[0], ap.base[1], ap.base[2]]
            const base: [number, number, number] = [avg[0] * 0.7 + ap.deep[0] * 0.15, avg[1] * 0.7 + ap.deep[1] * 0.15, avg[2] * 0.7 + ap.deep[2] * 0.15]
            const motif: [number, number, number] = [base[0] * 0.42, base[1] * 0.42, base[2] * 0.42]
            // o arabesco próprio do punho (couro trabalhado); sem ele, o padrão do segundo visual
            const src = partArt.arabesco ?? partArt.padrao
            const pat = src ? repeatMotif(duotone(src, base, motif, 0.45), W, H, Math.round(W * (partArt.arabesco ? 0.07 : 0.09))) : { width: W, height: H, data: new Uint8Array(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : Math.round(base[i % 4]))) }
            paintGrip(graphic, gripMask, pat, [lightTone[0], lightTone[1], lightTone[2]])
          }
          // luneta lisa: cor principal da arte do corpo (tom escuro) e a borda da campânula na cor de destaque
          const scopeTones = SIMPLE_SCOPE && partArt && roles.includes('luneta') ? artTones(partArt.corpo) : null
          const lipTris = scopeTones ? scopeLip(body, tris, parts.partOfTri, (t) => roleOfTri[t] === 'luneta') : null
          // pistola com arte só no ferrolho (USP-S): armação e punho escuros (polímero de fábrica), com o painel do
          // punho em linhas diagonais finas (ref. das lançadas — só o desenho do punho, sem emblema)
          // cinza-escuro neutro (com 12% da cor da arte a armação ficava marrom)
          const frameTone = rgba([44 + (ap.deep[0] - 44) * 0.04, 44 + (ap.deep[1] - 44) * 0.04, 46 + (ap.deep[2] - 46) * 0.04])
          const frameArt: Rgba | null = (() => {
            if (!slideOnly) return null
            const pf = projectionFrame(body, tris)
            const la = pf.lengthAxis
            const len = Math.max(1e-6, pf.max[la] - pf.min[la])
            const hgt = Math.max(1e-6, pf.max[1] - pf.min[1])
            const ps = body.positions
            const cen = (t: number, k: number) => (ps[tris[t * 3] * 3 + k] + ps[tris[t * 3 + 1] * 3 + k] + ps[tris[t * 3 + 2] * 3 + k]) / 3
            let v0 = 1
            let v1 = 0
            for (let t = 0; t < tris.length / 3; t++)
              if (roleOfTri[t] === 'empunhadura') {
                const v = 1 - (cen(t, 1) - pf.min[1]) / hgt
                v0 = Math.min(v0, v)
                v1 = Math.max(v1, v)
              }
            // o punho: o trecho da armação que desce mais
            let g0 = 1
            let g1 = 0
            const low = v0 + (v1 - v0) * 0.6
            for (let t = 0; t < tris.length / 3; t++)
              if (roleOfTri[t] === 'empunhadura' && 1 - (cen(t, 1) - pf.min[1]) / hgt > low) {
                const u = (cen(t, la) - pf.min[la]) / len
                g0 = Math.min(g0, u)
                g1 = Math.max(g1, u)
              }
            const img = { width: W, height: H, data: new Uint8Array(W * H * 4) }
            const line = [frameTone[0] + 34, frameTone[1] + 34, frameTone[2] + 34]
            const pad = (g1 - g0) * 0.12
            const x0 = Math.round((g0 + pad) * W)
            const x1 = Math.round((g1 - pad) * W)
            const y0 = Math.round((v0 + (v1 - v0) * 0.4) * H)
            const y1 = Math.round((v1 - (v1 - v0) * 0.08) * H)
            // linhas marcadas e espaçadas (finas e juntas pareciam só uma textura)
            const step = Math.max(10, Math.round(W * 0.013))
            for (let y = 0; y < H; y++)
              for (let x = 0; x < W; x++) {
                const q = (y * W + x) * 4
                const on = g1 > g0 && x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x + y) % step < Math.max(3, Math.round(step * 0.28))
                const c = on ? line : frameTone
                img.data[q] = c[0]
                img.data[q + 1] = c[1]
                img.data[q + 2] = c[2]
                img.data[q + 3] = 255
              }
            return img
          })()
          const treat = (t: number): [number, number, number, number] | null => {
            const p = parts.partOfTri[t]
            if (secBarrel && front.long.has(p)) return null
            // rifles de precisão: lentes em vidro escuro; metais do ferrolho divididos em tom claro e escuro
            if (plan?.lens.has(p)) return [12, 15, 22, 255]
            if (innerWall[t]) return wallArt ? [wallCol[t * 3], wallCol[t * 3 + 1], wallCol[t * 3 + 2], 255] : darkTone
            if (plan?.light.has(p)) return lightTone
            if (plan?.dark.has(p)) return darkTone
            if (plan?.frame.has(p)) return frameTone
            if (scopeTones && roleOfTri[t] === 'luneta') return rgba(lipTris?.[t] ? scopeTones.accent : scopeTones.main)
            // ajuste fino da arma: esta peça segue a arte (ex.: ranhuras do ferrolho da Glock)
            if (plan?.art.has(p)) return null
            // frente: cano na segunda cor de metal; massa de mira, bloco de gás e vareta no metal de destaque
            if (front.all.has(p)) return front.long.has(p) ? skinMetalDark : partArt ? steel : skinMetal
            if (mech.has(p)) return steel
            if (parts.kinds[p] === 'metal') return rgba(metal)
            if (parts.kinds[p] === 'detalhe') return keepOriginal ? [0, 0, 0, 0] : steel
            // skin ilustrada: a empunhadura vira borracha depois (com um fantasma da arte por baixo)
            if (grips.has(p)) return partArt ? null : inkDark
            return null
          }
          // veios da coronha: no metal (paleta sóbria) ou na cor de destaque da paleta
          const stockArt0 = byPart ? veinMaterial(W, H, [ap.ink[0] * 1.8 + 22, ap.ink[1] * 1.8 + 22, ap.ink[2] * 1.8 + 24], tone === 'metal' ? gold : ap.accent, seed + 7) : null
          const guardArt0 = byPart ? branchMotif(W, H, ap.light, ap.ink, ap.deep, seed + 11) : null
          const stockArt = stockArt0 && mix ? richPaint(stockArt0, seed + 7, 0.45) : stockArt0
          const guardArt = guardArt0 && mix ? richPaint(guardArt0, seed + 11, 0.45) : guardArt0
          // ilustrações da IA por peça (quando houver): cada uma cobre a caixa da sua peça
          const fit = (img: Rgba | null | undefined, r: PartRole) => {
            const b = artBoxes[r]
            if (!img || !b) return null
            // a arte da IA já vem pintada: vai como está (a mescla por cima borrava o desenho)
            return coverBox(img, W, H, b)
          }
          // rifles de precisão: o carregador NEUTRO — a arte do corpo naquele trecho, bem desfocada e um pouco
          // escurecida (não disputa com a arte do corpo); nas outras armas, a ilustração dele
          const magArt =
            roles.includes('secundario') && partArt
              ? partArt.adesivo && boxes.carregador
                ? scatterStickers(partArt.adesivo, W, H, boxes.carregador, [darkTone[0], darkTone[1], darkTone[2]], seed + 5)
                : // só a cor escura da skin (sem adesivos e sem arte)
                  { width: W, height: H, data: new Uint8Array(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : darkTone[i % 4])) }
              : partArt?.carregador
                ? fit(partArt.carregador, 'carregador')
                : null
          // paredes de dentro do buraco da coronha: cor lisa (a arte do lado ficava esticada ali)
          const innerWall = new Uint8Array(tris.length / 3)
          // cor de cada parede: a arte daquele mesmo ponto, suavizada (a parede lisa parecia "sem arte"; a
          // arte projetada direto ali esticava)
          const wallCol = new Uint8Array((tris.length / 3) * 3)
          const wallArt = stockHole ? neutralBlur(graphic, Math.max(2, Math.round(W * 0.008)), [darkTone[0], darkTone[1], darkTone[2]], 0.15) : null
          if (stockHole) {
            const pf = projectionFrame(body, tris)
            const la = pf.lengthAxis
            const sa = pf.sideAxis
            const len = Math.max(1e-6, pf.max[la] - pf.min[la])
            const hgt = Math.max(1e-6, pf.max[1] - pf.min[1])
            const ps = body.positions
            for (let t = 0; t < tris.length / 3; t++) {
              if (roleOfTri[t] !== 'principal') continue
              const a = tris[t * 3] * 3
              const b = tris[t * 3 + 1] * 3
              const c2 = tris[t * 3 + 2] * 3
              const u = [ps[b] - ps[a], ps[b + 1] - ps[a + 1], ps[b + 2] - ps[a + 2]]
              const v = [ps[c2] - ps[a], ps[c2 + 1] - ps[a + 1], ps[c2 + 2] - ps[a + 2]]
              const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
              const nl = Math.hypot(n[0], n[1], n[2]) || 1
              if (Math.abs(n[sa]) / nl > 0.6) continue
              const cx = Math.floor((((ps[a + la] + ps[b + la] + ps[c2 + la]) / 3 - pf.min[la]) / len) * W)
              const cy = Math.floor((1 - ((ps[a + 1] + ps[b + 1] + ps[c2 + 1]) / 3 - pf.min[1]) / hgt) * H)
              // parede do buraco, ou o FUNDO da coronha (face virada para baixo): a dobra da arte ali ficava
              // borrada e espelhada; vai a cor da arte daquele ponto, suavizada
              // (pela normal dos vértices, que aponta para fora — a ordem dos triângulos não é confiável)
              const vn = body.normals
              const ny = vn ? (vn[a + 1] + vn[b + 1] + vn[c2 + 1]) / Math.max(1e-6, Math.hypot(vn[a] + vn[b] + vn[c2], vn[a + 1] + vn[b + 1] + vn[c2 + 1], vn[a + 2] + vn[b + 2] + vn[c2 + 2])) : 0
              const down = ny < -0.6
              if (cx >= 0 && cy >= 0 && cx < W && cy < H && (stockHole.hole[cy * W + cx] || down)) {
                innerWall[t] = 1
                const q = (cy * W + cx) * 4
                if (wallArt) wallCol.set([wallArt.data[q], wallArt.data[q + 1], wallArt.data[q + 2]], t * 3)
              }
            }
          }
          const stockAi = partArt ? fit(partArt.coronha, 'coronha') : null
          const guardAi = partArt ? fit(partArt.guarda, 'guarda') : null
          // luneta: a arte própria dela (sem ela, o desenho do guarda-mão da Forja)
          // a luneta leva o MESMO segundo visual simples do carregador e do cano (pedido: menos detalhe nela)
          // o tubo inteiro com a arte até em cima (elemento principal no centro; perto do topo só desenho simples)
          const scopeArt0 = partArt?.luneta && boxes.luneta ? fit(partArt.luneta, 'luneta') : null
          // segundo visual: o padrão do tema repetido; sem ele, a cor escura da paleta lisa
          const secArt = partArt?.padrao
            ? // duas cores: fundo escuro liso e o motivo no metal de destaque, maior e espaçado
              // um emblema do tema repetido em fileiras alternadas, bem espaçado, sobre a cor escura (como a
              // flor-de-lis das AWPs lançadas): o padrão inteiro gerado pela IA virava uma textura de pontinhos
              emblemPattern(partArt.padrao, W, H, Math.round(W * 0.035), [darkTone[0], darkTone[1], darkTone[2]], [steel[0], steel[1], steel[2]])
            : { width: W, height: H, data: new Uint8Array(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : Math.round(ap.deep[i % 4] * 0.55))) }
          // topo e base do tubo da luneta no padrão simples (lá os dois lados se encontram espelhados)
          const scopeArt = scopeArt0 && boxes.luneta ? fadeEdgesTo(scopeArt0, secArt, artBoxes.luneta ?? boxes.luneta, 0.3, 0.18) : null
          const designOf = (t: number) => {
            const r = roles[parts.partOfTri[t]]
            const rt = roleOfTri[t]
            if (frameArt && rt === 'empunhadura') return frameArt
            if (rt === 'luneta') return scopeArt ?? secArt
            if (rt === 'secundario' || (secBarrel && front.long.has(parts.partOfTri[t]))) return secArt
            if (rt === 'carregador') return magArt ?? (secBarrel ? secArt : null)
            return r === 'coronha' ? (stockAi ?? stockArt) : r === 'guarda' ? (guardAi ?? guardArt) : null
          }
          // sem sombra pintada: a regra oficial (art.no_baked_effects) pede para não pôr oclusão na textura —
          // o jogo aplica a da arma por cima. (Antes a Forja escurecia as frestas aqui.)
          const shade = (img: Rgba) => img
          void ao
          void cavity
          if (full.second && !byPart) {
            // segundo visual nas peças de baixo (carregador, empunhadura)
            const lower = lowerParts(body, tris, parts)
            const a = projectDesign(body, tris, size, graphic, 12, (t) => treat(t) ?? (lower.has(parts.partOfTri[t]) ? [0, 0, 0, 0] : null), 0, undefined, undefined, true).image
            const b = projectDesign(body, tris, size, full.second, 12, (t) => (lower.has(parts.partOfTri[t]) && !treat(t) ? null : [0, 0, 0, 0]), 0, undefined, undefined, true).image
            for (let i = 0; i < a.data.length; i += 4) if (b.data[i + 3] > 0) a.data.set(b.data.subarray(i, i + 4), i)
            assembled = shade(a)
          } else {
            // skin ilustrada: em cima, embaixo e nas pontas, a arte puxada para a cor lisa da skin (média
            // da arte do corpo, um pouco mais escura). Sem filete na virada: nas peças curvas e com
            // nervuras (carregador da M4) ele virava riscos claros, com cara de arma ralada.
            let cap: { color: [number, number, number, number] } | undefined
            if (partArt) {
              const m = [0, 0, 0]
              let n = 0
              for (let i = 0; i < graphic.data.length; i += 4 * 37) {
                m[0] += graphic.data[i]
                m[1] += graphic.data[i + 1]
                m[2] += graphic.data[i + 2]
                n++
              }
              cap = { color: [(m[0] / n) * 0.8, (m[1] / n) * 0.8, (m[2] / n) * 0.8, 255] }
            }
            assembled = shade(projectDesign(body, tris, size, graphic, 12, treat, 0, designOf, cap, true).image)
          }
          if (keepOriginal && assembled && original) {
            // peças pequenas com a cor de fábrica: a cor MÉDIA de cada peça na textura original (limpa).
            // Copiar a textura direto trazia os arranhões de fábrica: arma nova parecia toda desgastada.
            const mask = projectDesign(body, tris, size, graphic, 4, (t) => {
              const p = parts.partOfTri[t]
              return parts.kinds[p] === 'detalhe' ? [p & 255, (p >> 8) & 255, 255, 255] : [0, 0, 0, 0]
            }).image
            const sum = new Map<number, number[]>()
            const at = (x: number, y: number) => {
              const ox = Math.min(original.width - 1, Math.floor(((x + 0.5) / size) * original.width))
              const oy = Math.min(original.height - 1, Math.floor(((y + 0.5) / size) * original.height))
              return (oy * original.width + ox) * 4
            }
            for (let y = 0; y < size; y++)
              for (let x = 0; x < size; x++) {
                const o = (y * size + x) * 4
                if (mask.data[o + 3] < 250 || mask.data[o + 2] < 250) continue
                const p = mask.data[o] | (mask.data[o + 1] << 8)
                const q = at(x, y)
                const s = sum.get(p) ?? [0, 0, 0, 0]
                s[0] += original.data[q]
                s[1] += original.data[q + 1]
                s[2] += original.data[q + 2]
                s[3]++
                sum.set(p, s)
              }
            for (let y = 0; y < size; y++)
              for (let x = 0; x < size; x++) {
                const o = (y * size + x) * 4
                if (mask.data[o + 3] < 200 || mask.data[o + 2] < 200) continue
                const s = sum.get(mask.data[o] | (mask.data[o + 1] << 8))
                if (!s || !s[3]) continue
                assembled.data[o] = s[0] / s[3]
                assembled.data[o + 1] = s[1] / s[3]
                assembled.data[o + 2] = s[2] / s[3]
                assembled.data[o + 3] = 255
              }
          }
          if (byPart && partArt && assembled) {
            // empunhadura em BORRACHA à vista: o tom da arte escuro e fosco, pontilhado antiderrapante e
            // só um fantasma do desenho por baixo (combina com a skin sem parecer pintura)
            const gripSet = plan ? new Set(plan.rubber) : new Set(roles.flatMap((r, p) => (r === 'empunhadura' ? [p] : [])))
            if (!plan) for (const g of grips) gripSet.add(g)
            if (gripSet.size) {
              // modelo aprovado: quadriculado em quase todo o lado, moldura lisa fina, borracha grafite e a
              // base (sapata) no metal de destaque da skin
              const gs = gripSurface(body, tris, parts.partOfTri, gripSet, size, size, plan ? plan.gripBase : true)
              const rt = rubberTone(graphic)
              const accent: [number, number, number] = [steel[0], steel[1], steel[2]]
              const d = assembled.data
              gripRough = new Uint8Array(size * size)
              for (let p = 0; p < gs.flag.length; p++) {
                if (!gs.flag[p]) continue
                const i = p * 4
                const base: [number, number, number] = [0, 1, 2].map((k) => d[i + k] * RUBBER_ART + rt[k] * (1 - RUBBER_ART)) as [number, number, number]
                const px = gripPixel(gs, p, size, base, accent)!
                d[i] = px[0]
                d[i + 1] = px[1]
                d[i + 2] = px[2]
                d[i + 3] = 255
                gripRough[p] = px[4]
              }
              grip = gs
            }
            // metal do carregador: o fundo e uma faixa no meio das costas (como a M4A4 Falak); o resto é arte
            if (plan) {
              const mb = magazineBase(body, tris, (t) => roleOfTri[t] === 'carregador' && treat(t) === null && !grips.has(parts.partOfTri[t]), size, size, atMax)
              const d = assembled.data
              for (let p = 0; p < mb.length; p++) if (mb[p]) d.set(steel, p * 4)
              magBase = mb
            }
          }
          if (materials) {
            // empunhadura sempre em borracha (mesmo com a arte por cima)
            const rubber = byPart ? new Set(roles.flatMap((r, p) => (r === 'empunhadura' ? [p] : []))) : new Set<number>()
            roleCodes = projectDesign(body, tris, size, graphic, 12, (t) => {
              const p = parts.partOfTri[t]
              const r: PartRole = plan?.lens.has(p) ? 'lente' : plan?.light.has(p) || plan?.dark.has(p) ? 'detalhe' : plan?.art.has(p) ? 'principal' : secBarrel && front.long.has(p) ? 'secundario' : front.all.has(p) || mech.has(p) ? 'detalhe' : grips.has(p) || rubber.has(p) ? 'empunhadura' : roles[p]
              return [ROLE_CODE[r], 0, 0, 255]
            }).image
            // base da empunhadura: metal de destaque (brilho e resistência de metal)
            if (grip) for (let p = 0; p < grip.flag.length; p++) if (grip.flag[p] === 2) roleCodes.data[p * 4] = ROLE_CODE.detalhe
            if (magBase) for (let p = 0; p < magBase.length; p++) if (magBase[p]) roleCodes.data[p * 4] = ROLE_CODE.detalhe
            matAccent = tone === 'destaque' || tone === 'metal' ? [gold[0], gold[1], gold[2]] : [ap.accent[0], ap.accent[1], ap.accent[2]]
            matOriginal = keepOriginal
            matIllustrated = !!aiMain
          }
          const nRole = (r: string) => roles.filter((x) => x === r).length
          const roleNote = byPart ? ` · por peça: ${nRole('guarda')} no guarda-mão, ${nRole('coronha')} na coronha, peças pequenas: ${DETAIL_LABELS[tone]}${detailPick === 'auto' ? ' (escolha automática pela paleta)' : ''}` : ''
          const nMetal = parts.kinds.filter((k) => k === 'metal').length
          assembleNote = `arte de lado projetada nos painéis da arma · ${nMetal} peça(s) de cano/haste em metal escuro · sem sombra pintada (o jogo aplica a da arma) · ${variants.length} versões avaliadas · ${aiMain ? 'arte pintada pela IA no painel principal' : `escolhida: visual "${labelOf(best.kind)}"${best.secondary ? ` + "${labelOf(best.secondary)}" nas peças de baixo` : ''} · nota ${thumbs.find((t) => t.v === best)?.score ?? '—'}`}${grips.size ? ' · empunhadura escura' : ''}${roleNote}`
        } catch (e) {
          // sem a arte montada a skin sairia cinza: para aqui em vez de salvar um projeto vazio
          throw new Error(`Não consegui montar a arte na arma (${errorText(e)}). Nada foi salvo; tente de novo.`)
        }
      }
      if (pattern && !assembled && !livery) {
        // serviços grátis sem chave podem pôr uma marca no canto: corta a borda antes de montar
        const raw = {
          width: pattern.width,
          height: pattern.height,
          data: new Uint8Array(pattern.data.buffer.slice(0))
        }
        const clean = st.image.label === 'Pollinations' ? cropBorder(raw, 0.12) : raw
        assembled = tilePattern(clean, size, traits.mapping === 'uv' ? 2 : 1)
        if (traits.color === 'pbnPattern') assembled = toPaintByNumber(assembled)
      }
      set('assemble', 'ok', `${size}×${size} · ${assembleNote || (pattern ? `padrão sem emenda repetido ${traits.mapping === 'uv' ? '2×2' : '1×'}` : '')}`)

      // 5. Cores e acabamento
      current = 'finish'
      set('finish', 'run')
      const spec = styleInfo.spec
      const colors = fourColors(pal)
      if (spec) {
        const wearTypical = (rules.rules.find((r) => r.id === 'wear.range_typical')?.value as { typical?: [number, number] } | undefined)?.typical ?? [0, 0.6]
        engine.setFinish('Acabamento automático', (f) => {
          f.seed = Math.floor(Math.random() * 1001)
          for (let i = 0; i < 4; i++) {
            const p = spec.params.find((x) => x.name === `g_vColor${i}`)
            if (p) f.values[paramKey(p)] = colors[i]
          }
          // arte desenhada no UV: o tamanho da arma não pode reescalar a textura (como os artistas fazem no editor)
          if (livery) {
            const ig = spec.params.find((x) => x.name === 'g_bIgnoreWeaponSizeScale')
            if (ig) f.values[paramKey(ig)] = true
            // posição, rotação e escala da textura fixas (a semente não pode embaralhar a arte)
            for (const p of spec.params) {
              const m = /^g_(?:fl|v)PatternTexCoord(Offset|Rotation|Scale)$/.exec(p.name)
              if (!m) continue
              const fixed = m[1] === 'Scale' ? 1 : 0
              const n = m[1] === 'Offset' ? 2 : 1
              const arr = Array.from({ length: n }, () => fixed)
              f.values[paramKey(p)] = spec.rolled.includes(paramKey(p)) ? { min: arr, max: [...arr] } : arr
            }
          }
          const w = spec.params.find((x) => x.name === 'g_flWearAmount')
          if (w)
            f.values[paramKey(w)] = {
              min: [wearTypical[0]],
              max: [wearTypical[1]]
            }
        })
      }
      set('finish', 'ok', `seed ${engine.meta.finish?.seed ?? 0} · desgaste até ${spec ? '0,6 (faixa típica oficial)' : '—'} · ${spec ? 'cores Base/R/G/B da paleta' : 'sem parâmetros lidos'}`)

      // 6. Correções automáticas
      current = 'fix'
      set('fix', 'run')
      const fixes: string[] = []
      if (assembled && traits.color === 'pattern') {
        const range = rules.rules.find((r) => r.id === 'texture.albedo_range')?.value as { metallic?: [number, number]; nonMetallic?: [number, number] } | undefined
        const [lo, hi] = (traits.metal >= 0.5 ? range?.metallic : range?.nonMetallic) ?? [55, 220]
        assembled = softenExtremes(fitAlbedoRange(assembled, lo, hi))
        if (overlay) overlay = softenExtremes(fitAlbedoRange(overlay, lo, hi))
        fixes.push(`brilho entre ${lo} e ${hi}`, 'sem cores extremas')
        if (livery) fixes.push('margem de pintura além das bordas das ilhas')
      }
      if (assembled) fixes.push('sem emenda', 'área da arma toda pintada')
      if (assembled) {
        const cv = document.createElement('canvas')
        cv.width = size
        cv.height = size
        cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(assembled.data), size, size), 0, 0)
        engine.addLayer(traits.color === 'pbnPattern' ? 'Máscaras (pintura por números)' : livery ? `Grafismo — ${c.title}` : `IA — ${c.title}`, cv)
        if (overlay) {
          const ov = document.createElement('canvas')
          ov.width = size
          ov.height = size
          ov.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(overlay.data), size, size), 0, 0)
          engine.addLayer('Ilustração do tema', ov)
          cv.getContext('2d')!.drawImage(ov, 0, 0)
        }
        setPreview(cv.toDataURL('image/png'))
        if (!palette.length && traits.color === 'pattern') {
          const real = extractPalette({ width: size, height: size, data: assembled.data }, 4).map((p) => p.hex)
          if (real.length) fixes.push(`paleta real: ${real.join(' ')}`)
        }
      }
      if (assembled && roleCodes) {
        // mapas de material: metal de verdade nas peças pequenas e na tinta de destaque, borracha na empunhadura
        // ilustração da IA fica fosca (tinta): metal só nas peças que são metal de verdade
        const mm = materialMaps(assembled, roleCodes, matAccent, Math.floor(Math.random() * 100000), { originalDetails: matOriginal, metallicPaint: !matIllustrated })
        // empunhadura: a rugosidade acompanha o desenho dela (moldura lisa, sulco e pirâmides)
        if (grip && gripRough && grip.flag.length * 4 === mm.rough.data.length)
          for (let p = 0; p < grip.flag.length; p++)
            if (grip.flag[p] === 1) mm.rough.data[p * 4] = mm.rough.data[p * 4 + 1] = mm.rough.data[p * 4 + 2] = gripRough[p]
        const toCv = (img: Rgba) => {
          const cv = document.createElement('canvas')
          cv.width = img.width
          cv.height = img.height
          cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
          return cv
        }
        const canMetal = !!styleInfo.spec?.params.some((x) => x.name === 'g_bUseMetalness')
        const canRough = !!styleInfo.spec?.params.some((x) => x.name === 'g_bUseRoughness')
        if (canRough) {
          engine.addMap('TexturePaintRoughness')
          engine.addLayer('Rugosidade por peça', toCv(mm.rough))
        }
        if (canMetal) {
          engine.addMap('TexturePaintMetalness')
          engine.addLayer('Metal por peça', toCv(mm.metal))
        }
        // metal e empunhadura mais duráveis no desgaste (alpha do padrão < 128), nos estilos que usam isso
        if (STYLE_TRAITS[styleCode(styleInfo.templateFile)]?.alphaDurability) {
          const dur = new Uint8Array(roleCodes.data.length)
          for (let i = 0; i < dur.length; i += 4) {
            const v = roleCodes.data[i] >= 120 ? DURABLE_ALPHA : 255
            dur[i] = dur[i + 1] = dur[i + 2] = v
            dur[i + 3] = 255
          }
          engine.addMap('PatternAlpha')
          engine.addLayer('Durabilidade por peça', toCv({ width: roleCodes.width, height: roleCodes.height, data: dur }))
          engine.switchMap('TexturePattern')
          fixes.push('metal e empunhadura mais resistentes ao desgaste (alpha do padrão)')
        }
        if (canRough || canMetal) {
          engine.switchMap('TexturePattern')
          engine.setFinish('Mapas de material', (f) => {
            for (const name of [...(canRough ? ['g_bUseRoughness'] : []), ...(canMetal ? ['g_bUseMetalness'] : [])]) {
              const p = styleInfo.spec!.params.find((x) => x.name === name)
              if (p) f.values[paramKey(p)] = true
            }
          })
          fixes.push(canMetal ? 'mapas de metal e rugosidade (peças pequenas e tinta de destaque metálicas)' : 'mapa de rugosidade (metal de verdade só nos estilos "extended")')
        }
      }
      set('fix', 'ok', fixes.join(' · ') || 'nada a corrigir')

      if (livery && !assembled) throw new Error('A arte não foi montada. Nada foi salvo; tente de novo.')

      // 7. Projeto
      current = 'save'
      set('save', 'run')
      const project = await window.forja.projects.create({
        name: `${c.title} — ${weapon.name}`.slice(0, 120),
        weaponId,
        finishStyle: styleLabel(styleInfo),
        theme: [...themes, custom].filter(Boolean).join(' + '),
        docSize: size,
        tags: ['ia']
      })
      const changes = await engine.takeChanges()
      await window.forja.doc.save(project.id, changes)
      if (chosenRef.current) await window.forja.projectData.set(project.id, 'autoVariant', chosenRef.current)
      await window.forja.projectData.set(project.id, 'concept', {
        input: {
          weapon: weapon.name,
          themes,
          customTheme: custom,
          palette: pal
        },
        result: c,
        at: new Date().toISOString()
      })
      await window.forja.knowledge.add(project.id, 'criação automática', `${c.title} (${styleLabel(styleInfo)}, ${weapon.name}): ${c.description.slice(0, 160)}`)
      await loadProjects()
      set('save', 'ok', `projeto "${project.name}"`)

      // 8. Revisão
      current = 'review'
      set('review', 'ok', 'abrindo o Ateliê: a Inspeção roda sozinha e marca com alfinetes o que precisa de você')
      useStore.setState({ autoReview: project.id })
      setAtelierTab('inspecao')
      notify('success', `Skin "${c.title}" criada. Revise os pontos marcados e ajuste o que não encaixar.`)
      openProject(project.id)
    } catch (e) {
      set(current, 'error', errorText(e))
      notify('error', errorText(e))
    } finally {
      setRunning(false)
    }
  }

  const ready = status?.text.ready
  return (
    <div className="page auto-create" data-testid="auto-create">
      <h1>Criar skin com IA</h1>
      <p className="muted">
        Escolha a arma, o estilo e o tema. A IA cria a arte, revisa e melhora sozinha; a Forja aplica as regras oficiais e abre o projeto já inspecionado. Depois é só avaliar e ajustar o que quiser.
      </p>
      {status && !ready && <AiReadyBanner kind="both" onReady={() => void window.forja.ai.status().then(setStatus)} />}
      <section className="card">
        <div className="form-row">
          <label>
            Arma
            <select className="input" value={weaponId} aria-label="Arma" onChange={(e) => setWeaponId(e.target.value)}>
              {byCat.map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                  {list.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label>
            Estilo de acabamento
            <select className="input" value={style} aria-label="Estilo" onChange={(e) => setStyle(e.target.value)}>
              {styles.map((s) => (
                <option key={s.templateFile} value={styleLabel(s)}>
                  {styleLabel(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="theme-chips" role="group" aria-label="Temas">
          {THEMES.map((t) => {
            const on = themes.includes(t)
            return (
              <button key={t} className={`chip-btn${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setThemes(on ? themes.filter((x) => x !== t) : [...themes, t])}>
                {t}
              </button>
            )
          })}
        </div>
        <div className="idea-brief">
          <p className="tiny muted">
            A IA desenha melhor quando sabe <b>o que aparece grande</b> na arma, <b>o que vai atrás</b> e <b>quais cores</b>. Não use nomes de personagens ou marcas de outras empresas (a Workshop recusa): descreva a aparência.
          </p>
          <label>
            Principal (o que aparece grande na arma)
            <input className="input" value={brief.main} aria-label="Principal da skin" placeholder="Ex.: uma feiticeira de chifres negros e manto preto, com chamas verdes nas mãos" onChange={(e) => setBrief({ ...brief, main: e.target.value })} />
          </label>
          <div className="form-row">
            <label>
              Cenário / fundo
              <input className="input" value={brief.scene} aria-label="Cenário da skin" placeholder="Ex.: castelo gótico tomado por espinhos" onChange={(e) => setBrief({ ...brief, scene: e.target.value })} />
            </label>
            <label>
              Cores (2 ou 3 fortes)
              <input className="input" value={brief.colors} aria-label="Cores da skin" placeholder="Ex.: preto, roxo profundo e verde neon" onChange={(e) => setBrief({ ...brief, colors: e.target.value })} />
            </label>
          </div>
          <label>
            Ou conte a ideia do seu jeito (opcional)
            <span className="row">
              <input className="input" value={free} aria-label="Ideia da skin" placeholder="Ex.: uma maldição envolvendo um castelo, espinhos e uma criatura sombria" onChange={(e) => setFree(e.target.value)} />
              <button
                className="btn"
                disabled={!free.trim() || organizing || running || !ready}
                title="A IA lê a sua ideia e preenche o principal, o cenário e as cores (troca nomes de personagens de outras empresas por uma descrição original). Você pode editar depois."
                onClick={() => {
                  setOrganizing(true)
                  window.forja.ai
                    .chat(ideaMessages(free), true)
                    .then((t) => {
                      setBrief(parseIdea(t))
                      setFree('')
                    })
                    .catch((e) => notify('error', errorText(e)))
                    .finally(() => setOrganizing(false))
                }}
              >
                {organizing ? 'Organizando…' : 'Organizar com a IA'}
              </button>
            </span>
          </label>
        </div>
        {styleInfo && STYLE_TRAITS[styleCode(styleInfo.templateFile)]?.color === 'pattern' && STYLE_TRAITS[styleCode(styleInfo.templateFile)]?.mapping === 'uv' ? (
          <div className="form-row">
            <label>
              Arte principal
              <select className="input" value={artMode} aria-label="Arte principal" onChange={(e) => setArtMode(e.target.value as 'ia' | 'grafismo')}>
                <option value="ia">Pintada pela IA (gera, revisa e melhora sozinha)</option>
                <option value="grafismo">Grafismo da Forja (formas e padrões)</option>
              </select>
            </label>
            {artMode === 'grafismo' && (
              <label>
                Visual
                <select className="input" value={look} aria-label="Visual" onChange={(e) => setLook(e.target.value as ArtKind | LiveryKind | 'surpresa')}>
                  <option value="surpresa">Surpresa (a Forja escolhe)</option>
                  <optgroup label="Como as skins lançadas">
                    {(Object.keys(ART_LABELS) as ArtKind[]).map((k) => (
                      <option key={k} value={k}>
                        {ART_LABELS[k]}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Grafismos">
                    {(Object.keys(LIVERY_LABELS) as LiveryKind[]).map((k) => (
                      <option key={k} value={k}>
                        {LIVERY_LABELS[k]}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            )}
            <label className="row">
              <input type="checkbox" checked={byPart} onChange={(e) => setByPart(e.target.checked)} /> Cada peça com o seu papel (coronha, guarda-mão e detalhes em metal), como nas skins lançadas
            </label>
            <label className="row">
              <input type="checkbox" checked={mix} onChange={(e) => setMix(e.target.checked)} /> Tinta com mescla (degradê entre as cores, luz e manchas leves em vez de linhas secas)
            </label>
            <label className="row">
              <input type="checkbox" checked={materials} onChange={(e) => setMaterials(e.target.checked)} /> Materiais: partes metálicas de verdade e empunhadura fosca (precisa do estilo "extended" para o metal)
            </label>
            {byPart && (
              <label>
                Peças pequenas (miras, rebites, alavancas)
                <select className="input" value={detailPick} aria-label="Peças pequenas" onChange={(e) => setDetailPick(e.target.value as DetailTone | 'auto')}>
                  <option value="auto">Automático (a cor que encaixa na skin)</option>
                  {(Object.keys(DETAIL_LABELS) as DetailTone[]).map((k) => (
                    <option key={k} value={k}>
                      {DETAIL_LABELS[k][0].toUpperCase() + DETAIL_LABELS[k].slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="row">
              <input type="checkbox" checked={darkGrip} onChange={(e) => setDarkGrip(e.target.checked)} /> Empunhadura escura (fuzis e submetralhadoras)
            </label>
          </div>
        ) : (
          styleInfo && (
            <p className="tiny warn-text">
              Este estilo não aceita uma arte completa: no jogo ele usa{' '}
              {STYLE_TRAITS[styleCode(styleInfo.templateFile)]?.color === 'pbnWeapon' ? 'as manchas fixas da arma e só 4 cores' : 'um padrão repetido'}. Para skins com desenho próprio (como a maioria
              das que fazem sucesso na Workshop), escolha <strong>Custom Paint Job</strong> ou <strong>Gunsmith</strong>.
            </p>
          )
        )}
        <div className="palette-editor">
          <span className="tiny">Cores (opcional — vazio = a IA escolhe)</span>
          {palette.map((c, i) => (
            <input key={i} type="color" value={c} aria-label={`Cor ${i + 1}`} onChange={(e) => setPalette(palette.map((x, k) => (k === i ? e.target.value : x)))} />
          ))}
          {palette.length < 4 && (
            <button className="btn sm" onClick={() => setPalette([...palette, toHex([128, 128, 128])])}>
              + cor
            </button>
          )}
          {palette.length > 0 && (
            <button className="btn sm" onClick={() => setPalette([])}>
              limpar
            </button>
          )}
        </div>
        <button className="btn primary big" disabled={running || !styleInfo || (!themes.length && !custom.trim())} onClick={() => void start()} data-testid="auto-start">
          {running ? 'Criando…' : 'Criar skin automaticamente'}
        </button>
        {!themes.length && !custom.trim() && <p className="tiny muted">Escolha pelo menos um tema ou descreva a ideia.</p>}
      </section>

      <section className="card" data-testid="auto-steps">
        <h2>Andamento</h2>
        <ol className="auto-steps">
          {steps.map((s) => (
            <li key={s.id} className={`auto-step ${s.state}`} data-state={s.state}>
              <span className="auto-icon">{s.state === 'ok' ? '✓' : s.state === 'error' ? '✗' : s.state === 'run' ? '…' : s.state === 'skip' ? '–' : '○'}</span>
              <span>
                <span className="strong">{s.label}</span>
                {s.detail && <span className="muted tiny"> — {s.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
        {running && <div className="progress-bar indeterminate" aria-label="Trabalhando" />}
        {concept && <p className="tiny" translate="no">{concept.description}</p>}
        {rounds.length > 0 && (
          <div className="auto-options" data-testid="auto-rounds">
            <div className="label">Rodadas de gerar → revisar → melhorar (borda laranja = escolhida)</div>
            <div className="auto-option-grid">
              {rounds.map((r, i) => (
                <div key={i} className={`auto-option${r.chosen ? ' chosen' : ''}`}>
                  <img src={r.url} alt={`Rodada ${i + 1}`} />
                  <span className="tiny">{r.note}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {teamNote && (
          <p className="muted tiny" data-testid="team-note">
            IAs que trabalharam juntas: {teamNote}
          </p>
        )}
        {options.length > 0 && (
          <div className="auto-options" data-testid="auto-options">
            <div className="label">Versões que a IA avaliou (a de borda laranja foi a escolhida)</div>
            <div className="auto-option-grid">
              {options.map((o, i) => (
                <div key={i} className={`auto-option${o.chosen ? ' chosen' : ''}`}>
                  <img src={o.url} alt={`Versão ${i + 1}`} />
                  <span className="tiny">
                    {labelOf(o.v.kind)}
                    {o.v.secondary ? ` + ${labelOf(o.v.secondary)}` : ''} · nota {o.score}
                  </span>
                  {!o.chosen && (
                    <button className="btn xs" disabled={running} onClick={() => void start(o.v)}>
                      Criar com esta
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        {preview && <img className="auto-preview" src={preview} alt="Textura criada" />}
      </section>
    </div>
  )
}
