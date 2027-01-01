// Atualizações: lista as versões publicadas no GitHub (releases) do repositório configurado,
// baixa o instalador escolhido (inclusive uma versão mais antiga, para voltar), confere o SHA-256
// que o GitHub informa e só então entrega o arquivo para ser aberto. Sem hash, não instala.

import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReleaseInfo, UpdatesInfo } from '@shared/types'
import type { FetchFn } from './ai/providers'

const API = (): string => process.env.FORJA_GITHUB_API ?? 'https://api.github.com'
const DOWNLOAD_HOSTS = [/^github\.com$/, /^objects\.githubusercontent\.com$/, /^release-assets\.githubusercontent\.com$/]

interface RawRelease {
  tag_name?: string
  name?: string
  published_at?: string
  body?: string
  draft?: boolean
  assets?: { name?: string; browser_download_url?: string; size?: number; digest?: string | null }[]
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

export async function listReleases(fetchFn: FetchFn, repo: string, current: string): Promise<UpdatesInfo> {
  if (!repo) throw new Error('Defina em Configurações o repositório do GitHub onde as versões da Forja são publicadas.')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Repositório inválido.')
  const res = await fetchFn(`${API()}/repos/${repo}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Forja' } })
  if (res.status === 404) throw new Error(`Repositório "${repo}" não encontrado no GitHub (ou não é público).`)
  if (!res.ok) throw new Error(`O GitHub respondeu com erro ${res.status}.`)
  const raw = (await res.json()) as RawRelease[]
  const releases: ReleaseInfo[] = raw
    .filter((r) => !r.draft && r.tag_name)
    .map((r) => {
      // a versão tem o instalador e o portátil: o botão de atualizar usa o instalador
      const exes = (r.assets ?? []).filter((a) => /\.exe$/i.test(a.name ?? '') && !/portable/i.test(a.name ?? ''))
      const exe = exes.find((a) => /setup/i.test(a.name ?? '')) ?? exes[0]
      const digest = exe?.digest && /^sha256:[0-9a-f]{64}$/i.test(exe.digest) ? exe.digest.slice(7).toLowerCase() : null
      return {
        version: r.tag_name!.replace(/^v/, ''),
        name: r.name || r.tag_name!,
        date: r.published_at ?? '',
        notes: (r.body ?? '').slice(0, 4000),
        assetName: exe?.name ?? null,
        assetUrl: exe?.browser_download_url ?? null,
        assetSize: exe?.size ?? null,
        sha256: digest
      }
    })
    .sort((a, b) => compareVersions(b.version, a.version))
  return { current, repo, releases }
}

/** Baixa e confere o instalador. Devolve o caminho do arquivo pronto para abrir. */
export async function downloadRelease(fetchFn: FetchFn, release: ReleaseInfo, dir: string): Promise<string> {
  if (!release.assetUrl || !release.assetName) throw new Error('Esta versão não tem instalador (.exe) publicado.')
  if (!release.sha256) throw new Error('O GitHub não informou o SHA-256 deste instalador; por segurança ele não será instalado.')
  const u = new URL(release.assetUrl)
  const testHost = process.env.FORJA_GITHUB_API ? new URL(API()).host : null
  if (!(u.protocol === 'https:' && DOWNLOAD_HOSTS.some((re) => re.test(u.hostname))) && u.host !== testHost) throw new Error('O instalador não vem do GitHub.')
  if (!/^[\w.\- ]+\.exe$/i.test(release.assetName)) throw new Error('Nome de instalador inválido.')
  const res = await fetchFn(release.assetUrl, { headers: { 'User-Agent': 'Forja' } })
  if (!res.ok) throw new Error(`Download falhou (${res.status}).`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (hash !== release.sha256) throw new Error('O arquivo baixado não confere com o SHA-256 do GitHub. Nada foi instalado.')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, release.assetName)
  writeFileSync(file, bytes)
  return file
}
