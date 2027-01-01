import { describe, expect, it } from 'vitest'
import { gpuCheckFromProbe } from '../src/renderer/src/gpuProbe'
import type { EnvCheck } from '../src/shared/types'

const base: EnvCheck = {
  id: 'gpu',
  label: 'Placa de vídeo',
  status: 'pending',
  detail: 'Placas encontradas: NVIDIA GeForce RTX 3050 Laptop GPU; Intel(R) UHD Graphics'
}

describe('gpuCheckFromProbe', () => {
  it('ok quando a placa dedicada está em uso', () => {
    const c = gpuCheckFromProbe(base, {
      webgl2: true,
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025A2) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      maxTextureSize: 16384
    })
    expect(c.status).toBe('ok')
    expect(c.detail).toContain('Em uso: NVIDIA GeForce RTX 3050 Laptop GPU')
  })

  it('avisa quando usa a integrada tendo uma dedicada', () => {
    const c = gpuCheckFromProbe(base, { webgl2: true, renderer: 'ANGLE (Intel, Intel(R) UHD Graphics (0x00009A68) Direct3D11 vs_5_0 ps_5_0, D3D11)', maxTextureSize: 16384 })
    expect(c.status).toBe('warning')
    expect(c.action).toMatch(/Alto desempenho/)
  })

  it('incompatível sem WebGL 2', () => {
    expect(gpuCheckFromProbe(base, { webgl2: false, renderer: '', maxTextureSize: 0 }).status).toBe('incompatible')
  })

  it('aviso quando texturas grandes não cabem', () => {
    const c = gpuCheckFromProbe({ ...base, detail: 'Intel HD' }, { webgl2: true, renderer: 'Intel HD', maxTextureSize: 2048 })
    expect(c.status).toBe('warning')
  })
})
