// Bancada 3D: a arma oficial com a textura do Ateliê aplicada ao vivo.
// Clicar/pintar no modelo seleciona direto no UV (ilha inteira, pincel 3D) ou cria alfinetes.

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { Mask, type SelectionOp } from '@shared/imaging/mask'
import { brushMask3D, islandMask, rasterizeTriangles, smoothRegion } from '@shared/model/uv'
import { edgeDistance, finishPixel, fromHex, panelBorder, type Finish } from '@shared/materials'
import type { AtelierEngine } from './engine'
import type { CompositeInputs } from '@shared/types'
import { DURABLE_ALPHA, type PreviewValues } from '@shared/finishModel'
import { paintsEverywhere } from '@shared/noPaint'
import type { ModelData } from './model3d'
import { opFromModifiers } from './tools'
import { pngChannel } from './model3d'
import { createFinishMaterial, type ArtistTextures, type CompositeTextures, type FinishMaterial, type FinishUniformValues } from './finishShader'

export type Bench3DMode = 'orbit' | 'part' | 'island' | 'brush3d' | 'paint3d' | 'pin'

interface Props {
  engine: AtelierEngine
  version: number
  data: ModelData
  mode: Bench3DMode
  selOp: SelectionOp
  /** Raio do pincel 3D em milímetros. */
  brushRadiusMm: number
  /** Cor e opacidade de "Pintar 3D". */
  paintColor: string
  paintOpacity: number
  hardness: number
  showSelection: boolean
  /** Ponto 3D correspondente ao cursor no 2D (sincronização). */
  marker: [number, number, number] | null
  onHoverPixel(p: { x: number; y: number } | null): void
  onPinCreated(id: string): void
  onError(msg: string): void
  /** "Cor da peça" com Alt: copia a cor do ponto clicado. */
  onColorPicked?(hex: string): void
  /** "Cor da peça": acabamento da peça (tinta, metal, madeira, borracha...). Sem ele: tinta lisa. */
  partFinish?: Finish
  /** Cor da peça: 'plana' = só a face virada para o mesmo lado; 'face' = até as quinas; 'peca' = a ilha UV inteira. */
  partScope?: 'plana' | 'face' | 'peca'
  /** Prévia do acabamento (null = só a textura, como antes). */
  finish: PreviewValues | null
  /** Texturas de composição oficiais da arma. */
  composite: CompositeInputs | null
  /** Código do estilo (cu, gs, aq...). */
  styleCode: string
  /** Outra configuração mostrada ao lado (comparação de variações), ou null. */
  compare: PreviewValues | null
  /** Iluminação e ambiente. */
  lighting?: BenchLighting
}

export type BenchView = 'atual' | 'lado' | 'inspecao' | 'detalhe' | 'outro-lado' | 'cima' | 'baixo' | 'primeira-pessoa'
export type BenchLighting = 'estudio' | 'sol' | 'noite' | 'neutro'

export const LIGHTING_LABELS: Record<BenchLighting, string> = { estudio: 'Estúdio', sol: 'Sol forte (externo)', noite: 'Noite / escuro', neutro: 'Neutra (sem sombras fortes)' }

export interface Bench3DHandle {
  /** Renderiza a vista atual com cada desgaste e devolve as imagens (PNG data URL). */
  captureWears(wears: number[], width: number): string[]
  /** Renderiza uma vista pronta e devolve a imagem (a câmera volta para onde estava). */
  captureView(view: BenchView, width: number): HTMLCanvasElement | null
  /** Leva a câmera para uma vista pronta (fica lá). */
  setView(view: BenchView): void
}

interface Ctx {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  root: THREE.Group
  paintMesh: THREE.Mesh | null
  texture: THREE.CanvasTexture
  texCanvas: HTMLCanvasElement
  cursor: THREE.Mesh
  marker: THREE.Mesh
  bbox: THREE.Box3
  needsRender: boolean
  plainMaterial: THREE.MeshStandardMaterial | null
  finishMat: FinishMaterial
  alphaCanvas: HTMLCanvasElement
  alphaTexture: THREE.CanvasTexture
  compositeTextures: THREE.Texture[]
  styleTextures: THREE.Texture[]
  /** Mapas do Ateliê usados pela prévia (normal, rugosidade...), por id do mapa. */
  artist: Map<string, { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture }>
  artistSet: ArtistTextures
  artistMasks: THREE.DataTexture | null
  values: FinishUniformValues | null
  compareValues: FinishUniformValues | null
}

export const Bench3D = forwardRef<Bench3DHandle, Props>(function Bench3D(props, ref) {
  const { engine, version, data, mode, selOp, brushRadiusMm, hardness, showSelection, marker, finish, composite, compare } = props
  const wrapRef = useRef<HTMLDivElement>(null)
  const ctxRef = useRef<Ctx | null>(null)
  const propsRef = useRef(props)
  // máscara "sem tinta" oficial da arma (nos estilos de padrão projetado fica o metal de fábrica)
  const noPaintRef = useRef<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray } | null>(null)
  useEffect(() => {
    noPaintRef.current = null
    const src = props.composite?.textures.nopaint ?? props.composite?.textures.aopacked
    if (!src || props.data.body.name !== 'hd') return
    let alive = true
    pngChannel(src, props.composite?.textures.nopaint ? 0 : 2)
      .then((r) => {
        if (alive) noPaintRef.current = r
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [props.composite, props.data])
  propsRef.current = props

  // ---- criação da cena (uma vez) ----
  useEffect(() => {
    const wrap = wrapRef.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.domElement.setAttribute('data-testid', 'bench3d-canvas')
    wrap.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#15171c')
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    const sun = new THREE.DirectionalLight('#ffffff', 1.2)
    sun.position.set(2, 3, 2)
    scene.add(sun)

    const camera = new THREE.PerspectiveCamera(35, 1, 0.005, 50)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = false
    controls.zoomToCursor = true

    const texCanvas = document.createElement('canvas')
    texCanvas.width = engine.width
    texCanvas.height = engine.height
    const texture = new THREE.CanvasTexture(texCanvas)
    texture.flipY = false // UV do glTF: v = 0 no topo da imagem
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping

    const root = new THREE.Group()
    scene.add(root)
    const ringGeo = new THREE.RingGeometry(0.8, 1, 48)
    const cursor = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }))
    cursor.renderOrder = 10
    cursor.visible = false
    scene.add(cursor)
    const marker = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#ff5a36', depthTest: false }))
    marker.renderOrder = 11
    marker.visible = false
    scene.add(marker)

    const alphaCanvas = document.createElement('canvas')
    alphaCanvas.width = alphaCanvas.height = 1
    const ag = alphaCanvas.getContext('2d')!
    ag.fillStyle = '#fff'
    ag.fillRect(0, 0, 1, 1)
    const alphaTexture = new THREE.CanvasTexture(alphaCanvas)
    alphaTexture.flipY = false
    alphaTexture.colorSpace = THREE.NoColorSpace
    alphaTexture.wrapS = alphaTexture.wrapT = THREE.RepeatWrapping
    const finishMat = createFinishMaterial(texture, alphaTexture)

    const ctx: Ctx = {
      renderer,
      scene,
      camera,
      controls,
      root,
      paintMesh: null,
      texture,
      texCanvas,
      cursor,
      marker,
      bbox: new THREE.Box3(),
      needsRender: true,
      plainMaterial: null,
      finishMat,
      alphaCanvas,
      alphaTexture,
      compositeTextures: [],
      styleTextures: [],
      artist: new Map(),
      artistSet: { normal: null, overlay: null, metal: null, masks: null, has: { roughness: false, pearlMask: false, overlayMask: false, patinaAge: false } },
      artistMasks: null,
      values: null,
      compareValues: null
    }
    ctxRef.current = ctx
    controls.addEventListener('change', () => (ctx.needsRender = true))

    const resize = () => {
      const w = Math.max(1, wrap.clientWidth)
      const h = Math.max(1, wrap.clientHeight)
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      ctx.needsRender = true
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (!ctx.needsRender) return
      ctx.needsRender = false
      if (ctx.compareValues && ctx.values && ctx.paintMesh?.material === finishMat.material) {
        // Comparação: a configuração atual à esquerda e a outra à direita, cada uma com a arma inteira.
        const w = renderer.domElement.width / renderer.getPixelRatio()
        const h = renderer.domElement.height / renderer.getPixelRatio()
        const half = Math.floor(w / 2)
        // Cada metade é mais estreita: afasta a câmera na mesma proporção do enquadramento (frame()).
        const fit = (aspect: number) => Math.max(1, 1.1 / aspect)
        const k = fit(half / h) / fit(w / h)
        const keepPos = camera.position.clone()
        camera.position.sub(controls.target).multiplyScalar(k).add(controls.target)
        camera.aspect = half / h
        camera.updateProjectionMatrix()
        renderer.setScissorTest(true)
        for (const [x, v] of [
          [0, ctx.values],
          [half, ctx.compareValues]
        ] as const) {
          renderer.setViewport(x, 0, half, h)
          renderer.setScissor(x, 0, half, h)
          finishMat.setValues(v)
          renderer.render(scene, camera)
        }
        renderer.setScissorTest(false)
        renderer.setViewport(0, 0, w, h)
        finishMat.setValues(ctx.values)
        camera.position.copy(keepPos)
        camera.aspect = w / h
        camera.updateProjectionMatrix()
      } else renderer.render(scene, camera)
    }
    loop()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose()
          ;(Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose())
        }
      })
      scene.environment?.dispose()
      finishMat.dispose()
      alphaTexture.dispose()
      ctx.compositeTextures.forEach((t) => t.dispose())
      ctx.styleTextures.forEach((t) => t.dispose())
      ctx.artist.forEach((a) => a.texture.dispose())
      ctx.artistMasks?.dispose()
      texture.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      ctxRef.current = null
    }
  }, [engine])

  // ---- malha da arma ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    for (const c of [...ctx.root.children]) {
      ctx.root.remove(c)
      if (c instanceof THREE.Mesh) {
        c.geometry.dispose()
        if (c.material !== ctx.finishMat.material && c.material !== ctx.plainMaterial) (c.material as THREE.Material).dispose()
      }
    }
    ctx.plainMaterial?.dispose()
    const { body, tris } = data
    const base = new THREE.BufferGeometry()
    base.setAttribute('position', new THREE.BufferAttribute(body.positions, 3))
    base.setAttribute('uv', new THREE.BufferAttribute(body.uvs, 2))
    if (body.normals) base.setAttribute('normal', new THREE.BufferAttribute(body.normals, 3))

    const paintGeo = base.clone()
    paintGeo.setIndex(new THREE.BufferAttribute(tris, 1))
    if (!body.normals) paintGeo.computeVertexNormals()
    const paintMat = new THREE.MeshStandardMaterial({ map: ctx.texture, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide })
    ctx.plainMaterial = paintMat
    const paintMesh = new THREE.Mesh(paintGeo, propsRef.current.finish ? ctx.finishMat.material : paintMat)
    ctx.root.add(paintMesh)
    ctx.paintMesh = paintMesh

    const other = body.parts.filter((p) => !p.paint)
    if (other.length) {
      const idx = new Uint32Array(other.reduce((n, p) => n + p.indices.length, 0))
      let o = 0
      for (const p of other) {
        idx.set(p.indices, o)
        o += p.indices.length
      }
      const g = base.clone()
      g.setIndex(new THREE.BufferAttribute(idx, 1))
      if (!body.normals) g.computeVertexNormals()
      ctx.root.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#3a3d44', roughness: 0.4, metalness: 0.3 })))
    }
    base.dispose()

    ctx.bbox.setFromObject(paintMesh)
    ctx.finishMat.setProjection(ctx.bbox)
    frame(ctx)
  }, [data])

  // ---- texturas de composição oficiais da arma ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    let cancelled = false
    const made: THREE.Texture[] = []
    const load = async (bytes: Uint8Array | undefined, srgb: boolean, repeat: boolean): Promise<THREE.Texture | null> => {
      if (!bytes) return null
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      const t = new THREE.Texture(bmp)
      t.flipY = false
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
      t.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy()
      t.needsUpdate = true
      made.push(t)
      return t
    }
    const loadExr = async (bytes: Uint8Array | undefined): Promise<THREE.Texture | null> => {
      if (!bytes) return null
      const r = new EXRLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) as unknown as {
        data: Uint16Array | Float32Array
        width: number
        height: number
        format: THREE.PixelFormat
        type: THREE.TextureDataType
      }
      const t = new THREE.DataTexture(r.data, r.width, r.height, r.format, r.type)
      t.colorSpace = THREE.NoColorSpace
      t.minFilter = t.magFilter = THREE.LinearFilter
      t.needsUpdate = true
      made.push(t)
      return t
    }
    /** Junta imagens de um canal (opacas) nos canais R, G, B de uma textura só (dados crus, sem sRGB). */
    const pack = async (srcs: (Uint8Array | undefined)[], defaults: number[]): Promise<THREE.Texture | null> => {
      if (!srcs.some(Boolean)) return null
      const chans = await Promise.all(srcs.map((b) => (b ? pngChannel(b, 0) : Promise.resolve(null))))
      const ref = chans.find((c) => c)!
      const { width, height } = ref
      const data = new Uint8Array(width * height * 4)
      for (let c = 0; c < 4; c++) {
        const ch = chans[c]
        const same = ch && ch.width === width && ch.height === height
        for (let i = 0; i < width * height; i++) data[i * 4 + c] = same ? ch.data[i] : ch ? ch.data[Math.floor(((i / width) | 0) * (ch.height / height)) * ch.width + Math.floor((i % width) * (ch.width / width))] : defaults[c]
      }
      const t = new THREE.DataTexture(data, width, height)
      t.colorSpace = THREE.NoColorSpace
      t.minFilter = THREE.LinearMipmapLinearFilter
      t.magFilter = THREE.LinearFilter
      t.generateMipmaps = true
      t.needsUpdate = true
      made.push(t)
      return t
    }
    const tx = composite?.textures ?? {}
    Promise.all([
      load(tx.color, true, false),
      pack([tx.rough, tx.metal, undefined, undefined], [128, 0, 0, 255]),
      // Facas: o jogo já entrega R = cavidade, G = oclusão, B = sem pintura numa imagem só.
      tx.aopacked ? load(tx.aopacked, false, false) : pack([tx.cavity, tx.ao, tx.nopaint, undefined], [128, 255, 0, 255]),
      load(tx.masks, false, false),
      load(tx.wear, false, true),
      load(tx.grunge, true, true),
      loadExr(tx.position)
    ])
      .then(([baseColor, baseRM, cavAoNo, masks, wear, grunge, position]) => {
        if (cancelled) {
          made.forEach((t) => t.dispose())
          return
        }
        const t: CompositeTextures = { baseColor, baseRM, cavAoNo, masks, wear, grunge, position }
        ctx.finishMat.setTextures(t)
        ctx.compositeTextures.forEach((x) => x.dispose())
        ctx.compositeTextures = made
        // Sinal para quem espera as texturas (ex.: teste automático): todas na GPU.
        if (wrapRef.current) wrapRef.current.dataset.compositeReady = composite ? '1' : '0'
        ctx.needsRender = true
      })
      .catch((e) => propsRef.current.onError(`Texturas de composição: ${(e as Error).message}`))
    return () => {
      cancelled = true
    }
  }, [composite])

  // ---- valores do acabamento e troca de material ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx || !ctx.paintMesh) return
    if (finish) {
      const matches = data.body.name === 'hd' && !!composite
      ctx.values = { ...finish, compositeMatchesUv: matches, code: props.styleCode }
      ctx.compareValues = props.compare ? { ...props.compare, compositeMatchesUv: matches, code: props.styleCode } : null
      ctx.finishMat.setValues(ctx.values)
      ctx.finishMat.setArtistTextures(ctx.artistSet, ctx.values)
      // Estilos de "pintura por números" usam os canais da textura como máscara (valores crus, sem sRGB).
      const want = finish.traits.color === 'pbnPattern' ? THREE.NoColorSpace : THREE.SRGBColorSpace
      if (ctx.texture.colorSpace !== want) {
        ctx.texture.colorSpace = want
        ctx.texture.needsUpdate = true
      }
      ctx.paintMesh.material = ctx.finishMat.material
    } else {
      if (ctx.texture.colorSpace !== THREE.SRGBColorSpace) {
        ctx.texture.colorSpace = THREE.SRGBColorSpace
        ctx.texture.needsUpdate = true
      }
      if (ctx.plainMaterial) ctx.paintMesh.material = ctx.plainMaterial
      ctx.values = null
      ctx.compareValues = null
    }
    ctx.needsRender = true
  }, [finish, data, composite, props.compare, props.styleCode])

  // ---- texturas próprias do estilo (rampas de cor, desgaste/sujeira próprios), lidas do jogo ----
  const stylePaths = [finish?.patina?.rampPath ?? '', finish?.caseHardening?.rampPath ?? '', finish?.wearPath ?? '', finish?.grungePath ?? '']
  const styleKey = stylePaths.join('|')
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    let cancelled = false
    const made: THREE.Texture[] = []
    const load = async (path: string, srgb: boolean, repeat: boolean): Promise<THREE.Texture | null> => {
      if (!path) return null
      const bytes = await window.forja.models.styleAsset(path)
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      const t = new THREE.Texture(bmp)
      t.flipY = false
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
      t.needsUpdate = true
      made.push(t)
      return t
    }
    const [patinaRamp, chRamp, wear, grunge] = styleKey.split('|')
    // Uma rampa por estilo: Case Hardening tem prioridade sobre a da Patina.
    Promise.all([load(chRamp || patinaRamp, true, false), load(wear, false, true), load(grunge, true, true)])
      .then(([ramp, wearT, grungeT]) => {
        if (cancelled) {
          made.forEach((t) => t.dispose())
          return
        }
        ctx.finishMat.setStyleTextures({ ramp, wear: wearT, grunge: grungeT })
        ctx.styleTextures.forEach((t) => t.dispose())
        ctx.styleTextures = made
        ctx.needsRender = true
      })
      .catch((e) => propsRef.current.onError(`Texturas do estilo: ${(e as Error).message}`))
    return () => {
      cancelled = true
    }
  }, [styleKey])

  useImperativeHandle(
    ref,
    () => ({
      captureView(view: BenchView, width: number): HTMLCanvasElement | null {
        const ctx = ctxRef.current
        if (!ctx || !ctx.paintMesh) return null
        const keepPos = ctx.camera.position.clone()
        const keepTarget = ctx.controls.target.clone()
        const cursorVis = ctx.cursor.visible
        const markerVis = ctx.marker.visible
        ctx.cursor.visible = false
        ctx.marker.visible = false
        if (view !== 'atual') placeView(ctx, view)
        ctx.renderer.render(ctx.scene, ctx.camera)
        const src = ctx.renderer.domElement
        const c = document.createElement('canvas')
        c.width = width
        c.height = Math.max(1, Math.round((width * src.height) / src.width))
        c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
        ctx.camera.position.copy(keepPos)
        ctx.controls.target.copy(keepTarget)
        ctx.camera.lookAt(keepTarget)
        ctx.controls.update()
        ctx.cursor.visible = cursorVis
        ctx.marker.visible = markerVis
        ctx.renderer.render(ctx.scene, ctx.camera)
        return c
      },
      setView(view: BenchView) {
        const ctx = ctxRef.current
        if (!ctx || !ctx.paintMesh) return
        placeView(ctx, view)
        ctx.controls.update()
        ctx.needsRender = true
      },
      captureWears(wears: number[], width: number): string[] {
        const ctx = ctxRef.current
        if (!ctx || !ctx.paintMesh || !propsRef.current.finish) return []
        const u = ctx.finishMat.uniforms.uWear
        const keep = u.value
        const cursorVis = ctx.cursor.visible
        const markerVis = ctx.marker.visible
        ctx.cursor.visible = false
        ctx.marker.visible = false
        const src = ctx.renderer.domElement
        const out: string[] = []
        const c = document.createElement('canvas')
        c.width = width
        c.height = Math.max(1, Math.round((width * src.height) / src.width))
        const g = c.getContext('2d')!
        for (const w of wears) {
          u.value = w
          ctx.renderer.render(ctx.scene, ctx.camera)
          g.clearRect(0, 0, c.width, c.height)
          g.drawImage(src, 0, 0, c.width, c.height)
          out.push(c.toDataURL('image/png'))
        }
        u.value = keep
        ctx.cursor.visible = cursorVis
        ctx.marker.visible = markerVis
        ctx.renderer.render(ctx.scene, ctx.camera)
        return out
      }
    }),
    []
  )

  // ---- textura ao vivo (com a seleção tingida por cima) ----
  const finishOn = !!finish
  const tint = useRef<{ sel: Mask | null; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } | null>(null)
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    const id = requestAnimationFrame(() => {
      const map = engine.meta.maps.find((m) => m.id === 'TexturePattern') ?? engine.activeMap
      engine.composite(ctx.texCanvas, 'rgba', map)
      // Alpha do padrão (durabilidade/máscara), mapa separado em tons de cinza.
      const alphaMap = engine.meta.maps.find((m) => m.id === 'PatternAlpha')
      const prevW = ctx.alphaCanvas.width
      if (alphaMap) engine.composite(ctx.alphaCanvas, 'r', alphaMap)
      else {
        ctx.alphaCanvas.width = ctx.alphaCanvas.height = 1
        const ag = ctx.alphaCanvas.getContext('2d')!
        ag.fillStyle = '#fff'
        ag.fillRect(0, 0, 1, 1)
      }
      if (prevW !== ctx.alphaCanvas.width) ctx.alphaTexture.dispose() // tamanho mudou: recria na GPU
      ctx.alphaTexture.needsUpdate = true
      if (propsRef.current.finish) updateArtistTextures(ctx, engine)
      // a seleção aparece tingida na arma também com a prévia do acabamento ligada (antes só sem ela)
      if (showSelection && engine.selection) {
        const finishing = !!propsRef.current.finish
        if (tint.current?.sel !== engine.selection) {
          const c = document.createElement('canvas')
          c.width = engine.width
          c.height = engine.height
          const g = c.getContext('2d')!
          g.drawImage(engine.selectionCanvas(), 0, 0)
          g.globalCompositeOperation = 'source-in'
          g.fillStyle = '#ff3d6e'
          g.fillRect(0, 0, c.width, c.height)
          tint.current?.texture?.dispose()
          const texture = new THREE.CanvasTexture(c)
          texture.flipY = false
          tint.current = { sel: engine.selection, canvas: c, texture }
        }
        if (finishing) ctx.finishMat.setSelection(tint.current.texture)
        else {
          const g = ctx.texCanvas.getContext('2d')!
          g.globalAlpha = 0.45
          g.drawImage(tint.current.canvas, 0, 0)
          g.globalAlpha = 1
        }
      } else ctx.finishMat.setSelection(null)
      ctx.texture.needsUpdate = true
      ctx.needsRender = true
    })
    return () => cancelAnimationFrame(id)
  }, [engine, version, showSelection, finishOn])

  // ---- iluminação e ambiente ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (ctx) applyLighting(ctx, props.lighting ?? 'estudio')
  }, [props.lighting])

  // ---- botões do mouse conforme o modo ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    ctx.controls.mouseButtons = {
      LEFT: mode === 'orbit' ? THREE.MOUSE.ROTATE : (null as unknown as THREE.MOUSE),
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE
    }
    ctx.cursor.visible = false
    ctx.needsRender = true
  }, [mode])

  // ---- marcador vindo do 2D ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    ctx.marker.visible = !!marker
    if (marker) {
      ctx.marker.position.set(...marker)
      ctx.marker.scale.setScalar(ctx.bbox.getSize(new THREE.Vector3()).length() * 0.004)
    }
    ctx.needsRender = true
  }, [marker])

  // ---- interação ----
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    const el = ctx.renderer.domElement
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    let stroke: { base: Mask | null; mask: Mask; op: SelectionOp; last: THREE.Vector3; paint: boolean } | null = null

    const hit = (e: PointerEvent) => {
      if (!ctx.paintMesh) return null
      const r = el.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, ctx.camera)
      return ray.intersectObject(ctx.paintMesh, false)[0] ?? null
    }

    const showCursor = (h: THREE.Intersection | null) => {
      const p = propsRef.current
      if (!h || (p.mode !== 'brush3d' && p.mode !== 'paint3d') || !h.face) {
        if (ctx.cursor.visible) ((ctx.cursor.visible = false), (ctx.needsRender = true))
        return
      }
      ctx.cursor.visible = true
      ctx.cursor.position.copy(h.point)
      const n = h.face.normal.clone().transformDirection(ctx.paintMesh!.matrixWorld)
      ctx.cursor.lookAt(h.point.clone().add(n))
      ctx.cursor.scale.setScalar(p.brushRadiusMm / 1000)
      ctx.needsRender = true
    }

    /** Imagem da pincelada de pintura: a cor com o alpha da máscara do pincel 3D. */
    const paintCanvas = (mask: Mask, color: string): HTMLCanvasElement => {
      const c = document.createElement('canvas')
      c.width = engine.width
      c.height = engine.height
      const g = c.getContext('2d')!
      const n = parseInt(color.slice(1), 16)
      const img = g.createImageData(engine.width, engine.height)
      for (let i = 0; i < mask.data.length; i++) {
        const a = mask.data[i]
        if (!a) continue
        img.data[i * 4] = (n >> 16) & 255
        img.data[i * 4 + 1] = (n >> 8) & 255
        img.data[i * 4 + 2] = n & 255
        img.data[i * 4 + 3] = a
      }
      g.putImageData(img, 0, 0)
      return c
    }

    /** Prévia ao vivo da pintura 3D: textura atual + pincelada, sem gravar ainda. */
    const previewPaint = () => {
      if (!stroke?.paint) return
      const p = propsRef.current
      const map = engine.meta.maps.find((m) => m.id === 'TexturePattern') ?? engine.activeMap
      engine.composite(ctx.texCanvas, 'rgba', map)
      const g = ctx.texCanvas.getContext('2d')!
      g.globalAlpha = p.paintOpacity
      g.drawImage(engine.maskedCopy(paintCanvas(stroke.mask, p.paintColor)), 0, 0)
      g.globalAlpha = 1
      ctx.texture.needsUpdate = true
      ctx.needsRender = true
    }

    const applyStroke = () => {
      if (!stroke) return
      if (stroke.paint) return previewPaint()
      const { base, mask, op } = stroke
      let sel: Mask | null
      if (op === 'replace') sel = mask
      else if (!base) sel = op === 'add' ? mask : null
      else sel = base.clone().combine(mask, op)
      engine.setSelection(sel, 'replace')
    }

    const dab = (point: THREE.Vector3) => {
      const p = propsRef.current
      if (!stroke) return
      brushMask3D(p.data.body, p.data.tris, [point.x, point.y, point.z], p.brushRadiusMm / 1000, p.hardness, engine.width, engine.height, stroke.mask)
      stroke.last = point.clone()
    }

    const down = (e: PointerEvent) => {
      const p = propsRef.current
      if (e.button !== 0 || p.mode === 'orbit') return
      const h = hit(e)
      if (!h || !h.uv) return
      e.preventDefault()
      const op = opFromModifiers(e, p.selOp)
      try {
        if (p.mode === 'part') {
          const isl = p.data.islands.triIsland[h.faceIndex ?? -1]
          if (isl === undefined) return
          if (e.altKey) {
            // conta-gotas: a cor pintada nesse ponto (sem o desgaste da prévia)
            const img = engine.flatten('TexturePattern')
            const o = (Math.min(engine.height - 1, Math.floor(h.uv.y * engine.height)) * engine.width + Math.min(engine.width - 1, Math.floor(h.uv.x * engine.width))) * 4
            const px = img.data.subarray(o, o + 3)
            p.onColorPicked?.('#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join(''))
            return
          }
          if (engine.meta.activeMapId !== 'TexturePattern') throw new Error('Troque para o mapa "Padrão / Cor" (o que aparece na arma) para mudar a cor das peças.')
          // só até as quinas (padrão): um friso do carregador ou a borda do poço sem pintar a peça toda
          const m =
            p.partScope === 'peca'
              ? islandMask(p.data.body, p.data.islands, [isl], engine.width, engine.height)
              : (() => {
                  const region = smoothRegion(p.data.body, p.data.islands, h.faceIndex!, 30, p.partScope === 'plana' ? 35 : 180)
                  return rasterizeTriangles(p.data.body, p.data.islands.tris, engine.width, engine.height, (t) => region.has(t))
                })()
          // peça na máscara "sem tinta" oficial: só o Custom Paint Job e o Gunsmith põem cor nela (ver noPaint.ts)
          const np = paintsEverywhere(p.styleCode) ? null : noPaintRef.current
          if (np) {
            let inside = 0
            let total = 0
            for (let i = 0; i < m.data.length; i += 3) {
              if (!m.data[i]) continue
              total++
              const x = i % engine.width
              const y = (i / engine.width) | 0
              if (np.data[Math.min(np.height - 1, Math.floor((y * np.height) / engine.height)) * np.width + Math.min(np.width - 1, Math.floor((x * np.width) / engine.width))] > 127) inside++
            }
            if (total && inside / total > 0.9)
              throw new Error('Esta peça fica na área "sem tinta" do próprio CS2: neste estilo o jogo sempre mostra o metal de fábrica nela. No Custom Paint Job e no Gunsmith ela aceita cor.')
          }
          // cor com a textura do acabamento (veio, pontilhado, trama) + metalicidade e rugosidade dele
          const fin = p.partFinish ?? 'tinta'
          const base = fromHex(p.paintColor)
          const W = engine.width
          const edge = fin === 'borracha' ? edgeDistance(m.data, W, engine.height) : null
          const border = edge ? panelBorder(edge, W) : undefined
          const at = (x: number, y: number) => finishPixel(fin, base, x, y, W, edge ? edge[y * W + x] : Infinity, border)
          engine.fillMask('Cor da peça', m, fin === 'tinta' || fin === 'metal' ? p.paintColor : at)
          if (p.partFinish !== undefined) {
            const label = `Cor da peça (${fin})`
            engine.fillMask(label, m, (x, y) => {
              const v = at(x, y)[3]
              return [v, v, v]
            }, 'TexturePaintMetalness')
            engine.fillMask(label, m, (x, y) => {
              const v = at(x, y)[4]
              return [v, v, v]
            }, 'TexturePaintRoughness')
            // metal e borracha resistem mais ao desgaste; tinta, madeira e carbono gastam como a arte
            const tough = fin === 'metal' || fin === 'escovado' || fin === 'borracha' ? DURABLE_ALPHA : 255
            engine.fillMask(label, m, '#' + tough.toString(16).padStart(2, '0').repeat(3), 'PatternAlpha')
          }
        } else if (p.mode === 'island') {
          const isl = p.data.islands.triIsland[h.faceIndex ?? -1]
          if (isl === undefined) return
          engine.setSelection(islandMask(p.data.body, p.data.islands, [isl], engine.width, engine.height), op)
        } else if (p.mode === 'pin') {
          p.onPinCreated(engine.addPin(h.uv.x * engine.width, h.uv.y * engine.height))
        } else if (p.mode === 'paint3d') {
          const l = engine.activeLayer
          if (engine.meta.activeMapId !== 'TexturePattern') throw new Error('Pintar 3D funciona no mapa "Padrão / Cor" (o que aparece na arma).')
          if (!l || l.locked || !l.visible) throw new Error(l?.locked ? `A camada "${l.name}" está travada.` : 'Escolha uma camada visível para pintar.')
          el.setPointerCapture(e.pointerId)
          stroke = { base: null, mask: new Mask(engine.width, engine.height), op: 'add', last: h.point.clone(), paint: true }
          dab(h.point)
          applyStroke()
        } else if (p.mode === 'brush3d') {
          el.setPointerCapture(e.pointerId)
          stroke = { base: engine.selection, mask: new Mask(engine.width, engine.height), op: op === 'replace' ? 'add' : op, last: h.point.clone(), paint: false }
          if (op === 'replace') stroke.base = null
          dab(h.point)
          applyStroke()
        }
      } catch (err) {
        p.onError((err as Error).message)
      }
    }

    let pending: PointerEvent | null = null
    let moveRaf = 0
    const move = (e: PointerEvent) => {
      pending = e
      if (moveRaf) return
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0
        const ev = pending!
        const h = hit(ev)
        const p = propsRef.current
        showCursor(h)
        p.onHoverPixel(h?.uv ? { x: h.uv.x * engine.width, y: h.uv.y * engine.height } : null)
        if (stroke && h && h.point.distanceTo(stroke.last) > (p.brushRadiusMm / 1000) * 0.3) {
          dab(h.point)
          applyStroke()
        }
      })
    }
    const up = () => {
      const s = stroke
      stroke = null
      if (s?.paint) {
        // grava a pincelada na camada ativa (respeita a seleção; conferido pixel a pixel)
        const b = s.mask.bounds()
        const p = propsRef.current
        if (b)
          try {
            engine.commitStroke(paintCanvas(s.mask, p.paintColor), b, p.paintOpacity, false)
          } catch (err) {
            p.onError((err as Error).message)
          }
      }
    }
    const leave = () => {
      propsRef.current.onHoverPixel(null)
      showCursor(null)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('contextmenu', (e) => e.preventDefault())
    return () => {
      cancelAnimationFrame(moveRaf)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointerleave', leave)
    }
  }, [engine])

  useEffect(() => {
    // muda o tamanho do cursor do pincel imediatamente
    const ctx = ctxRef.current
    if (ctx?.cursor.visible) {
      ctx.cursor.scale.setScalar(brushRadiusMm / 1000)
      ctx.needsRender = true
    }
  }, [brushRadiusMm, hardness, selOp])

  return (
    <div className="bench3d" ref={wrapRef} data-testid="bench3d">
      {finish && <span className="bench-note">Prévia aproximada — a validação final é no Workshop Item Editor</span>}
      {finish && compare && (
        <div className="bench-compare-labels" aria-hidden>
          <span>Atual</span>
          <span>Comparação</span>
        </div>
      )}
      <button className="btn sm bench-reset" onClick={() => ctxRef.current && frame(ctxRef.current)} title="Enquadrar a arma">
        Enquadrar
      </button>
    </div>
  )
})

/** Mapas do Ateliê → texturas da prévia (só os que existem no documento). */
const ARTIST_COLOR: [keyof Pick<ArtistTextures, 'normal' | 'overlay' | 'metal'>, string, boolean][] = [
  ['normal', 'TextureNormal', false],
  ['metal', 'TexturePaintMetalness', false],
  ['overlay', 'TextureOverlay', true]
]
/** Mapas de um canal juntados numa textura: R rugosidade, G perolado, B máscara do overlay, A idade da patina. */
const ARTIST_MASKS: [keyof ArtistTextures['has'], string][] = [
  ['roughness', 'TexturePaintRoughness'],
  ['pearlMask', 'TexturePearlescenceMask'],
  ['overlayMask', 'TextureOverlayMask'],
  ['patinaAge', 'TexturePatinaAgeMask']
]

function updateArtistTextures(ctx: Ctx, engine: AtelierEngine): void {
  const set: ArtistTextures = { normal: null, overlay: null, metal: null, masks: null, has: { roughness: false, pearlMask: false, overlayMask: false, patinaAge: false } }
  for (const [key, mapId, srgb] of ARTIST_COLOR) {
    const map = engine.meta.maps.find((m) => m.id === mapId)
    const cur = ctx.artist.get(mapId)
    if (!map) {
      if (cur) {
        cur.texture.dispose()
        ctx.artist.delete(mapId)
      }
      continue
    }
    let a = cur
    if (!a) {
      const canvas = document.createElement('canvas')
      const texture = new THREE.CanvasTexture(canvas)
      texture.flipY = false
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      a = { canvas, texture }
      ctx.artist.set(mapId, a)
    }
    engine.composite(a.canvas, 'rgba', map)
    a.texture.needsUpdate = true
    set[key] = a.texture
  }
  const present = ARTIST_MASKS.filter(([, id]) => engine.meta.maps.some((m) => m.id === id))
  if (present.length) {
    const w = engine.width
    const h = engine.height
    let tex = ctx.artistMasks
    if (!tex || tex.image.width !== w || tex.image.height !== h) {
      tex?.dispose()
      tex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h)
      tex.colorSpace = THREE.NoColorSpace
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping
      tex.magFilter = THREE.LinearFilter
      tex.minFilter = THREE.LinearMipmapLinearFilter
      tex.generateMipmaps = true
      ctx.artistMasks = tex
    }
    const out = tex.image.data as Uint8Array
    ARTIST_MASKS.forEach(([key, id], c) => {
      const map = engine.meta.maps.find((m) => m.id === id)
      if (!map) {
        for (let i = 0; i < w * h; i++) out[i * 4 + c] = 255
        return
      }
      const px = engine.flatten(id).data
      for (let i = 0; i < w * h; i++) out[i * 4 + c] = px[i * 4]
      set.has[key] = true
    })
    tex.needsUpdate = true
    set.masks = tex
  }
  ctx.artistSet = set
  ctx.finishMat.setArtistTextures(set, ctx.values)
}

/** Vistas prontas: laterais, cima, baixo, inspeção, detalhe e primeira pessoa (aproximada). */
function placeView(ctx: Ctx, view: BenchView): void {
  frame(ctx)
  const t = ctx.controls.target
  const off = ctx.camera.position.clone().sub(t)
  const dist = off.length()
  const size = ctx.bbox.getSize(new THREE.Vector3())
  ctx.camera.up.set(0, 1, 0)
  if (view === 'inspecao') off.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-35)).multiplyScalar(0.75).add(new THREE.Vector3(0, dist * 0.25, 0))
  else if (view === 'detalhe') off.multiplyScalar(0.4)
  else if (view === 'outro-lado') off.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  else if (view === 'cima' || view === 'baixo') {
    off.set(0, view === 'cima' ? dist : -dist, 0)
    // olhando de cima, o "para cima" da tela é o comprimento da arma
    ctx.camera.up.set(size.z >= size.x ? 0 : 1, 0, size.z >= size.x ? -1 : 0)
  } else if (view === 'primeira-pessoa') {
    // atrás da arma, um pouco acima e à direita, olhando para a frente ao longo do comprimento
    const longZ = size.z >= size.x
    const len = longZ ? size.z : size.x
    off.set(longZ ? len * 0.12 : len * 0.62, size.y * 0.55, longZ ? len * 0.62 : len * 0.12)
  }
  ctx.camera.position.copy(t).add(off)
  ctx.camera.lookAt(t)
  ctx.needsRender = true
}

/** Iluminação e ambiente da Bancada. */
function applyLighting(ctx: Ctx, l: BenchLighting): void {
  const sun = ctx.scene.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight | undefined
  const presets: Record<BenchLighting, { sun: number; color: string; pos: [number, number, number]; env: number; bg: string }> = {
    estudio: { sun: 1.2, color: '#ffffff', pos: [2, 3, 2], env: 1, bg: '#15171c' },
    sol: { sun: 3, color: '#fff2d6', pos: [4, 6, 1], env: 0.6, bg: '#8fb3d9' },
    noite: { sun: 0.35, color: '#9fb4ff', pos: [-2, 2, -3], env: 0.25, bg: '#07080c' },
    neutro: { sun: 0, color: '#ffffff', pos: [0, 1, 0], env: 1.4, bg: '#2a2d33' }
  }
  const p = presets[l]
  if (sun) {
    sun.intensity = p.sun
    sun.color.set(p.color)
    sun.position.set(...p.pos)
  }
  ctx.scene.environmentIntensity = p.env
  ctx.scene.background = new THREE.Color(p.bg)
  ctx.needsRender = true
}

/** Enquadra a arma de lado, inteira na tela. */
function frame(ctx: Ctx): void {
  const size = ctx.bbox.getSize(new THREE.Vector3())
  const center = ctx.bbox.getCenter(new THREE.Vector3())
  const radius = size.length() / 2
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(ctx.camera.fov / 2))) * Math.max(1, 1.1 / ctx.camera.aspect)
  ctx.camera.near = radius / 100
  ctx.camera.far = radius * 100
  ctx.camera.position.set(center.x + dist, center.y + radius * 0.15, center.z)
  ctx.camera.up.set(0, 1, 0)
  ctx.camera.updateProjectionMatrix()
  ctx.controls.target.copy(center)
  ctx.controls.update()
  ctx.needsRender = true
}
