import type { SelectionOp } from '@shared/imaging/mask'
import type { IconName } from '../components/Icon'
import type { ChannelView } from './engine'

export type Tool = 'brush' | 'eraser' | 'gradient' | 'shape' | 'text' | 'move' | 'rect' | 'ellipse' | 'lasso' | 'polylasso' | 'maglasso' | 'wand' | 'island' | 'quickmask' | 'eyedropper' | 'pin' | 'hand'

export interface ToolDef {
  id: Tool
  label: string
  key: string
  shift?: boolean
  icon: IconName
  hint: string
}

export const TOOLS: ToolDef[] = [
  { id: 'brush', label: 'Pincel', key: 'b', icon: 'brush', hint: 'Pinta na camada ativa. Respeita a seleção.' },
  { id: 'eraser', label: 'Borracha', key: 'e', icon: 'eraser', hint: 'Apaga na camada ativa. Respeita a seleção.' },
  { id: 'gradient', label: 'Gradiente', key: 'g', icon: 'gradient', hint: 'Arraste para aplicar um degradê da cor principal para a secundária. Respeita a seleção.' },
  { id: 'shape', label: 'Formas', key: 'r', icon: 'shapes', hint: 'Arraste para desenhar retângulo, elipse ou linha. Shift: proporção 1:1. Respeita a seleção.' },
  { id: 'text', label: 'Texto', key: 't', icon: 'text', hint: 'Clique onde o texto começa e digite. Atenção: texto com erro ou nomes reais são proibidos na Workshop.' },
  { id: 'move', label: 'Mover / transformar', key: 'v', icon: 'move', hint: 'Arraste para mover a camada (ou só o conteúdo selecionado). Escala, rotação e distorção no painel Transformar.' },
  { id: 'rect', label: 'Seleção retangular', key: 'm', icon: 'selRect', hint: 'Arraste. Shift soma, Alt subtrai, Shift+Alt intersecta.' },
  { id: 'ellipse', label: 'Seleção elíptica', key: 'm', shift: true, icon: 'selEllipse', hint: 'Arraste. Shift soma, Alt subtrai.' },
  { id: 'lasso', label: 'Laço', key: 'l', icon: 'lasso', hint: 'Desenhe o contorno à mão livre.' },
  { id: 'polylasso', label: 'Laço poligonal', key: 'l', shift: true, icon: 'polygon', hint: 'Clique ponto a ponto; clique duplo ou Enter fecha, Esc cancela.' },
  { id: 'maglasso', label: 'Laço magnético', key: 'k', icon: 'magnet', hint: 'Clique ponto a ponto: o contorno gruda nas bordas da imagem. Clique duplo ou Enter fecha, Esc cancela.' },
  { id: 'wand', label: 'Varinha mágica', key: 'w', icon: 'wand', hint: 'Clique numa cor para selecionar a área parecida.' },
  { id: 'island', label: 'Ilha UV', key: 'u', icon: 'cube', hint: 'Clique numa parte da arma para selecionar a ilha UV inteira. Precisa do modelo 3D.' },
  { id: 'quickmask', label: 'Pincel de seleção', key: 'q', icon: 'selBrush', hint: 'Pinte a seleção. Alt pinta para remover.' },
  { id: 'eyedropper', label: 'Conta-gotas', key: 'i', icon: 'dropper', hint: 'Clique para pegar uma cor.' },
  { id: 'pin', label: 'Alfinete', key: 'p', icon: 'pin', hint: 'Clique para marcar um problema e escrever uma nota.' },
  { id: 'hand', label: 'Mão', key: 'h', icon: 'hand', hint: 'Arraste para mover a vista (ou segure Espaço).' }
]

export interface ToolOptions {
  color: string
  /** Cor secundária (fim do gradiente, contorno das formas). */
  color2: string
  gradientType: 'linear' | 'radial'
  shapeKind: 'rect' | 'ellipse' | 'line'
  shapeFill: boolean
  shapeStroke: number
  fontSize: number
  fontFamily: string
  fontBold: boolean
  /** Caneta: a pressão muda o tamanho e a opacidade do pincel. */
  pressure: boolean
  brushSize: number
  hardness: number // 0–1
  opacity: number // 0–1
  selOp: SelectionOp
  wandTolerance: number
  wandContiguous: boolean
  channelView: ChannelView
}

export const DEFAULT_OPTIONS: ToolOptions = {
  color: '#d06a2a',
  color2: '#1d3557',
  gradientType: 'linear',
  shapeKind: 'rect',
  shapeFill: true,
  shapeStroke: 8,
  fontSize: 96,
  fontFamily: 'Segoe UI',
  fontBold: true,
  pressure: true,
  brushSize: 40,
  hardness: 0.8,
  opacity: 1,
  selOp: 'replace',
  wandTolerance: 24,
  wandContiguous: true,
  channelView: 'rgba'
}

/** Modo de seleção pelas teclas seguradas (igual ao Photoshop). */
export function opFromModifiers(e: { shiftKey: boolean; altKey: boolean }, fallback: SelectionOp): SelectionOp {
  if (e.shiftKey && e.altKey) return 'intersect'
  if (e.shiftKey) return 'add'
  if (e.altKey) return 'subtract'
  return fallback
}

export function hexToRgba(hex: string): [number, number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16), 255] : [0, 0, 0, 255]
}

export const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
