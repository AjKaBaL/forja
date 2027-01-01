// Inspeção — controle de qualidade com relatório ligado ao Retoque ("Corrigir esta área").

import { locale } from '@shared/i18n'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import type { CompositeInputs, FinishStyleInfo, Project, RulesFile } from '@shared/types'
import { inspect, scoreOf, type InspectionItem, type InspectionReport } from '@shared/inspection'
import { maskFromRle, type Mask } from '@shared/imaging/mask'
import { fingerprint, similarity, type Fingerprint } from '@shared/imaging/analysis'
import { maskPaintLoss, previewValues, STYLE_TRAITS, styleCode } from '@shared/finishModel'
import { valueOf, wearBands } from '@shared/finish'
import type { AtelierEngine } from './engine'
import { pngChannel } from './model3d'

type Run = (fn: () => void | Promise<void>) => void

const STATUS_LABEL = { ok: 'Aprovado', aviso: 'Aviso', erro: 'Erro', manual: 'Verificação manual' } as const
const CATEGORY_LABEL = { tecnica: 'Checagens técnicas (automáticas)', artistica: 'Avaliação artística', conteudo: 'Conteúdo, originalidade e termos' } as const

interface Saved {
  report: InspectionReport | null
  manual: Record<string, boolean>
}

export interface SavedReference {
  id: string
  title: string
  url: string
  previewUrl: string
  category: string
  fp: Fingerprint | null
}

export function InspectionPanel(props: {
  engine: AtelierEngine
  project: Project
  style: FinishStyleInfo | null
  rules: RulesFile | null
  uvCoverage: () => Mask | null
  uvDistortion?: () => { mask: Mask; fraction: number } | null
  composite: CompositeInputs | null
  bodyName: string | null
  /** Imagem da arma renderizada no 3D (para comparar com as prévias das referências), se o 3D estiver aberto. */
  capture3d: (() => ImageData | null) | null
  run: Run
  onGo(x: number, y: number): void
  onFix(): void
  /** Roda a Inspeção sozinha uma vez e marca com alfinetes o que precisa de revisão (criação por IA). */
  autoRun?: boolean
  onAutoDone?(): void
}) {
  const { engine, project, style, rules, run } = props
  const [saved, setSaved] = useState<Saved>({ report: null, manual: {} })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.forja.projectData.get<Saved>(project.id, 'inspection').then((d) => d && setSaved({ report: d.report ?? null, manual: d.manual ?? {} }))
  }, [project.id])

  const persist = async (s: Saved) => {
    setSaved(s)
    await window.forja.projectData.set(project.id, 'inspection', s)
  }

  const runInspection = () => run(() => runInspectionAsync())

  /** Escala do padrão e faixa de desgaste efetivas, com os limites oficiais do .vcompmat. */
  const finishCheck = () => {
    const spec = style?.spec
    if (!spec || !rules) return null
    const settings = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
    const scaleP = spec.params.find((p) => p.name === 'g_flPatternTexCoordScale')
    const wearP = spec.params.find((p) => p.name === 'g_flWearAmount')
    const sv = scaleP ? valueOf(scaleP, settings) : null
    const wv = wearP ? valueOf(wearP, settings) : null
    const wr = wv && typeof wv === 'object' && !Array.isArray(wv) ? { min: wv.min[0], max: wv.max[0] } : { min: 0, max: 1 }
    return {
      scale: Array.isArray(sv) ? sv[0] : null,
      scaleMin: scaleP?.min?.[0] ?? null,
      scaleMax: scaleP?.max?.[0] ?? null,
      wearMin: wr.min,
      wearMax: wr.max,
      bands: wearBands(rules.rules.find((r) => r.id === 'wear.bands')?.value)
    }
  }

  /** Cada camada e máscara tem o tamanho do documento e o TGA de cada mapa é gerado sem erro. */
  const integrityCheck = () => {
    const problems: string[] = []
    for (const m of engine.meta.maps) {
      for (const l of m.layers) {
        const c = engine.layerCanvas(l.id)
        if (!c) problems.push(`camada "${l.name}" sem imagem`)
        else if (c.width !== engine.width || c.height !== engine.height) problems.push(`camada "${l.name}" com ${c.width}×${c.height}`)
      }
      if (m.id === 'PatternAlpha') continue
      try {
        const { bytes } = engine.exportTga(m.id)
        if (bytes.length < 18 + engine.width * engine.height * 3) problems.push(`TGA de ${m.id} incompleto`)
      } catch (e) {
        problems.push(`TGA de ${m.id}: ${(e as Error).message}`)
      }
    }
    return { ok: !problems.length, detail: problems.length ? problems.join('; ') : `${engine.meta.maps.length} mapa(s) e ${engine.meta.maps.reduce((n, m) => n + m.layers.length, 0)} camada(s) conferidos; TGA gerado sem erro.` }
  }

  /** O estilo do projeto existe na ferramenta instalada e não mudou desde a build anterior registrada. */
  const toolCompatCheck = () => {
    const env = useStore.getState().env
    if (!style) return { ok: false, warn: false, detail: `O estilo "${project.finishStyle}" não existe no CS2 Workshop Tools instalado.` }
    const changes = env?.registry?.changes.filter((c) => c.startsWith(style.templateFile)) ?? []
    return {
      ok: true,
      warn: changes.length > 0,
      detail: changes.length ? `O estilo mudou na última atualização do CS2: ${changes.slice(0, 3).join('; ')}. Confira no Workshop Item Editor.` : `Estilo ${style.name}${style.variant !== 'base' ? ` (${style.variant})` : ''} presente na build ${env?.workshop.cs2BuildId ?? '?'}, sem mudanças registradas.`
    }
  }

  const runInspectionAsync = async () => {
    {
      if (!rules) throw new Error('As regras ainda não foram carregadas.')
      setBusy(true)
      try {
        const code = style ? styleCode(style.templateFile) : 'cu'
        const traits = STYLE_TRAITS[code]
        const pattern = engine.flatten('TexturePattern')
        const alphaMap = engine.meta.maps.some((m) => m.id === 'PatternAlpha') ? engine.flatten('PatternAlpha') : null
        const settings = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
        const pv = style?.spec ? previewValues(style.spec, settings, style.templateFile, props.composite?.uvScale ?? null) : null
        const metallic = (pv?.metalness.reduce((a, b) => Math.max(a, b), 0) ?? traits.metal) >= 0.5

        // legibilidade no desgaste máximo (seleções salvas = elementos importantes)
        let legibility: { name: string; loss: number }[] | null = null
        if (props.composite?.textures.wear && engine.meta.selections.length && style?.spec) {
          const wearParam = style.spec.params.find((p) => p.name === 'g_flWearAmount')
          const maxWear = (() => {
            const v = settings?.values[wearParam ? `${wearParam.container}.${wearParam.name}` : '']
            return v && typeof v === 'object' && !Array.isArray(v) ? v.max[0] : (wearParam?.max?.[0] ?? 1)
          })()
          const wear = await pngChannel(props.composite.textures.wear, 0)
          const cavSrc = props.composite.textures.cavity ?? props.composite.textures.aopacked
          const cavity = cavSrc && props.bodyName === 'hd' ? await pngChannel(cavSrc, 0) : null
          const pa = alphaMap && traits.alphaDurability ? { width: alphaMap.width, height: alphaMap.height, data: Uint8Array.from({ length: alphaMap.width * alphaMap.height }, (_, i) => alphaMap.data[i * 4]) } : null
          const pvMax = previewValues(style.spec, settings, style.templateFile, props.composite.uvScale, maxWear)
          legibility = engine.meta.selections.map((s) => ({
            name: s.name,
            loss: maskPaintLoss(maskFromRle(s.width, s.height, s.rle), { wearTex: wear, cavity, patternAlpha: pa, wearScale: pvMax.wearScale, wearRotation: pvMax.wearRotation, wearOffset: pvMax.wearOffset }, maxWear)
          }))
        }

        // originalidade: compara com as prévias das referências salvas
        const refs = (await window.forja.projectData.get<{ items: SavedReference[] }>(project.id, 'references'))?.items.filter((r) => r.fp) ?? []
        let sim: { title: string; overall: number }[] | null = null
        if (refs.length) {
          const shot = props.capture3d?.() ?? null
          const mine = fingerprint(shot ?? pattern)
          sim = refs.map((r) => ({ title: r.title, overall: similarity(mine, r.fp!).overall }))
        }

        const report = inspect({
          rules,
          styleCode: code,
          styleName: style?.name ?? project.finishStyle,
          uvFollowing: traits.mapping === 'uv',
          metallic,
          width: engine.width,
          height: engine.height,
          pattern,
          patternAlpha: alphaMap,
          hasNormalMap: engine.meta.maps.some((m) => m.id === 'TextureNormal'),
          uvCoverage: traits.mapping === 'uv' ? props.uvCoverage() : null,
          legibility,
          similarity: sim,
          openPins: engine.meta.pins.filter((p) => !p.resolved).length,
          manual: saved.manual,
          uvDistortion: traits.mapping === 'uv' ? (props.uvDistortion?.() ?? null) : null,
          finish: finishCheck(),
          integrity: integrityCheck(),
          toolCompat: toolCompatCheck()
        })
        await persist({ report, manual: saved.manual })
        // base de conhecimento: erros encontrados
        for (const it of report.items.filter((i) => i.status === 'erro').slice(0, 5)) await window.forja.knowledge.add(project.id, 'inspeção', `${it.title}: ${it.detail}`)
        if (props.autoRun) {
          // criação por IA: cada problema com área vira um alfinete para o humano revisar
          let n = 0
          for (const it of report.items.filter((i) => (i.status === 'erro' || i.status === 'aviso') && i.area)) {
            const b = it.area!.bounds
            const id = engine.addPin(b.x + b.w / 2, b.y + b.h / 2)
            engine.updatePin(id, { text: `Revisar: ${it.title}` })
            n++
          }
          const manual = report.items.filter((i) => i.status === 'manual').length
          useStore.getState().notify('info', `Revisão: nota ${report.score}/100 · ${n} ponto(s) marcados com alfinete · ${manual} item(ns) para você conferir na Inspeção.`)
        }
      } finally {
        setBusy(false)
      }
    }
  }

  const confirmManual = (key: string, on: boolean) =>
    run(async () => {
      const manual = { ...saved.manual, [key]: on }
      const report = saved.report
        ? (() => {
            const items = saved.report.items.map((i) => (i.manualKey === key && i.id.startsWith('manual.') ? { ...i, status: on ? ('ok' as const) : ('manual' as const), detail: on ? 'Confirmado por você.' : 'Confira e confirme.' } : i))
            return { ...saved.report, items, score: scoreOf(items) }
          })()
        : null
      await persist({ report, manual })
    })

  const selectArea = (it: InspectionItem) => {
    if (!it.area) return
    engine.setSelection(maskFromRle(it.area.width, it.area.height, it.area.rle))
    const b = it.area.bounds
    props.onGo(b.x + b.w / 2, b.y + b.h / 2)
  }

  // Revisão automática depois da criação por IA
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!props.autoRun || autoStarted.current || !rules) return
    autoStarted.current = true
    void (async () => {
      await runInspectionAsync()
      props.onAutoDone?.()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.autoRun, rules])

  const r = saved.report
  const [showAll, setShowAll] = useState(false)
  const order = { erro: 0, aviso: 1, manual: 2, ok: 3 } as Record<string, number>
  const items = r ? [...r.items].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)) : []
  const problems = items.filter((i) => i.status === 'erro' || i.status === 'aviso')
  const manual = items.filter((i) => i.status === 'manual')
  const passed = items.filter((i) => i.status !== 'erro' && i.status !== 'aviso' && i.status !== 'manual')
  const scoreClass = !r ? '' : r.score >= 80 ? 'good' : r.score >= 55 ? 'mid' : 'bad'
  const actions = (it: (typeof items)[number]) => (
    <div className="insp-actions">
      {it.area && (
        <>
          <button className="btn xs primary" onClick={() => { selectArea(it); props.onFix() }}>
            Corrigir esta área
          </button>
          <button className="btn xs" onClick={() => selectArea(it)}>
            Ver no 2D/3D
          </button>
          <button
            className="btn xs"
            onClick={() =>
              run(() => {
                const b = it.area!.bounds
                const id = engine.addPin(b.x + b.w / 2, b.y + b.h / 2)
                engine.updatePin(id, { text: `Inspeção: ${it.title}` })
              })
            }
          >
            Criar alfinete
          </button>
        </>
      )}
    </div>
  )
  const row = (it: (typeof items)[number]) => (
    <li key={it.id} className={`insp2 ${it.status}`} data-status={it.status}>
      <div className="insp2-head">
        <span className={`insp-dot ${it.status}`} title={STATUS_LABEL[it.status]} aria-label={STATUS_LABEL[it.status]} />
        <span className="strong tiny grow">{it.title}</span>
        <span className="insp-cat">{CATEGORY_LABEL[it.category]}</span>
      </div>
      <p className="tiny insp2-detail">{it.detail}</p>
      {actions(it)}
      {it.manualKey && it.id.startsWith('manual.') && (
        <label className="check-label tiny">
          <input type="checkbox" checked={!!saved.manual[it.manualKey]} onChange={(e) => confirmManual(it.manualKey!, e.target.checked)} /> Conferi e confirmo
        </label>
      )}
      {it.rule && (
        <details className="insp2-rule">
          <summary className="muted tiny">Regra e fonte</summary>
          <p className="muted tiny">
            {it.rule.id} · {it.rule.source} · verificada em {it.rule.verifiedAt}
            {it.rule.cs2Build ? ` · build ${it.rule.cs2Build}` : ''} · {it.rule.status}
          </p>
        </details>
      )}
    </li>
  )
  return (
    <div className="side-tab-body" data-testid="inspection-panel">
      <div className="insp2-top">
        <div className={`score-ring ${scoreClass}`} aria-label={r ? `Nota ${r.score} de 100` : 'Sem nota'}>
          <span>{r ? r.score : '–'}</span>
        </div>
        <div className="grow">
          <h3>Inspeção</h3>
          <p className="muted tiny">Confere a skin com as regras oficiais e mostra onde está cada problema. A nota orienta; não é promessa de aprovação.</p>
        </div>
      </div>
      <button className="btn primary" disabled={busy} onClick={runInspection}>
        {busy ? 'Inspecionando…' : r ? 'Inspecionar de novo' : 'Inspecionar agora'}
      </button>
      {r && (
        <div className="inspection-report" data-testid="inspection-report">
          <p className="score tiny">
            Nota {r.score}/100 · {problems.filter((i) => i.status === 'erro').length} erro(s) · {problems.filter((i) => i.status === 'aviso').length} aviso(s) · {manual.length} para verificar ·{' '}
            <span className="muted">regras v{r.rulesVersion} · {new Date(r.at).toLocaleString(locale())}</span>
          </p>
          <div className="insp-chips">
            <span className="chip erro">{problems.filter((i) => i.status === 'erro').length} erros</span>
            <span className="chip aviso">{problems.filter((i) => i.status === 'aviso').length} avisos</span>
            <span className="chip manual">{manual.filter((i) => !(i.manualKey && saved.manual[i.manualKey])).length} para você conferir</span>
            <span className="chip ok">{passed.length} aprovados</span>
          </div>
          {problems.length === 0 ? <p className="ok-text tiny">Nenhum erro ou aviso. 🎉</p> : <ul className="insp2-list">{problems.map(row)}</ul>}
          {manual.length > 0 && (
            <>
              <div className="subhead">Para você conferir</div>
              <ul className="insp2-list">{manual.map(row)}</ul>
            </>
          )}
          <details className="insp2-passed" open={showAll} onToggle={(e) => setShowAll((e.target as HTMLDetailsElement).open)}>
            <summary className="tiny">{passed.length} itens aprovados</summary>
            <ul className="insp2-list">{passed.map(row)}</ul>
          </details>
        </div>
      )}
    </div>
  )
}
