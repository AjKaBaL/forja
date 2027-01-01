// Fotos extras da skin na página da Steam (o editor do CS2 só manda a capa). A Forja abre a página
// "Imagens e vídeos" do item numa janela própria, com a sessão da Steam guardada só nessa janela.
// Quem entra na conta é a pessoa (senha ou QR code do app da Steam): a Forja nunca vê a senha.
// Depois de entrar, a Forja escolhe cada foto no campo de arquivo da própria página e envia.

import { t } from '@shared/i18n'
import { BrowserWindow } from 'electron'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import { previewOrder } from '@shared/shots'
import { log } from '../log'

export const STEAM_PARTITION = 'persist:steamcommunity'
const COMMUNITY = (): string => process.env.FORJA_STEAM_COMMUNITY ?? 'https://steamcommunity.com'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface PreviewUploadResult {
  uploaded: string[]
  failed: { file: string; reason: string }[]
  /** A ordem das fotos na página ficou como a Forja quer (a de lado primeiro)? */
  ordered: boolean
}

/** Página de imagens do item (onde a Steam aceita fotos extras). */
export function managePreviewsUrl(itemId: string): string {
  return `${COMMUNITY()}/sharedfiles/managepreviews/?id=${encodeURIComponent(itemId)}`
}

export async function uploadPreviews(opts: {
  itemId: string
  files: string[]
  /** Todas as fotos atuais da skin: servem para pôr a página em ordem. */
  folder?: string[]
  hidden: boolean
  /** Quanto esperar a pessoa entrar na Steam. */
  loginTimeoutMs?: number
  onStatus?: (text: string) => void
}): Promise<PreviewUploadResult> {
  if (!/^\d{5,}$/.test(opts.itemId)) throw new Error('Número do item da Workshop inválido.')
  const win = new BrowserWindow({
    width: 1100,
    height: 850,
    show: !opts.hidden,
    title: t('Forja — fotos da skin na Steam'),
    autoHideMenuBar: true,
    webPreferences: { partition: STEAM_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  let closed = false
  win.on('closed', () => (closed = true))
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code, true) as Promise<T>
  const loaded = (timeoutMs: number) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('A página da Steam demorou demais para responder.')), timeoutMs)
      win.webContents.once('did-finish-load', () => (clearTimeout(t), resolve()))
    })
  const result: PreviewUploadResult = { uploaded: [], failed: [], ordered: false }
  try {
    const url = managePreviewsUrl(opts.itemId)
    await win.loadURL(url)
    // espera o campo de enviar imagem: aparece só com a conta dona do item conectada
    opts.onStatus?.('Esperando você entrar na Steam na janela que abriu…')
    const end = Date.now() + (opts.loginTimeoutMs ?? 10 * 60000)
    let askedLogin = false
    for (;;) {
      if (closed) throw new Error('A janela da Steam foi fechada antes de enviar as fotos.')
      const ready = await js<boolean>(`!!document.querySelector('input[type=file]')`).catch(() => false)
      if (ready) break
      if (Date.now() > end) throw new Error('Não deu para entrar na Steam a tempo. Clique de novo e entre na sua conta na janela que abrir.')
      const here = win.webContents.getURL()
      if (!win.webContents.isLoading()) {
        const onLogin = /\/login\//.test(here)
        const needsLogin = !onLogin && (await js<boolean>(`!!document.querySelector('a[href*="/login/"]') && !document.querySelector('#global_actions .user_avatar, a.user_avatar')`).catch(() => false))
        if (needsLogin && !askedLogin) {
          // sem conta conectada o item Oculto aparece como "não existe": abre o login e volta para as imagens depois
          askedLogin = true
          await win.loadURL(`${COMMUNITY()}/login/home/?goto=${encodeURIComponent(`sharedfiles/managepreviews/?id=${opts.itemId}`)}`).catch(() => undefined)
        } else if (!onLogin && !/managepreviews/.test(here) && askedLogin) {
          // depois do login a Steam pode levar para outra página: volta para a de imagens
          await win.loadURL(url).catch(() => undefined)
        }
      }
      await sleep(1500)
    }
    const form = await js<{ action: string; field: string; buttons: string[] }>(`(() => {
      const i = document.querySelector('input[type=file]'); const f = i.form
      return { action: f ? f.action : '', field: i.name, buttons: f ? [...f.querySelectorAll('button,input[type=submit],a')].map((b) => (b.textContent || b.value || '').trim()).filter(Boolean) : [] }
    })()`)
    log('info', `Fotos na Steam: formulário ${form.action} campo=${form.field} botões=${form.buttons.join(' | ')}`)

    // a página aceita vários arquivos por envio (até 8 MB somados): manda em lotes
    const multiple = await js<boolean>(`!!document.querySelector('input[type=file]').multiple`).catch(() => false)
    const batches: string[][] = []
    let cur: string[] = []
    let size = 0
    for (const f of opts.files) {
      const n = statSync(f).size
      if (cur.length && (!multiple || size + n > 7.5 * 1024 * 1024)) {
        batches.push(cur)
        cur = []
        size = 0
      }
      cur.push(f)
      size += n
    }
    if (cur.length) batches.push(cur)
    // só as fotos do item em "Gerenciar imagens" (a página tem outras figuras, como o botão de cada foto)
    const images = () => js<string[]>(`[...document.images].map((i) => i.src).filter((u) => /\\/ugc\\/|\\/preview\\//.test(u))`).catch(() => [] as string[])
    const reload = async () => {
      const back = loaded(60000)
      await win.loadURL(url)
      await back.catch(() => undefined)
    }

    /** Grava a ordem na página (a foto de lado é a que abre o item) e confere depois de recarregar. */
    const sortPreviews = async (folder: string[]): Promise<boolean> => {
      const list = () =>
        js<{ id: string; name: string }[]>(
          `(typeof gPreviewImages === 'undefined' ? [] : [...gPreviewImages]).sort((a, b) => a.sortorder - b.sortorder).map((p) => ({ id: String(p.previewid), name: String(p.filename || '') }))`
        )
      const now = await list()
      if (!now.length) return false
      const want = previewOrder(now, folder)
      const same = (l: { id: string }[]) => l.map((p) => p.id).join() === want.join()
      if (same(now)) return true
      const back = loaded(30000).catch(() => undefined)
      const sent = await js<boolean>(`(() => {
        const f = [...document.forms].find((x) => /setpreviewsortorder/.test(x.action))
        const ids = ${JSON.stringify(want)}
        if (!f || !ids.every((id) => f.elements['previews[' + id + '][sort_order]'])) return false
        ids.forEach((id, i) => { f.elements['previews[' + id + '][sort_order]'].value = i + 1 })
        setTimeout(() => f.submit(), 50)
        return true
      })()`)
      if (!sent) return false
      await back
      await sleep(800)
      await reload()
      return same(await list())
    }

    const target = await js<string>(`document.querySelector('input[type=file]').form?.target || ''`).catch(() => '')
    log('info', `Fotos na Steam: ${opts.files.length} foto(s) em ${batches.length} envio(s); quadro de envio: ${target || '(nenhum)'}; vários por vez: ${multiple}`)
    const dbg = win.webContents.debugger
    dbg.attach('1.3')
    let sent = 0
    for (const batch of batches) {
      if (closed) throw new Error('A janela da Steam foi fechada no meio do envio.')
      opts.onStatus?.(`Enviando as fotos ${sent + 1}–${sent + batch.length} de ${opts.files.length}…`)
      const before = await images()
      const { root } = (await dbg.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
      const { nodeId } = (await dbg.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })) as { nodeId: number }
      if (!nodeId) throw new Error('A página da Steam mudou: não achei onde escolher a foto.')
      // a Steam envia por um quadro escondido (target do formulário): espera ele carregar a resposta.
      // Se o formulário não tiver quadro, a própria página recarrega.
      const done = new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => (off(), reject(new Error('A Steam demorou demais para receber as fotos.'))), 180000)
        const ok = () => (clearTimeout(t), off(), resolve())
        const off = () => win.webContents.off('did-finish-load', ok)
        win.webContents.on('did-finish-load', ok)
        if (target)
          js<boolean>(`new Promise((r) => { const f = document.querySelector('iframe[name=${JSON.stringify(target)}]'); if (f) f.addEventListener('load', () => r(true), { once: true }) })`)
            .then(ok)
            .catch(() => undefined)
      })
      await dbg.sendCommand('DOM.setFileInputFiles', { nodeId, files: batch })
      await sleep(800)
      if (!win.webContents.isLoading()) {
        await js<void>(`(() => {
          const i = document.querySelector('input[type=file]'); i.dispatchEvent(new Event('change', { bubbles: true })); const f = i.form
          if (!f) return
          const b = [...f.querySelectorAll('button,input[type=submit]')].find((x) => /upload|enviar|carregar|adicionar|submit/i.test(x.textContent || x.value || '')) || f.querySelector('button,input[type=submit]')
          if (b) b.click(); else f.submit()
        })()`)
      }
      let reason = ''
      await done.catch((e: Error) => (reason = e.message))
      await sleep(1500)
      await reload()
      const after = await images()
      // foto com o mesmo nome substitui a antiga (muda o endereço, não a quantidade)
      const seen = new Set(before)
      const gained = Math.max(after.length - before.length, new Set(after.filter((u) => !seen.has(u))).size)
      const error = await js<string>(`(document.querySelector('#error_display, .profile_fatalerror_message')?.textContent || '').trim()`).catch(() => '')
      log('info', `Fotos na Steam: lote de ${batch.length} (${batch.map((f) => basename(f)).join(', ')}) — imagens na página ${before.length} → ${after.length}${error ? ` aviso: ${error}` : ''}${reason ? ` (${reason})` : ''}`)
      if (gained >= batch.length && !error) result.uploaded.push(...batch)
      else if (gained > 0 && !error && batch.length > 1) {
        // a Steam descartou alguma sem avisar: ela costuma recusar as mais pesadas
        const bySize = [...batch].sort((a, b) => statSync(a).size - statSync(b).size)
        result.uploaded.push(...bySize.slice(0, gained))
        for (const f of bySize.slice(gained)) result.failed.push({ file: f, reason: 'A Steam descartou esta foto (costuma ser o tamanho do arquivo). Salve em JPG com menos de 1 MB e envie de novo.' })
      } else for (const f of batch) result.failed.push({ file: f, reason: error || reason || 'A Steam não mostrou a foto nova na página.' })
      sent += batch.length
    }
    dbg.detach()
    if (opts.folder && result.uploaded.length) {
      opts.onStatus?.('Colocando as fotos em ordem…')
      result.ordered = await sortPreviews(opts.folder).catch((e: Error) => (log('warn', `Fotos na Steam: não deu para gravar a ordem (${e.message})`), false))
    }
    opts.onStatus?.('')
    return result
  } finally {
    // nos testes fecha; para a pessoa, deixa a página aberta para ela ver as fotos lá
    if (opts.hidden && !closed) win.destroy()
  }
}
