// Verifica o computador: Windows, memória, processador, placa de vídeo e espaço em disco.

import { app } from 'electron'
import { statfsSync } from 'node:fs'
import os from 'node:os'
import type { EnvCheck } from '@shared/types'

const GB = 1024 ** 3

export const MIN_REQUIREMENTS = {
  ramGb: 8,
  recommendedRamGb: 16,
  freeDiskGb: 5,
  logicalCores: 4,
  // Windows 10 = build 10240+; o app foi testado no Windows 11.
  windowsBuild: 10240
}

export function windowsCheck(): EnvCheck {
  if (process.platform !== 'win32') {
    return { id: 'os', label: 'Sistema operacional', status: 'incompatible', detail: `${os.type()} ${os.release()} — o Forja foi feito para Windows.` }
  }
  const build = Number(os.release().split('.')[2] ?? 0)
  const name = build >= 22000 ? 'Windows 11' : 'Windows 10'
  return build >= MIN_REQUIREMENTS.windowsBuild
    ? { id: 'os', label: 'Windows', status: 'ok', detail: `${name} (versão ${os.release()})` }
    : { id: 'os', label: 'Windows', status: 'incompatible', detail: `Versão ${os.release()} é antiga demais. Use Windows 10 ou 11.` }
}

export function memoryCheck(): EnvCheck {
  const total = os.totalmem() / GB
  const free = os.freemem() / GB
  const detail = `${total.toFixed(1)} GB no total, ${free.toFixed(1)} GB livres agora`
  if (total < MIN_REQUIREMENTS.ramGb) {
    return { id: 'ram', label: 'Memória RAM', status: 'incompatible', detail, action: `Mínimo de ${MIN_REQUIREMENTS.ramGb} GB.` }
  }
  if (total < MIN_REQUIREMENTS.recommendedRamGb - 1) {
    return { id: 'ram', label: 'Memória RAM', status: 'warning', detail, action: `Funciona, mas ${MIN_REQUIREMENTS.recommendedRamGb} GB é o recomendado para texturas 2048×2048 com muitas camadas.` }
  }
  return { id: 'ram', label: 'Memória RAM', status: 'ok', detail }
}

export function cpuCheck(): EnvCheck {
  const cpus = os.cpus()
  const model = cpus[0]?.model.trim() ?? 'desconhecido'
  const detail = `${model} — ${cpus.length} núcleos lógicos`
  return cpus.length >= MIN_REQUIREMENTS.logicalCores
    ? { id: 'cpu', label: 'Processador', status: 'ok', detail }
    : { id: 'cpu', label: 'Processador', status: 'warning', detail, action: 'Processadores com menos de 4 núcleos podem deixar filtros e exportação lentos.' }
}

/**
 * Lista as placas de vídeo. O teste real de WebGL 2 é feito na interface (ver gpuProbe no renderer),
 * por isso o status aqui fica "pending" até a interface completar a verificação.
 */
export async function gpuCheck(): Promise<EnvCheck> {
  try {
    const info = (await app.getGPUInfo('complete')) as {
      gpuDevice?: { active?: boolean; driverVersion?: string; deviceString?: string }[]
    }
    const devices = (info.gpuDevice ?? []).filter((d) => d.deviceString)
    const names = devices.map((d) => `${d.deviceString}${d.driverVersion ? ` (driver ${d.driverVersion})` : ''}`)
    return {
      id: 'gpu',
      label: 'Placa de vídeo e aceleração 3D',
      status: 'pending',
      detail: names.length ? `Placas encontradas: ${names.join('; ')}` : 'Nenhuma placa de vídeo identificada pelo sistema.'
    }
  } catch (e) {
    return { id: 'gpu', label: 'Placa de vídeo e aceleração 3D', status: 'pending', detail: `Não foi possível listar as placas: ${(e as Error).message}` }
  }
}

export function diskCheck(dir: string): EnvCheck {
  try {
    const s = statfsSync(dir)
    const free = (s.bavail * s.bsize) / GB
    const detail = `${free.toFixed(1)} GB livres no disco dos projetos (${dir.slice(0, 3)})`
    return free >= MIN_REQUIREMENTS.freeDiskGb
      ? { id: 'disk', label: 'Espaço em disco', status: 'ok', detail }
      : { id: 'disk', label: 'Espaço em disco', status: 'warning', detail, action: `Deixe pelo menos ${MIN_REQUIREMENTS.freeDiskGb} GB livres: cada projeto guarda várias texturas grandes e backups.` }
  } catch (e) {
    return { id: 'disk', label: 'Espaço em disco', status: 'warning', detail: `Não foi possível medir: ${(e as Error).message}` }
  }
}
