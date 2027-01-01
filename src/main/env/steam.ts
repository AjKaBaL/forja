// Detecta Steam, CS2 e o CS2 Workshop Tools sem alterar nada no sistema (somente leitura).

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { promisify } from 'node:util'
import type { FinishStyleInfo, WorkshopEnvironment } from '@shared/types'
import { parseVdf, vdfGet, type VdfObject } from '../parsers/vdf'
import { finishStyleFromTemplate } from '../parsers/vmat'
import { parseVcompmat } from '../parsers/vcompmat'

const run = promisify(execFile)
export const CS2_APP_ID = '730'

/** Caminho da Steam lido do registro do Windows (HKCU\Software\Valve\Steam). */
export async function findSteamPath(): Promise<string | null> {
  if (process.platform !== 'win32') return null
  for (const [hive, value] of [
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath']
  ]) {
    try {
      const { stdout } = await run('reg', ['query', hive, '/v', value], { windowsHide: true })
      const m = new RegExp(`${value}\\s+REG_SZ\\s+(.+)`, 'i').exec(stdout)
      if (m) {
        const p = normalize(m[1].trim())
        if (existsSync(p)) return p
      }
    } catch {
      // chave inexistente: tenta a próxima
    }
  }
  return null
}

/** Lista as bibliotecas da Steam (cada uma pode ter jogos instalados). */
export function steamLibraries(steamPath: string): string[] {
  const libs = new Set<string>([normalize(steamPath)])
  const file = join(steamPath, 'steamapps', 'libraryfolders.vdf')
  if (!existsSync(file)) return [...libs]
  const root = parseVdf(readFileSync(file, 'utf8'))
  const folders = vdfGet(root, 'libraryfolders')
  if (folders && typeof folders !== 'string') {
    for (const entry of Object.values(folders)) {
      const p = typeof entry === 'string' ? entry : vdfGet(entry, 'path')
      if (typeof p === 'string') libs.add(normalize(p))
    }
  }
  return [...libs]
}

export interface Cs2Install {
  path: string
  buildId: string | null
  manifestPath: string
}

export function findCs2(libraries: string[]): Cs2Install | null {
  for (const lib of libraries) {
    const manifestPath = join(lib, 'steamapps', `appmanifest_${CS2_APP_ID}.acf`)
    if (!existsSync(manifestPath)) continue
    const acf = parseVdf(readFileSync(manifestPath, 'utf8'))
    const state = vdfGet(acf, 'AppState') as VdfObject | undefined
    const installdir = vdfGet(state, 'installdir')
    const buildId = vdfGet(state, 'buildid')
    if (typeof installdir !== 'string') continue
    const path = join(lib, 'steamapps', 'common', installdir)
    if (existsSync(path)) {
      return { path, buildId: typeof buildId === 'string' ? buildId : null, manifestPath }
    }
  }
  return null
}

/** O Workshop Tools instala o editor de itens dentro da pasta do CS2. */
export function workshopToolsPaths(cs2Path: string) {
  return {
    itemEditorDll: join(cs2Path, 'game', 'bin', 'win64', 'tools', 'cs2_item_editor.dll'),
    workshopManagerDll: join(cs2Path, 'game', 'bin', 'win64', 'tools', 'cs2_workshop_manager.dll'),
    cs2Exe: join(cs2Path, 'game', 'bin', 'win64', 'cs2.exe'),
    paintKitTemplates: join(cs2Path, 'content', 'csgo', 'workshop', 'paintkits', 'templates')
  }
}

export function scanFinishStyles(templatesDir: string): FinishStyleInfo[] {
  if (!existsSync(templatesDir)) return []
  const styles: FinishStyleInfo[] = []
  for (const file of readdirSync(templatesDir)) {
    if (!file.toLowerCase().endsWith('.vmat')) continue
    try {
      const info = finishStyleFromTemplate(file, readFileSync(join(templatesDir, file), 'utf8'))
      if (info) styles.push(info)
    } catch {
      // template ilegível: ignorado, aparece como ausente no relatório
    }
  }
  // Parâmetros do Workshop Item Editor: cada .vcompmat aponta para o template .vmat que usa.
  for (const file of readdirSync(templatesDir)) {
    if (!file.toLowerCase().endsWith('.vcompmat')) continue
    try {
      const spec = parseVcompmat(file, readFileSync(join(templatesDir, file), 'utf8'))
      const style = styles.find((st) => st.templateFile.toLowerCase() === spec.templateVmat?.toLowerCase())
      if (style && !style.spec) style.spec = spec
    } catch {
      // .vcompmat ilegível: o estilo fica sem parâmetros e o Laboratório avisa
    }
  }
  const variantOrder = { base: 0, extended: 1, case_hardening: 2, halftone: 3 }
  return styles.sort((a, b) => a.paintStyle - b.paintStyle || variantOrder[a.variant] - variantOrder[b.variant])
}

export async function detectWorkshopEnvironment(): Promise<WorkshopEnvironment> {
  const steamPath = await findSteamPath()
  const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
  const tools = cs2 ? workshopToolsPaths(cs2.path) : null
  const workshopToolsInstalled = !!tools && existsSync(tools.itemEditorDll)
  const templatesOk = !!tools && existsSync(tools.paintKitTemplates)
  return {
    steamPath,
    cs2Path: cs2?.path ?? null,
    cs2BuildId: cs2?.buildId ?? null,
    workshopToolsInstalled,
    paintKitTemplatesPath: templatesOk ? tools!.paintKitTemplates : null,
    finishStyles: templatesOk ? scanFinishStyles(tools!.paintKitTemplates) : []
  }
}
