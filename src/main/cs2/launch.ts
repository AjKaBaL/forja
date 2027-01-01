// Abre o CS2 direto no Workshop Item Editor (mesmas opções do "Launch Workshop Item Tools" da Steam).

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { findCs2, findSteamPath, steamLibraries, workshopToolsPaths } from '../env/steam'

export const ITEM_EDITOR_ARGS = ['-addon', 'workshop_items', '-tools', '-tool', 'cs2_item_editor', '-steam', '-retail', '-sw', '-w', '1280', '-h', '960']

/** Caminho do cs2.exe, ou null se não achar a instalação. */
export async function cs2Exe(): Promise<string | null> {
  const steamPath = await findSteamPath()
  const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
  const exe = cs2 ? workshopToolsPaths(cs2.path).cs2Exe : null
  return exe && existsSync(exe) ? exe : null
}

/** Liga o cs2.exe no Item Editor (a Steam precisa estar aberta). */
export function startItemEditor(exe: string): void {
  spawn(exe, ITEM_EDITOR_ARGS, { cwd: dirname(exe), detached: true, stdio: 'ignore', windowsHide: false }).unref()
}
