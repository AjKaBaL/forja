// Antes de usar a IA: confere se o provedor está pronto e, se for pago, mostra o custo estimado e
// pede confirmação. Sem confirmação, nada é enviado.

import type { CostEstimate } from '@shared/types'
import { uiConfirm } from './components/Dialogs'

export async function confirmAiUse(kind: 'text' | 'image', count: number, what: string): Promise<CostEstimate> {
  const st = await window.forja.ai.status()
  const s = kind === 'text' ? st.text : st.image
  if (!s.ready) throw new Error(s.reason ?? 'Provedor de IA não configurado.')
  const est = await window.forja.ai.estimate(kind, count)
  if (est.paid) {
    const cost = est.usd === null ? 'custo desconhecido (informe o preço em Configurações)' : `custo estimado: US$ ${est.usd.toFixed(4)}`
    if (!(await uiConfirm(`${what} usa um serviço PAGO (${s.label}). ${cost}. ${est.note} Continuar?`, 'Usar o serviço pago'))) throw new Error('Cancelado: nada foi enviado ao serviço pago.')
  }
  return est
}

/** PNG → ImageData (sem pré-multiplicar o alpha). */
export async function pngToImageData(bytes: Uint8Array): Promise<ImageData> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  const g = c.getContext('2d')!
  g.drawImage(bmp, 0, 0)
  bmp.close()
  return g.getImageData(0, 0, c.width, c.height)
}

export async function canvasToPng(c: HTMLCanvasElement | OffscreenCanvas): Promise<Uint8Array> {
  const blob = c instanceof OffscreenCanvas ? await c.convertToBlob({ type: 'image/png' }) : await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Falha ao gerar PNG.'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

export const dataUrlOf = (bytes: Uint8Array, type = 'image/png'): string => URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
