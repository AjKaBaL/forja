// Registro simples em arquivo (pasta de dados do app/logs).

import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

let logFile = ''

export function initLog(dataDir: string): string {
  const dir = join(dataDir, 'logs')
  mkdirSync(dir, { recursive: true })
  logFile = join(dir, `forja-${new Date().toISOString().slice(0, 10)}.log`)
  return logFile
}

export function log(level: 'info' | 'warn' | 'error', message: string): void {
  const line = `${new Date().toISOString()} [${level}] ${message}\n`
  if (level === 'error') console.error(line.trim())
  if (!logFile) return
  try {
    appendFileSync(logFile, line)
  } catch {
    // falha ao gravar log não pode derrubar o app
  }
}
