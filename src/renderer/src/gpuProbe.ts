// Teste real de WebGL 2 dentro da janela do app (o mesmo motor que a Bancada 3D vai usar).
import type { EnvCheck } from '@shared/types'

export interface GpuProbe {
  webgl2: boolean
  renderer: string
  maxTextureSize: number
}

export function probeGpu(): GpuProbe {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2')
  if (!gl) return { webgl2: false, renderer: '', maxTextureSize: 0 }
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return { webgl2: true, renderer, maxTextureSize }
}

const DISCRETE = /nvidia|geforce|rtx|gtx|radeon(?!.*graphics)|amd\s+rx|arc\s+a/i

/** Junta a lista de placas (processo principal) com o teste real feito aqui. */
export function gpuCheckFromProbe(base: EnvCheck, probe: GpuProbe): EnvCheck {
  // Remove o código interno do ANGLE: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 ... Direct3D11 ...)" -> nome legível
  const usedName = /ANGLE \([^,]+, ([^,(]+?)(?: \(0x[0-9a-f]+\))?(?: Direct3D|,|\))/i.exec(probe.renderer)?.[1]?.trim() || probe.renderer
  if (!probe.webgl2) {
    return {
      ...base,
      status: 'incompatible',
      detail: `${base.detail} — WebGL 2 indisponível.`,
      action: 'A visualização 3D precisa de WebGL 2. Atualize o driver de vídeo pelo site da NVIDIA, AMD ou Intel.'
    }
  }
  const detail = `Em uso: ${usedName} — WebGL 2 ativo, texturas até ${probe.maxTextureSize}×${probe.maxTextureSize}. ${base.detail}.`
  if (probe.maxTextureSize < 4096) {
    return { ...base, status: 'warning', detail, action: 'A placa em uso não aceita texturas 4096×4096; a prévia 3D pode ficar com menos detalhes.' }
  }
  const hasDiscrete = DISCRETE.test(base.detail)
  if (hasDiscrete && !DISCRETE.test(usedName)) {
    return {
      ...base,
      status: 'warning',
      detail,
      action:
        'O Forja está usando a placa integrada. Para usar a placa dedicada: Configurações do Windows → Sistema → Tela → Gráficos → adicione o Forja e escolha "Alto desempenho".'
    }
  }
  return { ...base, status: 'ok', detail }
}
