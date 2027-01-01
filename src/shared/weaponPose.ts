// Foto do personagem: qual pose da sequência mostra melhor a arma. O personagem do CS2 muda de pose sozinho
// (cruza os braços, encosta a arma na perna, levanta a pistola) e na maior parte do tempo esconde a arma.
// A conta aprende como é ESTA skin pelas fotos da arma (de lado, frente, trás) e procura esse desenho nas
// fotos do personagem: cor, média ao redor e contraste ao redor. Só a cor não basta: fita preta parece luva.

/** Tamanho em que as fotos (quadro inteiro do jogo, 4:3) são comparadas. */
export const POSE_W = 320
export const POSE_H = 240

export interface PoseFrame {
  /** Foto em POSE_W×POSE_H, 3 bytes por ponto. */
  rgb: Uint8Array
}

export interface PoseScore {
  /** Quanto da arma aparece. */
  score: number
  /** Altura média da arma no quadro (0 = alto, 1 = pé). */
  height: number
}

const N = POSE_W * POSE_H
const FEATURES = 26
/** Tamanho da vizinhança que conta como "ao redor". */
const AROUND = 9

/** Média de cada ponto com os vizinhos (janela k×k). */
function boxMean(src: Float64Array, k: number): Float64Array {
  const r = k >> 1
  const w1 = POSE_W + 1
  const sum = new Float64Array(w1 * (POSE_H + 1))
  for (let y = 0; y < POSE_H; y++) {
    let row = 0
    for (let x = 0; x < POSE_W; x++) {
      row += src[y * POSE_W + x]
      sum[(y + 1) * w1 + x + 1] = sum[y * w1 + x + 1] + row
    }
  }
  const out = new Float64Array(N)
  for (let y = 0; y < POSE_H; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(POSE_H, y + r + 1)
    for (let x = 0; x < POSE_W; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(POSE_W, x + r + 1)
      out[y * POSE_W + x] = (sum[y1 * w1 + x1] - sum[y0 * w1 + x1] - sum[y1 * w1 + x0] + sum[y0 * w1 + x0]) / ((y1 - y0) * (x1 - x0))
    }
  }
  return out
}

const inside = (i: number, x0: number, x1: number, y0: number, y1: number): boolean => {
  const x = i % POSE_W
  const y = (i / POSE_W) | 0
  return x >= x0 && x < x1 && y >= y0 && y < y1
}

/** Parte da foto que é arma: o que muda entre os ângulos (o cenário fica parado). */
function weaponMask(a: PoseFrame, others: PoseFrame[]): Uint8Array {
  const m = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    if (!inside(i, 6, 314, 27, 200)) continue
    let least = Infinity
    for (const o of others) least = Math.min(least, Math.abs(a.rgb[i * 3] - o.rgb[i * 3]) + Math.abs(a.rgb[i * 3 + 1] - o.rgb[i * 3 + 1]) + Math.abs(a.rgb[i * 3 + 2] - o.rgb[i * 3 + 2]))
    if (least > 70 && least !== Infinity) m[i] = 1
  }
  return m
}

/** Personagem e arma: a parte nítida (o cenário do Inspect sai desfocado), com os buracos preenchidos. */
function sharpMask(f: PoseFrame): Uint8Array {
  const edge = new Float64Array(N)
  const lum = (i: number) => (f.rgb[i * 3] + f.rgb[i * 3 + 1] + f.rgb[i * 3 + 2]) / 3
  for (let y = 0; y < POSE_H - 1; y++)
    for (let x = 0; x < POSE_W - 1; x++) {
      const i = y * POSE_W + x
      const v = lum(i)
      if (Math.max(Math.abs(lum(i + 1) - v), Math.abs(lum(i + POSE_W) - v)) > 14) edge[i] = 1
    }
  const near = boxMean(edge, 7)
  // o que dá para alcançar a partir da borda sem cruzar parte nítida é cenário
  const outside = new Uint8Array(N)
  const stack: number[] = []
  const visit = (i: number) => {
    if (outside[i] || near[i] > 0.22) return
    outside[i] = 1
    stack.push(i)
  }
  for (let x = 0; x < POSE_W; x++) (visit(x), visit(N - 1 - x))
  for (let y = 0; y < POSE_H; y++) (visit(y * POSE_W), visit(y * POSE_W + POSE_W - 1))
  while (stack.length) {
    const i = stack.pop()!
    const x = i % POSE_W
    if (x > 0) visit(i - 1)
    if (x < POSE_W - 1) visit(i + 1)
    if (i >= POSE_W) visit(i - POSE_W)
    if (i < N - POSE_W) visit(i + POSE_W)
  }
  const m = new Uint8Array(N)
  for (let i = 0; i < N; i++) if (!outside[i] && inside(i, 60, 260, 34, 200)) m[i] = 1
  return m
}

/** Medidas de cada ponto da máscara, uma linha de FEATURES números por ponto. */
function features(f: PoseFrame, mask: Uint8Array): { index: number[]; x: Float64Array } {
  const index: number[] = []
  for (let i = 0; i < N; i++) if (mask[i]) index.push(i)
  const den = boxMean(Float64Array.from(mask), AROUND)
  // média e desvio ao redor, só com os pontos da máscara
  const stats = (get: (i: number) => number) => {
    const v = new Float64Array(N)
    const v2 = new Float64Array(N)
    for (const i of index) {
      const g = get(i)
      v[i] = g
      v2[i] = g * g
    }
    const mean = boxMean(v, AROUND)
    const sq = boxMean(v2, AROUND)
    return { mean: (i: number) => mean[i] / den[i], sd: (i: number) => Math.sqrt(Math.max(0, sq[i] / den[i] - (mean[i] / den[i]) ** 2)) }
  }
  const color = [0, 1, 2].map((c) => stats((i) => f.rgb[i * 3 + c]))
  const gray = (i: number) => (f.rgb[i * 3] + f.rgb[i * 3 + 1] + f.rgb[i * 3 + 2]) / 3
  const chroma = [0, 2].map((c) => stats((i) => f.rgb[i * 3 + c] - gray(i)))
  const x = new Float64Array(index.length * FEATURES)
  index.forEach((i, r) => {
    const o = r * FEATURES
    for (let c = 0; c < 3; c++) {
      x[o + c] = f.rgb[i * 3 + c] / 64
      x[o + 3 + c] = color[c].mean(i) / 64
      x[o + 6 + c] = color[c].sd(i) / 64
    }
    for (let c = 0; c < 2; c++) x[o + 9 + c] = chroma[c].sd(i) / 64
    for (let c = 0; c < 11; c++) x[o + 11 + c] = x[o + c] ** 2
    for (let c = 0; c < 3; c++) x[o + 22 + c] = x[o + 3 + c] * x[o + 6 + c]
    x[o + 25] = 1
  })
  return { index, x }
}

/** Resolve A·t = b (A simétrica e positiva), por eliminação com pivô. */
function solve(a: Float64Array, b: Float64Array, n: number): Float64Array {
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r
    if (p !== c) {
      for (let k = 0; k < n; k++) [a[c * n + k], a[p * n + k]] = [a[p * n + k], a[c * n + k]]
      ;[b[c], b[p]] = [b[p], b[c]]
    }
    for (let r = c + 1; r < n; r++) {
      const q = a[r * n + c] / a[c * n + c]
      if (!q) continue
      for (let k = c; k < n; k++) a[r * n + k] -= q * a[c * n + k]
      b[r] -= q * b[c]
    }
  }
  const t = new Float64Array(n)
  for (let r = n - 1; r >= 0; r--) {
    let v = b[r]
    for (let k = r + 1; k < n; k++) v -= a[r * n + k] * t[k]
    t[r] = v / a[r * n + r]
  }
  return t
}

/**
 * Nota de cada foto do personagem. `weapon` = fotos só da arma, a de lado primeiro, todas no mesmo cenário
 * (precisa de duas ou mais para separar a arma do fundo). Devolve null quando não dá para aprender a skin.
 */
export function weaponPoses(weapon: PoseFrame[], character: PoseFrame[]): PoseScore[] | null {
  if (weapon.length < 2 || !character.length) return null
  const pos = weapon.map((w, i) => features(w, weaponMask(w, i === 0 ? weapon.slice(1) : [weapon[0]])))
  const chars = character.map((c) => features(c, sharpMask(c)))
  const count = (l: { index: number[] }[], every: number) => l.reduce((s, f) => s + Math.ceil(f.index.length / every), 0)
  const step = Math.max(1, Math.floor(chars.length / 8))
  const neg = chars.filter((_, i) => i % step === 0)
  const np = count(pos, 1)
  const nn = count(neg, 3)
  if (np < 200 || nn < 200) return null

  // mínimos quadrados com pesos: arma = +1, personagem = −1, cada lado valendo o mesmo
  const a = new Float64Array(FEATURES * FEATURES)
  const b = new Float64Array(FEATURES)
  const add = (f: { index: number[]; x: Float64Array }, every: number, y: number, w: number) => {
    for (let r = 0; r < f.index.length; r += every) {
      const o = r * FEATURES
      for (let i = 0; i < FEATURES; i++) {
        const v = f.x[o + i] * w
        b[i] += v * y
        for (let j = 0; j < FEATURES; j++) a[i * FEATURES + j] += v * f.x[o + j]
      }
    }
  }
  for (const f of pos) add(f, 1, 1, 1 / np)
  for (const f of neg) add(f, 3, -1, 1 / nn)
  for (let i = 0; i < FEATURES; i++) a[i * FEATURES + i] += 1e-4
  const t = solve(a, b, FEATURES)

  return chars.map((f) => {
    const e = new Float64Array(N).fill(-1)
    f.index.forEach((i, r) => {
      let v = 0
      for (let k = 0; k < FEATURES; k++) v += f.x[r * FEATURES + k] * t[k]
      e[i] = v
    })
    const smooth = boxMean(e, 5)
    let score = 0
    let sum = 0
    for (const i of f.index) {
      const v = Math.max(0, smooth[i])
      score += v
      sum += v * ((i / POSE_W) | 0)
    }
    return { score, height: score ? sum / score / POSE_H : 0 }
  })
}

/** Abaixo desta altura do quadro a arma está ao lado da perna, não na frente do peito. */
export const LOW_WEAPON = 0.52

/**
 * Recorte 16:9 da foto do personagem, sem o título (até 103) nem a descrição do painel (a partir de 812),
 * em pixels de 1280×960. Pistola: sobe até o silenciador erguido. Arma ao lado da perna: desce até a ponta do cano.
 */
export function characterCrop(w: number, h: number, opts: { pistol?: boolean; low?: boolean } = {}): { x: number; y: number; width: number; height: number } {
  const s = h / 960
  const [top, bottom] = opts.pistol ? [112, 612] : opts.low ? [172, 792] : [150, 712]
  const height = Math.round((bottom - top) * s)
  const width = Math.min(w, Math.round((height * 16) / 9))
  // o personagem fica um pouco à esquerda do meio do quadro
  const x = Math.round(Math.max(0, Math.min(w - width, w / 2 - 20 * s - width / 2)))
  return { x, y: Math.round(top * s), width, height }
}
