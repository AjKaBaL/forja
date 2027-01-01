// Integração com o Source2Viewer CLI (ValveResourceFormat, licença MIT), usado como processo auxiliar
// para ler os modelos e arquivos compilados dentro dos .vpk do CS2. Somente leitura: nada no jogo é alterado.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Versão fixada e conferida. Trocar exige atualizar também o hash abaixo. */
export const VRF_VERSION = '20.1'
export const VRF_URL = `https://github.com/ValveResourceFormat/ValveResourceFormat/releases/download/${VRF_VERSION}/cli-windows-x64.zip`
export const VRF_SHA256 = '67aaf8a67a85ca60fd09ff343e62103a4cdf3a2d177fc656231d7d734c5b3aa3'
export const VRF_EXE = 'Source2Viewer-CLI.exe'

/** Procura o leitor: variável FORJA_VRF_CLI, pasta de dados do app, ou a pasta tools/ do app. */
export function findVrfCli(dataDir: string, appRoots: string[]): string | null {
  const candidates = [
    process.env.FORJA_VRF_CLI,
    join(dataDir, 'tools', 'source2viewer', VRF_EXE),
    ...appRoots.map((r) => join(r, 'tools', 'source2viewer', VRF_EXE))
  ]
  for (const c of candidates) if (c && existsSync(c)) return c
  return null
}

export async function vrfVersion(cli: string): Promise<string | null> {
  try {
    const { stdout } = await run(cli, ['--version'], { windowsHide: true, timeout: 30000 })
    const m = /Version:\s*([\d.]+)/.exec(stdout)
    return m ? m[1].split('.').slice(0, 2).join('.') : null
  } catch {
    return null
  }
}

async function vrf(cli: string, args: string[], timeoutMs = 180000): Promise<string> {
  try {
    const { stdout } = await run(cli, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
    return stdout
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string }
    const tail = `${e.stderr ?? ''}\n${e.stdout ?? ''}`.trim().split('\n').slice(-3).join(' ')
    throw new Error(`O leitor de modelos falhou: ${tail || e.message}`)
  }
}

/** Copia um arquivo de texto de dentro do VPK (ex.: scripts/items/items_game.txt) para `outFile`. */
export async function extractFile(cli: string, vpk: string, innerPath: string, outFile: string): Promise<void> {
  mkdirSync(dirname(outFile), { recursive: true })
  const tmp = `${outFile}.tmp-${process.pid}`
  rmSync(tmp, { force: true, recursive: true })
  await vrf(cli, ['-i', vpk, '-f', innerPath, '-o', tmp])
  if (!existsSync(tmp) || !statSync(tmp).isFile()) throw new Error(`"${innerPath}" não foi encontrado nos arquivos do CS2.`)
  renameSync(tmp, outFile)
}

/** Exporta um modelo (.vmdl_c) do VPK como GLB em `outFile`. */
export async function exportModelGlb(cli: string, vpk: string, innerPath: string, outFile: string): Promise<void> {
  const tmpDir = `${outFile}.tmp-${process.pid}`
  rmSync(tmpDir, { force: true, recursive: true })
  mkdirSync(tmpDir, { recursive: true })
  try {
    await vrf(cli, ['-i', vpk, '-f', innerPath, '-o', tmpDir, '-d', '--gltf_export_format', 'glb'])
    const glb = findFiles(tmpDir).find((f) => f.endsWith('.glb') && !f.endsWith('_physics.glb'))
    if (!glb) throw new Error(`O modelo "${innerPath}" não foi encontrado nos arquivos do CS2.`)
    renameSync(glb, outFile)
  } finally {
    rmSync(tmpDir, { force: true, recursive: true })
  }
}

/** Lista os arquivos do VPK que passam no filtro de caminho e extensão. */
export async function listVpk(cli: string, vpk: string, pathFilter: string, ext: string): Promise<string[]> {
  const out = await vrf(cli, ['-i', vpk, '-l', '-f', pathFilter, '-e', ext])
  return out
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0])
    .filter((f) => f && f.endsWith(`.${ext}`))
}

/**
 * Descompila arquivos do VPK (materiais, texturas) para `outDir`. Ao descompilar um material,
 * o leitor também grava as texturas que ele usa como PNG, ao lado do .vmat.
 */
export async function decompileFiles(cli: string, vpk: string, innerPaths: string[], outDir: string): Promise<string[]> {
  mkdirSync(outDir, { recursive: true })
  await vrf(cli, ['-i', vpk, '-f', innerPaths.join(','), '-o', outDir, '-d'])
  return findFiles(outDir)
}

export function findFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? findFiles(join(dir, d.name)) : [join(dir, d.name)]))
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Baixa o leitor do site oficial (GitHub do projeto), confere o hash e descompacta em `targetDir`.
 * Usa o Expand-Archive do próprio Windows para descompactar.
 */
export async function installVrf(targetDir: string, fetchFn: (url: string) => Promise<Uint8Array>): Promise<string> {
  const zipBytes = await fetchFn(VRF_URL)
  const got = sha256(zipBytes)
  if (got !== VRF_SHA256) throw new Error('O arquivo baixado não confere com o oficial (hash diferente). Nada foi instalado.')
  const parent = dirname(targetDir)
  mkdirSync(parent, { recursive: true })
  const zip = join(parent, `source2viewer-${VRF_VERSION}.zip`)
  const staging = `${targetDir}.new`
  writeFileSync(zip, zipBytes)
  rmSync(staging, { recursive: true, force: true })
  try {
    await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:FORJA_ZIP -DestinationPath $env:FORJA_DEST -Force'],
      { windowsHide: true, timeout: 300000, env: { ...process.env, FORJA_ZIP: zip, FORJA_DEST: staging } }
    )
    if (!existsSync(join(staging, VRF_EXE))) throw new Error('O pacote baixado não tem o leitor esperado.')
    rmSync(targetDir, { recursive: true, force: true })
    renameSync(staging, targetDir)
  } finally {
    rmSync(zip, { force: true })
    rmSync(staging, { recursive: true, force: true })
  }
  return join(targetDir, VRF_EXE)
}
