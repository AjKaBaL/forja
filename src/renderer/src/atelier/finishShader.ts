// Material da prévia de acabamento (Bancada 3D): o material PBR do Three.js com as texturas
// de composição oficiais da arma, a textura de desgaste e o grunge do CS2.
// A conta de desgaste é a mesma de @shared/finishModel (paintRemoved) — prévia APROXIMADA.
// Os efeitos de estilo (Patina, Case Hardening, Overlay, Halftone, Spray) usam os parâmetros e
// as texturas oficiais, mas a conta que os combina é nossa (o shader do jogo não é público).

import * as THREE from 'three'
import { WEAR_MODEL, type PreviewValues } from '@shared/finishModel'
import { NO_PAINT_ALPHA } from '@shared/noPaint'

// A placa de vídeo aceita no máximo 16 texturas por material: as de um canal só são juntadas
// em canais de uma mesma imagem (ver Bench3D.tsx).
export interface CompositeTextures {
  baseColor: THREE.Texture | null
  /** R = rugosidade original, G = metalicidade original. */
  baseRM: THREE.Texture | null
  /** R = cavidade, G = oclusão, B = sem pintura (nas facas o jogo já entrega assim). */
  cavAoNo: THREE.Texture | null
  masks: THREE.Texture | null
  wear: THREE.Texture | null
  grunge: THREE.Texture | null
  /** Posição 3D de cada ponto do UV (0–1), usada pelos estilos de padrão projetado. */
  position: THREE.Texture | null
}

/** Texturas que vêm dos mapas do Ateliê (pintadas pelo artista). */
export interface ArtistTextures {
  normal: THREE.Texture | null
  overlay: THREE.Texture | null
  /** Metalicidade pintada pelo artista (cinza). */
  metal: THREE.Texture | null
  /** R = rugosidade, G = máscara perolada, B = máscara do overlay, A = idade da patina (cinza). */
  masks: THREE.Texture | null
  has: { roughness: boolean; pearlMask: boolean; overlayMask: boolean; patinaAge: boolean }
}

/** Texturas próprias do estilo (lidas do jogo pelo caminho do .vcompmat). */
export interface StyleTextures {
  /** Rampa de cor do estilo (Case Hardening ou Patina). */
  ramp: THREE.Texture | null
  wear: THREE.Texture | null
  grunge: THREE.Texture | null
}

export type FinishUniformValues = PreviewValues & {
  /** As texturas de composição estão no UV deste corpo do modelo (só o HD). */
  compositeMatchesUv: boolean
  /** Código do estilo (cu, gs, aq...). */
  code: string
}

const pixel = (r: number, g: number, b: number, a = 255): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1)
  t.needsUpdate = true
  return t
}

const COLOR_MODE = { pattern: 0, pbnPattern: 1, pbnWeapon: 2, solid: 3 } as const
const MAPPING = { uv: 0, projected: 1, none: 2 } as const

export function createFinishMaterial(pattern: THREE.Texture, patternAlpha: THREE.Texture) {
  const W = pixel(255, 255, 255)
  const G = pixel(128, 128, 128)
  const K = pixel(0, 0, 0)
  const T = (t: THREE.Texture) => ({ value: t })
  const CAV = pixel(128, 255, 0) // cavidade média, oclusão 1, com pintura
  const uniforms = {
    uPatternAlpha: T(patternAlpha),
    uBaseColor: T(G),
    uBaseRM: T(G),
    uCavAoNo: T(CAV),
    uMasks: T(K),
    uWearTex: T(K),
    uGrunge: T(W),
    uPosition: T(K),
    uArtistMasks: T(W),
    uArtistMetal: T(K),
    uSelTint: T(K),
    uHasSel: { value: 0 },
    uHasMetalMap: { value: 0 },
    uUseMetalTex: { value: 0 },
    uOverlayTex: T(K),
    uRamp: T(W),
    uHasRoughMap: { value: 0 },
    uHasPearlMap: { value: 0 },
    uHasOvMask: { value: 0 },
    uComposite: { value: 0 },
    uHasPos: { value: 0 },
    uColorMode: { value: 0 },
    uMapping: { value: 0 },
    uAlphaDur: { value: 0 },
    uColors: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uPatinaTint: { value: new THREE.Color(1, 1, 1) },
    uPatScale: { value: 1 },
    uPatRot: { value: 0 },
    uPatOffset: { value: new THREE.Vector2() },
    uProjU: { value: new THREE.Vector3(1, 0, 0) },
    uProjV: { value: new THREE.Vector3(0, 1, 0) },
    uProjOrigin: { value: new THREE.Vector3() },
    uProjLen: { value: 1 },
    uWear: { value: 0 },
    uWearScale: { value: 1.6 },
    uWearRot: { value: 0 },
    uWearOffset: { value: new THREE.Vector2() },
    uGrungeScale: { value: 1.6 },
    uGrungeRot: { value: 0 },
    uGrungeOffset: { value: new THREE.Vector2() },
    uDurability: { value: new THREE.Vector4() },
    uMetal: { value: new THREE.Vector4() },
    uRough: { value: 0.3 },
    uRoughByColor: { value: new THREE.Vector4(0.6, 0.6, 0.6, 0.6) },
    uUseRoughByColor: { value: 0 },
    uUseRoughTex: { value: 0 },
    uPearl: { value: 0 },
    uUsePearlMask: { value: 0 },
    uPatina: { value: 0 },
    uPatinaColorize: { value: 1 },
    uPatinaAgeStart: { value: 0 },
    uHasAgeMask: { value: 0 },
    uCH: { value: 0 },
    uCHOffset: { value: 0 },
    uCHPat: { value: 0 },
    uCHGeo: { value: 1 },
    uOverlay: { value: 0 },
    uOverlayStrength: { value: 1 },
    uOverlayBrightness: { value: 1 },
    uOverlayMetal: { value: 0 },
    uOverlayRough: { value: 0.6 },
    uOverlayDur: { value: 0 },
    uOverlayUseMask: { value: 0 },
    uOverlayScale: { value: 1 },
    uOverlayRot: { value: 0 },
    uOverlayOffset: { value: new THREE.Vector2() },
    uHalftone: { value: 0 },
    uHalftoneTh: { value: new THREE.Vector2(0.45, 0.55) },
    uHalftoneRot: { value: new THREE.Vector3() },
    uHalftoneInCavity: { value: 0 },
    uHalftoneCut: { value: 1 },
    uSpray: { value: 0 },
    uSprayBlend: { value: new THREE.Vector2(1, 0) }
  }

  const material = new THREE.MeshStandardMaterial({ map: pattern, side: THREE.DoubleSide })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = 'varying vec2 vFUv;\nvarying vec3 vFPos;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n  vFUv = uv;\n  vFPos = position;')
    void pattern // o padrão entra pelo "map" do próprio material (economiza uma textura)
    shader.fragmentShader =
      FRAGMENT_HEADER +
      shader.fragmentShader
        .replace('#include <map_fragment>', FRAGMENT_ALBEDO)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = fMetal;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAGMENT_PEARL)
  }
  material.customProgramCacheKey = () => 'forja-finish-v6'

  let base: CompositeTextures | null = null
  let style: StyleTextures | null = null
  const applyWearGrunge = () => {
    uniforms.uWearTex.value = style?.wear ?? base?.wear ?? K
    uniforms.uGrunge.value = style?.grunge ?? base?.grunge ?? W
  }

  return {
    material,
    uniforms,
    setTextures(t: CompositeTextures) {
      base = t
      uniforms.uBaseColor.value = t.baseColor ?? G
      uniforms.uBaseRM.value = t.baseRM ?? G
      uniforms.uCavAoNo.value = t.cavAoNo ?? CAV
      uniforms.uMasks.value = t.masks ?? K
      uniforms.uPosition.value = t.position ?? K
      uniforms.uHasPos.value = t.position ? 1 : 0
      applyWearGrunge()
    },
    setStyleTextures(t: StyleTextures) {
      style = t
      uniforms.uRamp.value = t.ramp ?? W
      applyWearGrunge()
    },
    /** Mapas do Ateliê. O normal map entra pelo próprio material (precisa recompilar quando liga/desliga). */
    setArtistTextures(t: ArtistTextures, v: FinishUniformValues | null) {
      uniforms.uArtistMasks.value = t.masks ?? W
      uniforms.uOverlayTex.value = t.overlay ?? K
      uniforms.uArtistMetal.value = t.metal ?? K
      uniforms.uHasMetalMap.value = t.metal ? 1 : 0
      uniforms.uHasRoughMap.value = t.has.roughness ? 1 : 0
      uniforms.uHasPearlMap.value = t.has.pearlMask ? 1 : 0
      uniforms.uHasOvMask.value = t.has.overlayMask ? 1 : 0
      uniforms.uHasAgeMask.value = t.has.patinaAge ? 1 : 0
      const normal = v?.useNormalMap && t.normal ? t.normal : null
      if (normal && v) {
        // Mesmo posicionamento do padrão (escala, rotação, deslocamento) nos estilos que seguem o UV.
        normal.center.set(0.5, 0.5)
        normal.repeat.set(v.patternScale * v.sizeScale, v.patternScale * v.sizeScale)
        normal.rotation = -THREE.MathUtils.degToRad(v.patternRotation)
        normal.offset.set(v.patternOffset[0], v.patternOffset[1])
        normal.wrapS = normal.wrapT = THREE.RepeatWrapping
      }
      if (material.normalMap !== normal) {
        material.normalMap = normal
        // verde para cima (OpenGL, conferido nos exemplos da Valve) numa textura com v = 0 no topo
        material.normalScale.set(1, -1)
        material.needsUpdate = true
      }
    },
    setValues(v: FinishUniformValues) {
      const u = uniforms
      u.uComposite.value = v.compositeMatchesUv ? 1 : 0
      u.uColorMode.value = COLOR_MODE[v.traits.color]
      u.uMapping.value = MAPPING[v.traits.mapping]
      u.uAlphaDur.value = v.traits.alphaDurability ? 1 : 0
      v.colors.forEach((c, i) => u.uColors.value[i]?.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace))
      const tint = v.code === 'aq' || v.code === 'gs' ? v.colors[1] : [255, 255, 255]
      u.uPatinaTint.value.setRGB(tint[0] / 255, tint[1] / 255, tint[2] / 255, THREE.SRGBColorSpace)
      u.uPatScale.value = v.patternScale * v.sizeScale
      u.uPatRot.value = THREE.MathUtils.degToRad(v.patternRotation)
      u.uPatOffset.value.set(...v.patternOffset)
      u.uWear.value = v.wear
      u.uWearScale.value = v.wearScale
      u.uWearRot.value = THREE.MathUtils.degToRad(v.wearRotation)
      u.uWearOffset.value.set(...v.wearOffset)
      u.uGrungeScale.value = v.grungeScale
      u.uGrungeRot.value = THREE.MathUtils.degToRad(v.grungeRotation)
      u.uGrungeOffset.value.set(...v.grungeOffset)
      u.uDurability.value.set(...v.durability)
      u.uMetal.value.set(...v.metalness)
      u.uRough.value = v.roughness
      u.uUseRoughByColor.value = v.roughnessByColor ? 1 : 0
      if (v.roughnessByColor) u.uRoughByColor.value.set(...v.roughnessByColor)
      u.uUseRoughTex.value = v.useRoughnessTexture ? 1 : 0
      u.uUseMetalTex.value = v.useMetalnessTexture ? 1 : 0
      u.uPearl.value = v.pearlescent
      u.uUsePearlMask.value = v.usePearlMask ? 1 : 0
      u.uPatina.value = v.patina && !v.patina.legacy ? 1 : 0
      u.uPatinaColorize.value = v.patina?.colorize ?? 1
      u.uPatinaAgeStart.value = v.patina?.ageStart ?? 0
      u.uCH.value = v.caseHardening ? 1 : 0
      u.uCHOffset.value = v.caseHardening?.offset ?? 0
      u.uCHPat.value = v.caseHardening?.patternInfluence ?? 0
      u.uCHGeo.value = v.caseHardening?.geometricInfluence ?? 1
      const o = v.overlay
      u.uOverlay.value = o ? 1 : 0
      if (o) {
        u.uOverlayStrength.value = o.strength
        u.uOverlayBrightness.value = o.brightness
        u.uOverlayMetal.value = o.metalness
        u.uOverlayRough.value = o.roughness
        u.uOverlayDur.value = o.durability
        u.uOverlayUseMask.value = o.useMask ? 1 : 0
        u.uOverlayScale.value = o.scale * v.sizeScale
        u.uOverlayRot.value = THREE.MathUtils.degToRad(o.rotation)
        u.uOverlayOffset.value.set(...o.offset)
      }
      const h = v.halftone
      u.uHalftone.value = h ? 1 : 0
      if (h) {
        u.uHalftoneTh.value.set(...h.thresholds)
        u.uHalftoneRot.value.set(...h.rotations.map((d) => THREE.MathUtils.degToRad(d)) as [number, number, number])
        u.uHalftoneInCavity.value = h.inCavity ? 1 : 0
        u.uHalftoneCut.value = h.cavityCutoff
      }
      u.uSpray.value = v.sprayBlend ? 1 : 0
      if (v.sprayBlend) u.uSprayBlend.value.set(...v.sprayBlend)
    },
    /** Eixos de reserva da projeção (quando a arma não tem textura de posição): comprimento e altura. */
    setProjection(bbox: THREE.Box3) {
      const size = bbox.getSize(new THREE.Vector3())
      const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
      const ext = [size.x, size.y, size.z]
      const order = [0, 1, 2].sort((a, b) => ext[b] - ext[a])
      const long = order[0]
      const up = long === 1 ? order[1] : 1
      uniforms.uProjU.value.copy(axes[long])
      uniforms.uProjV.value.copy(axes[up]).negate()
      uniforms.uProjOrigin.value.copy(bbox.min)
      uniforms.uProjLen.value = Math.max(1e-6, ext[long])
    },
    /** Seleção do Ateliê tingida por cima da prévia (mostra na arma o que está selecionado). */
    setSelection(t: THREE.Texture | null) {
      uniforms.uSelTint.value = t ?? K
      uniforms.uHasSel.value = t ? 1 : 0
    },
    dispose() {
      material.dispose()
      W.dispose()
      G.dispose()
      K.dispose()
      CAV.dispose()
    }
  }
}

export type FinishMaterial = ReturnType<typeof createFinishMaterial>

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`)

const FRAGMENT_HEADER = /* glsl */ `
varying vec2 vFUv;
varying vec3 vFPos;
uniform sampler2D uPatternAlpha, uBaseColor, uBaseRM, uCavAoNo, uMasks, uWearTex, uGrunge, uPosition, uArtistMasks, uOverlayTex, uRamp, uArtistMetal, uSelTint;
uniform int uHasRoughMap, uHasPearlMap, uHasOvMask, uComposite, uHasPos, uColorMode, uMapping, uAlphaDur, uUseRoughByColor, uUseRoughTex, uUsePearlMask, uHasMetalMap, uUseMetalTex, uHasSel;
uniform int uPatina, uHasAgeMask, uCH, uOverlay, uOverlayUseMask, uHalftone, uHalftoneInCavity, uSpray;
uniform vec3 uColors[4];
uniform vec3 uPatinaTint;
uniform float uPatScale, uPatRot, uWear, uWearScale, uWearRot, uGrungeScale, uGrungeRot, uRough, uPearl, uProjLen;
uniform float uPatinaColorize, uPatinaAgeStart, uCHOffset, uCHPat, uCHGeo;
uniform float uOverlayStrength, uOverlayBrightness, uOverlayMetal, uOverlayRough, uOverlayDur, uOverlayScale, uOverlayRot, uHalftoneCut;
uniform vec2 uPatOffset, uWearOffset, uGrungeOffset, uOverlayOffset, uHalftoneTh, uSprayBlend;
uniform vec3 uProjU, uProjV, uProjOrigin, uHalftoneRot;
uniform vec4 uDurability, uMetal, uRoughByColor;

vec2 forjaXform(vec2 uv, float scale, float rot, vec2 offset) {
  vec2 p = (uv - 0.5) * scale;
  float c = cos(rot), s = sin(rot);
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5 + offset;
}
vec3 forjaHue(vec3 col, float a) {
  const vec3 k = vec3(0.57735);
  float c = cos(a);
  return col * c + cross(k, col) * sin(a) + k * dot(k, col) * (1.0 - c);
}
float forjaLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float forjaDots(vec2 uv, float rot) {
  float c = cos(rot), s = sin(rot);
  vec2 q = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) * 64.0;
  return 0.5 + 0.5 * sin(q.x * 6.2831853) * sin(q.y * 6.2831853);
}
`

const FRAGMENT_ALBEDO = /* glsl */ `
  vec2 fuv = vFUv;
  // O EXR de posição vem de baixo para cima em relação ao UV do glTF (conferido na AK-47: correlação 0,99).
  vec3 posTex = texture2D(uPosition, vec2(fuv.x, 1.0 - fuv.y)).rgb;
  vec2 puv = fuv;
  if (uMapping == 1) {
    if (uHasPos == 1 && uComposite == 1) {
      // Posição oficial normalizada: G = comprimento da arma, B = altura (vista de lado).
      puv = vec2(posTex.g, 1.0 - posTex.b);
    } else {
      vec3 rel = vFPos - uProjOrigin;
      puv = vec2(dot(rel, uProjU), dot(rel, uProjV)) / uProjLen;
    }
  }
  puv = forjaXform(puv, uPatScale, uPatRot, uPatOffset);
  vec4 pat = texture2D(map, puv);
  vec4 artist = texture2D(uArtistMasks, puv);
  float palpha = texture2D(uPatternAlpha, puv).r * 255.0;

  vec3 cavAoNo = texture2D(uCavAoNo, fuv).rgb;
  float cavity = uComposite == 1 ? cavAoNo.r : 0.5;
  float ao = uComposite == 1 ? cavAoNo.g : 1.0;
  float nopaint = uComposite == 1 ? cavAoNo.b : 0.0;
#ifdef USE_NORMALMAP
  // com relevo a placa passaria do limite de 16 texturas (a arma sumia da prévia). Os estilos que aceitam
  // relevo (Patina, Custom Paint Job e Gunsmith) não usam as regiões da arma, então ela sai da conta
  vec3 wmask = vec3(0.0);
#else
  vec3 wmask = uComposite == 1 ? texture2D(uMasks, fuv).rgb : vec3(0.0);
#endif

  vec3 paint = uColors[0];
  vec4 w4 = vec4(1.0, 0.0, 0.0, 0.0);
  if (uColorMode == 0) {
    paint = pat.rgb * uPatinaTint;
  } else if (uColorMode == 1 || uColorMode == 2) {
    vec3 m = uColorMode == 1 ? pat.rgb : wmask;
    if (uSpray == 1) {
      float b = max(uSprayBlend.x, 0.001);
      m = smoothstep(vec3(0.5 - 0.5 * b), vec3(0.5 + 0.5 * b), m);
    }
    if (uHalftone == 1 && (uHalftoneInCavity == 0 || cavity <= uHalftoneCut)) {
      m = vec3(
        smoothstep(uHalftoneTh.x, uHalftoneTh.y, m.r - forjaDots(puv, uHalftoneRot.x) + 0.5),
        smoothstep(uHalftoneTh.x, uHalftoneTh.y, m.g - forjaDots(puv, uHalftoneRot.y) + 0.5),
        smoothstep(uHalftoneTh.x, uHalftoneTh.y, m.b - forjaDots(puv, uHalftoneRot.z) + 0.5));
    }
    paint = mix(paint, uColors[1], m.r); w4 = mix(w4, vec4(0.0, 1.0, 0.0, 0.0), m.r);
    paint = mix(paint, uColors[2], m.g); w4 = mix(w4, vec4(0.0, 0.0, 1.0, 0.0), m.g);
    paint = mix(paint, uColors[3], m.b); w4 = mix(w4, vec4(0.0, 0.0, 0.0, 1.0), m.b);
  }

  if (uPatina == 1) {
    float age = mix(uPatinaAgeStart, 1.0, uHasAgeMask == 1 ? artist.a : 0.0);
    vec3 ramp = texture2D(uRamp, vec2(clamp(age, 0.001, 0.999), 0.5)).rgb;
    paint = mix(paint, clamp(ramp * forjaLum(paint) * 2.0, 0.0, 1.0), uPatinaColorize);
  }
  if (uCH == 1) {
    float along = uHasPos == 1 && uComposite == 1 ? posTex.g : fuv.x;
    float t = fract(uCHOffset + uCHPat * forjaLum(pat.rgb) + uCHGeo * along);
    vec3 ch = texture2D(uRamp, vec2(clamp(t, 0.001, 0.999), 0.5)).rgb;
    paint = uColorMode == 0 ? ch * mix(vec3(1.0), paint * 2.0, 0.5) : ch * paint * 2.0;
  }

  float durability = dot(w4, uDurability);
  bool masked = false;
  if (uAlphaDur == 1) {
    if (palpha < ${f(WEAR_MODEL.durableBelow)}) durability = max(durability, (${f(WEAR_MODEL.durableBelow)} - palpha) / ${f(WEAR_MODEL.durableBelow)});
    masked = abs(palpha - ${f(WEAR_MODEL.maskAlpha)}) <= ${f(WEAR_MODEL.maskTolerance)};
  }

  float paintRough = uUseRoughTex == 1 && uHasRoughMap == 1 ? artist.r : (uUseRoughByColor == 1 ? dot(w4, uRoughByColor) : uRough);
  float paintMetal = uUseMetalTex == 1 && uHasMetalMap == 1 ? texture2D(uArtistMetal, puv).r : dot(w4, uMetal);

  if (uOverlay == 1) {
    vec2 ouv = forjaXform(fuv, uOverlayScale, uOverlayRot, uOverlayOffset);
    vec4 ov = texture2D(uOverlayTex, ouv);
    float a = clamp(ov.a * uOverlayStrength * (uOverlayUseMask == 1 && uHasOvMask == 1 ? texture2D(uArtistMasks, ouv).b : 1.0), 0.0, 1.0);
    paint = mix(paint, ov.rgb * uOverlayBrightness, a);
    paintMetal = mix(paintMetal, uOverlayMetal, a);
    paintRough = mix(paintRough, uOverlayRough, a);
    durability = mix(durability, max(durability, uOverlayDur), a);
  }

  if (uHasSel == 1) paint = mix(paint, vec3(1.0, 0.24, 0.43), texture2D(uSelTint, puv).a * 0.5);

  float wearTex = texture2D(uWearTex, forjaXform(fuv, uWearScale, uWearRot, uWearOffset)).r;
  float score = wearTex * (${f(1 - WEAR_MODEL.cavityWeight)} + ${f(WEAR_MODEL.cavityWeight)} * cavity);
  float threshold = ${f(WEAR_MODEL.start)} - sqrt(max(uWear, 0.0)) * ${f(WEAR_MODEL.strength)} * (1.0 - durability) * (1.0 - durability);
  float fRemoved = smoothstep(threshold, threshold + ${f(WEAR_MODEL.softness)}, score);
  if (uWear * (1.0 - durability) <= 0.0) fRemoved = 0.0;
  // máscara "sem pintura" da arma (na AWP: cano, carregador, apoio do rosto, ferrolho, bipé). No Custom Paint
  // Job e no Gunsmith o jogo pinta essas peças quando o alpha ali é baixo, e a Forja grava baixo ao exportar
  // (noPaint.ts; fórmula do shader do CS2). Nos outros estilos aparece a cor de fábrica
  bool artUv = uColorMode == 0 && uMapping == 0;
  bool noPaintPart = nopaint > 0.5;
  if (masked || (noPaintPart && !artUv)) fRemoved = 1.0;
  else if (noPaintPart && uAlphaDur == 1) {
    fRemoved = smoothstep(0.56, 0.74, (1.0 + wearTex * cavity) * (1.0 + 6.0 * uWear) * smoothstep(0.0, 0.5, min(palpha, ${f(NO_PAINT_ALPHA)}) / 255.0));
    noPaintPart = false;
  }

  vec4 grunge = texture2D(uGrunge, forjaXform(fuv, uGrungeScale, uGrungeRot, uGrungeOffset));
  paint *= mix(vec3(1.0), grunge.rgb, clamp(uWear * ${f(WEAR_MODEL.grungeStrength)} * grunge.a, 0.0, 1.0));
  paint *= ao;

  vec3 base = texture2D(uBaseColor, fuv).rgb;
  diffuseColor.rgb = mix(paint, base, noPaintPart ? 1.0 : fRemoved);

  vec2 baseRM = texture2D(uBaseRM, fuv).rg;
  float fRough = mix(paintRough, baseRM.r, fRemoved);
  float fMetal = mix(paintMetal, baseRM.g, fRemoved);
  float fPaint = 1.0 - fRemoved;
  float fPearlMask = uUsePearlMask == 1 && uHasPearlMap == 1 ? artist.g : 1.0;
`

const FRAGMENT_PEARL = /* glsl */ `
  if (uPearl != 0.0) {
    float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, forjaHue(diffuseColor.rgb, uPearl * (1.0 - ndv) * 0.35), fPaint * fPearlMask);
  }
`
