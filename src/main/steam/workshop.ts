// Referências da Workshop pelos meios oficiais (Steam Web API). Sem raspagem de páginas.
// - Pesquisa (IPublishedFileService/QueryFiles): precisa da chave da Steam Web API do próprio usuário.
// - Detalhes de itens pelo id (ISteamRemoteStorage/GetPublishedFileDetails): público, sem chave.
// Nada baixado das referências é executado; só as imagens de prévia são lidas, e só dos servidores da Steam.

import type { WorkshopItem } from '@shared/types'
import type { FetchFn } from '../ai/providers'

export const CS2_APP_ID = 730
const API = (): string => process.env.FORJA_STEAM_API ?? 'https://api.steampowered.com'

/** Hosts das imagens de prévia da Workshop. */
const PREVIEW_HOSTS = [/^steamuserimages-a\.akamaihd\.net$/, /^images\.steamusercontent\.com$/, /\.steamstatic\.com$/, /\.steamusercontent\.com$/, /^cdn\.akamai\.steamstatic\.com$/]

export function workshopId(input: string): string | null {
  const t = input.trim()
  if (/^\d{4,20}$/.test(t)) return t
  try {
    const u = new URL(t)
    if (!/(^|\.)steamcommunity\.com$/.test(u.hostname)) return null
    const id = u.searchParams.get('id')
    return id && /^\d{4,20}$/.test(id) ? id : null
  } catch {
    return null
  }
}

interface RawItem {
  publishedfileid?: string
  result?: number
  title?: string
  file_description?: string
  short_description?: string
  description?: string
  preview_url?: string
  creator?: string
  tags?: { tag?: string; display_name?: string }[]
  vote_data?: { votes_up?: number; votes_down?: number }
  subscriptions?: number
  time_created?: number
  num_comments_public?: number
  consumer_app_id?: number
  consumer_appid?: number
}

function toItem(r: RawItem): WorkshopItem | null {
  if (!r.publishedfileid || (r.result !== undefined && r.result !== 1)) return null
  return {
    id: String(r.publishedfileid),
    title: r.title ?? '(sem título)',
    description: (r.short_description ?? r.file_description ?? r.description ?? '').slice(0, 2000),
    previewUrl: r.preview_url ?? '',
    url: `https://steamcommunity.com/sharedfiles/filedetails/?id=${r.publishedfileid}`,
    creator: r.creator ?? '',
    tags: (r.tags ?? []).map((t) => t.tag ?? t.display_name ?? '').filter(Boolean),
    votesUp: r.vote_data?.votes_up ?? null,
    votesDown: r.vote_data?.votes_down ?? null,
    subscriptions: r.subscriptions ?? null,
    timeCreated: r.time_created ?? null,
    comments: r.num_comments_public ?? null
  }
}

async function get(fetchFn: FetchFn, url: string, init?: RequestInit): Promise<unknown> {
  let res: Response
  try {
    res = await fetchFn(url, init)
  } catch (e) {
    throw new Error(`Não foi possível acessar a Steam: ${(e as Error).message}`)
  }
  if (res.status === 403 || res.status === 401) throw new Error('A Steam recusou a chave da Web API. Confira a chave em Configurações.')
  if (res.status === 429) throw new Error('Limite de pesquisas da Steam atingido. Espere alguns minutos.')
  if (!res.ok) throw new Error(`A Steam respondeu com erro ${res.status}.`)
  return res.json()
}

/** Pesquisa itens da Workshop do CS2 por texto e tags. */
export async function queryWorkshop(fetchFn: FetchFn, key: string | null, text: string, tags: string[], page: number, mode: 'relevance' | 'trend' | 'recent' = 'relevance'): Promise<{ items: WorkshopItem[]; total: number }> {
  if (!key) throw new Error('A pesquisa usa a Steam Web API com a sua chave. Guarde a chave em Configurações → Steam (é grátis em steamcommunity.com/dev/apikey).')
  const p = new URLSearchParams({
    key,
    appid: String(CS2_APP_ID),
    // 12 = relevância do texto; 0 = mais votados; 3 = em alta (tendência) nos últimos `days` dias; 1 = mais recentes
    query_type: mode === 'trend' ? '3' : mode === 'recent' ? '1' : text.trim() ? '12' : '0',
    ...(mode === 'trend' ? { days: '7', include_recent_votes_only: 'true' } : {}),
    page: String(Math.max(1, Math.min(50, Math.floor(page) || 1))),
    numperpage: '20',
    search_text: text.trim().slice(0, 100),
    return_tags: 'true',
    return_previews: 'true',
    return_vote_data: 'true',
    return_short_description: 'true'
  })
  tags.slice(0, 5).forEach((t, i) => p.set(`requiredtags[${i}]`, t))
  const data = (await get(fetchFn, `${API()}/IPublishedFileService/QueryFiles/v1/?${p}`)) as { response?: { total?: number; publishedfiledetails?: RawItem[] } }
  const items = (data.response?.publishedfiledetails ?? []).map(toItem).filter((x): x is WorkshopItem => !!x)
  return { items, total: data.response?.total ?? items.length }
}

/** Detalhes públicos de itens (não precisa de chave). Também serve para confirmar que uma submissão existe. */
export async function workshopDetails(fetchFn: FetchFn, ids: string[]): Promise<WorkshopItem[]> {
  const clean = [...new Set(ids.map((i) => workshopId(i)).filter((x): x is string => !!x))].slice(0, 50)
  if (!clean.length) throw new Error('Informe o link ou o número de um item da Workshop.')
  const form = new URLSearchParams({ itemcount: String(clean.length) })
  clean.forEach((id, i) => form.set(`publishedfileids[${i}]`, id))
  const data = (await get(fetchFn, `${API()}/ISteamRemoteStorage/GetPublishedFileDetails/v1/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  })) as { response?: { publishedfiledetails?: RawItem[] } }
  return (data.response?.publishedfiledetails ?? []).map(toItem).filter((x): x is WorkshopItem => !!x)
}

/** Baixa a imagem de prévia (só dos servidores da Steam, até 10 MB, só imagens). */
export async function fetchPreview(fetchFn: FetchFn, url: string): Promise<Uint8Array> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new Error('Endereço de imagem inválido.')
  }
  const testHost = process.env.FORJA_STEAM_API ? new URL(API()).host : null
  if (u.protocol !== 'https:' && !(testHost && u.host === testHost)) throw new Error('Só imagens com https.')
  if (!PREVIEW_HOSTS.some((re) => re.test(u.hostname)) && u.host !== testHost) throw new Error('A imagem não é de um servidor da Steam.')
  const res = await fetchFn(url)
  if (!res.ok) throw new Error(`Não foi possível baixar a prévia (${res.status}).`)
  const type = res.headers.get('content-type') ?? ''
  if (!/^image\/(png|jpeg|jpg|gif|webp)/.test(type)) throw new Error('A prévia não é uma imagem.')
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.length > 10 * 1024 * 1024) throw new Error('Prévia grande demais.')
  return buf
}

export interface NewsItem {
  title: string
  url: string
  date: number
  contents: string
  feed: string
}

/** Novidades oficiais do CS2 (Steam News, pública, sem chave). */
export async function cs2News(fetchFn: FetchFn, count = 12): Promise<NewsItem[]> {
  const data = (await get(fetchFn, `${API()}/ISteamNews/GetNewsForApp/v2/?appid=${CS2_APP_ID}&count=${count}&maxlength=500&format=json`)) as {
    appnews?: { newsitems?: { title?: string; url?: string; date?: number; contents?: string; feedlabel?: string }[] }
  }
  return (data.appnews?.newsitems ?? []).map((n) => ({
    title: n.title ?? '',
    url: n.url ?? '',
    date: n.date ?? 0,
    contents: (n.contents ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    feed: n.feedlabel ?? ''
  }))
}
