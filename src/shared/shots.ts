// Critério das fotos do CS2: poucas, variadas e sem repetidas. Cada foto chega como uma miniatura
// RGB; o que conta é QUANTO DA IMAGEM mudou de verdade (a média de cores engana: o fundo parado
// domina e a mesma pose passa por "diferente").

export const SIG_W = 64
export const SIG_H = 48

export interface ShotSig {
  /** Miniatura SIG_W×SIG_H, 3 bytes por ponto. */
  rgb: Uint8Array
}

/** Parte da imagem (0–1) que mudou visivelmente entre duas fotos, sem o título e a barra do painel. */
export function shotDiff(a: ShotSig, b: ShotSig, limit = 60): number {
  let n = 0
  let changed = 0
  for (let y = 5; y < 44; y++)
    for (let x = 0; x < SIG_W; x++) {
      const i = (y * SIG_W + x) * 3
      const d = Math.abs(a.rgb[i] - b.rgb[i]) + Math.abs(a.rgb[i + 1] - b.rgb[i + 1]) + Math.abs(a.rgb[i + 2] - b.rgb[i + 2])
      n++
      if (d > limit) changed++
    }
  return changed / n
}

/** Foto vazia: o cenário ainda não tinha carregado e a imagem saiu toda preta (ou de uma cor só). */
export function isBlank(s: ShotSig): boolean {
  let n = 0
  let sum = 0
  let sq = 0
  for (let y = 5; y < 44; y++)
    for (let x = 0; x < SIG_W; x++) {
      const i = (y * SIG_W + x) * 3
      const v = (s.rgb[i] + s.rgb[i + 1] + s.rgb[i + 2]) / 3
      n++
      sum += v
      sq += v * v
    }
  const mean = sum / n
  return mean < 8 || Math.sqrt(Math.max(0, sq / n - mean * mean)) < 4
}

/** Duas fotos contam como a mesma quando mudou menos que isto (medido em fotos reais do jogo). */
export const SAME_SHOT = 0.3

/** No roteiro o fundo é sempre o mesmo e só a arma gira: aqui, repetida é a arma que não saiu do lugar. */
export const SAME_POSE = 0.03

/** Quais fotos guardar, na ordem em que foram tiradas: só entra a que é bem diferente das já guardadas. */
export function pickShots(sigs: ShotSig[], opts: { same?: number } = {}): boolean[] {
  const same = opts.same ?? SAME_SHOT
  const kept: ShotSig[] = []
  return sigs.map((s) => {
    if (kept.some((k) => shotDiff(s, k) < same)) return false
    kept.push(s)
    return true
  })
}

/** Tamanho em que a nitidez é medida. */
export const SHARP_W = 640
export const SHARP_H = 480

/**
 * Quanto da foto está nítido (quadradinhos de 10×10 com contorno forte). No Inspect o cenário sai desfocado
 * e só a arma e as mãos ficam nítidas: quanto maior o número, mais arma aparece. `gray` = SHARP_W×SHARP_H.
 * Arma encostada no alto do recorte = ponta cortada (silenciador da USP-S): vale metade, para perder da inteira.
 */
export function sharpArea(gray: Uint8Array): number {
  let cells = 0
  let top = 0
  for (let cy = 86; cy + 10 < 445; cy += 10)
    for (let cx = 0; cx + 10 < SHARP_W; cx += 10) {
      let max = 0
      for (let y = cy; y < cy + 10; y++)
        for (let x = cx; x < cx + 10; x++) {
          const i = y * SHARP_W + x
          max = Math.max(max, Math.abs(gray[i + 1] - gray[i]), Math.abs(gray[i + SHARP_W] - gray[i]))
        }
      if (max > 25) {
        cells++
        if (cy === 86) top++
      }
    }
  return top >= 4 ? cells / 2 : cells
}

/**
 * A melhor foto da animação em mãos: a que mostra mais arma, ou seja, a de lado. Não depende de qual pose é
 * a mais comum (nos rifles é a arma no canto; nas pistolas é a arma erguida). Recebe a `sharpArea` de cada foto.
 */
export function bestInHands(sharp: number[]): number {
  return sharp.length ? sharp.indexOf(Math.max(...sharp)) : -1
}

/** Recorte 16:9 que deixa de fora o título e os botões do painel de inspeção (medidas em 1280×960). */
export function cleanCrop(label: string, w: number, h: number, long = false): { x: number; y: number; width: number; height: number } {
  const s = h / 960
  // em mãos a arma fica embaixo e não há texto; nas outras vistas a descrição da arma começa em ~815;
  // com o personagem, mais perto: do rosto às pernas
  const [top, bottom] = label.startsWith('em_maos') ? [172, 890] : label.startsWith('personagem') ? [150, 712] : [104, 806]
  const height = Math.round((bottom - top) * s)
  // arma comprida: a largura toda (um tico mais largo que 16:9), senão a ponta sai cortada
  const width = long && !label.startsWith('personagem') ? Math.min(w, Math.round(1280 * s)) : Math.min(w, Math.round((height * 16) / 9))
  return { x: Math.round((w - width) / 2), y: Math.round(top * s), width, height }
}

/** Imagens da pasta da skin que vão para a página da Steam (o GIF mostra os desgastes). */
export const SHOT_FILE = /\.(png|jpe?g|gif)$/i

/** Lugar de cada foto na página da Steam: a de lado primeiro, o personagem depois das de mão, o GIF dos desgastes e a folha da linha no fim. */
export function photoRank(name: string): number {
  const kinds = [/_lateral_/, /_frente_/, /_tras_/, /_em_maos_/, /_personagem_/]
  if (/_outro_lado/.test(name)) return 2.5
  const i = kinds.findIndex((k) => k.test(name))
  if (i >= 0) return i
  if (/^foto_/.test(name)) return 6
  return /^desgaste_|\.gif$/i.test(name) ? 7 : 8
}

/** As imagens da pasta na mesma ordem em que ficam na página da Steam. */
export function sortShots(names: string[]): string[] {
  return names.filter((n) => SHOT_FILE.test(n)).sort((a, b) => photoRank(a) - photoRank(b) || (a < b ? -1 : a > b ? 1 : 0))
}

/** A foto que vira a miniatura na lista da Workshop: a de lado (nunca a do outro lado). */
export function coverPhoto(names: string[]): string | null {
  return sortShots(names).find((n) => /_lateral_/.test(n) && !/_outro_lado/.test(n) && !/\.gif$/i.test(n)) ?? null
}

/** Maior recorte 16:9 no meio da foto (a Steam mostra a miniatura em 16:9; fora disso aparecem barras pretas). */
export function coverCrop(w: number, h: number): { x: number; y: number; width: number; height: number } {
  // arma comprida: a foto é um tico mais larga que 16:9; perder alguns pontos de cada lado não corta a arma
  const width = Math.min(w, Math.round((h * 16) / 9))
  const height = Math.min(h, Math.round((width * 9) / 16))
  return { x: Math.round((w - width) / 2), y: Math.round((h - height) / 2), width, height }
}

/** Ordem das fotos na página: as da pasta da skin no lugar certo; as que só estão na Steam ficam por último. */
export function previewOrder(page: { id: string; name: string }[], folder: string[]): string[] {
  const here = new Set(folder)
  const rank = (p: { name: string }) => (here.has(p.name) ? photoRank(p.name) : 100)
  return page
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map((x) => x.p.id)
}

/** A pose calma de uma sequência: a foto mais parecida com todas as outras (um gesto passageiro fica de fora). */
export function calmest(sigs: ShotSig[]): number {
  if (!sigs.length) return -1
  const total = sigs.map((s) => sigs.reduce((sum, o) => sum + shotDiff(s, o), 0))
  return total.indexOf(Math.min(...total))
}
