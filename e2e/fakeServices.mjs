// Servidor local SÓ PARA O TESTE AUTOMÁTICO: responde como os serviços externos (provedor de IA
// compatível com OpenAI, Automatic1111, Steam Web API e GitHub releases) para o teste exercitar o
// app de ponta a ponta sem internet e sem custo. Não faz parte do app.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { deflateSync, crc32 } from 'node:zlib'

/** PNG RGBA simples (cor sólida com um degradê, para análises terem o que medir). */
export function makePng(w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) raw.set(fn(x, y), y * (w * 4 + 1) + 1 + x * 4)
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

export async function startFakeServices() {
  const calls = []
  const texture = makePng(256, 256, (x, y) => [40 + (x % 64) * 2, 90 + (y % 32) * 3, 160, 255])
  const inpainted = makePng(256, 256, () => [200, 60, 60, 255])
  const preview = makePng(320, 200, (x) => (x < 160 ? [20, 30, 200, 255] : [230, 200, 40, 255]))
  const installer = Buffer.from('MZ instalador de teste da Forja')
  const sha = createHash('sha256').update(installer).digest('hex')
  let base = ''
  let sourceReads = 0
  const stats = { reviews: 0, failImages: 0, images: 0, previews: [], sent: [], previewPageHits: 0 }
  const item = (id, title) => ({ publishedfileid: id, result: 1, title, short_description: 'Referência de teste', preview_url: `${base}/preview/${id}.png`, creator: '76561190000000000', tags: [{ tag: 'AK-47' }], vote_data: { votes_up: 120, votes_down: 8 }, subscriptions: 900, time_created: 1700000000 })

  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const url = new URL(req.url, base)
      calls.push(`${req.method} ${url.pathname}`)
      const json = (o) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)))
      if (url.pathname === '/v1/models') return json({ data: [{ id: 'modelo-teste' }] })
      if (url.pathname === '/v1/chat/completions') {
        const msgs = JSON.parse(body).messages
        const sys = msgs[0].content
        if (sys.includes('revisor de arte')) {
          // revisão da arte: a primeira rodada pede melhoria, a segunda aprova
          stats.reviews++
          return json({ choices: [{ message: { content: JSON.stringify(stats.reviews % 2 ? { score: 5, problems: ['ponto focal fraco', 'pouco contraste'], improvedPrompt: 'glowing enchanted rose in a glass dome, strong rim light' } : { score: 10, problems: [], improvedPrompt: '' }) } }] })
        }
        if (sys.includes('Você ajuda a descrever skins'))
          return json({ choices: [{ message: { content: JSON.stringify({ main: 'ondas geométricas em degraus, grandes e nítidas', scene: 'mar noturno', colors: 'azul profundo, amarelo e branco' }) } }] })
        if (sys.includes('Steam Workshop page'))
          return json({ choices: [{ message: { content: JSON.stringify({ options: ['Unleash the vibrant power of the ocean with this stunning skin.', 'Blue waves cut into steps on an AK. The yellow took me three tries.'] }) } }] })
        if (sys.includes('diretor de arte'))
          return json({ choices: [{ message: { content: JSON.stringify({ title: 'Maré Geométrica', description: 'Ondas geométricas em camadas, com contraste forte entre azul profundo e amarelo.', palettes: [{ name: 'Oceano', colors: ['#0b1d3a', '#1f6feb', '#f2c94c', '#e8e8e8'] }, { name: 'Coral', colors: ['#3a0b1d', '#eb1f6f', '#4cf2c9'] }], elements: ['ondas em degraus', 'losangos'], texturePrompt: 'geometric waves pattern, flat colors', variations: ['versão noturna'] }) } }] })
        return json({ choices: [{ message: { content: JSON.stringify({ reply: 'O detalhe no canto superior pode sumir de longe. Marquei um ponto para revisar.', actions: [{ type: 'pin', x: 300, y: 300, text: 'Revisar detalhe pequeno' }, { type: 'select', x: 100, y: 100, w: 200, h: 120, label: 'Faixa para aumentar o contraste' }] }) } }] })
      }
      // serviço de imagem fora do ar (para testar que a skin não sai cinza)
      if (url.pathname === '/sdapi/v1/txt2img') stats.images++
      if (url.pathname === '/sdapi/v1/txt2img' && stats.failImages > 0) return (stats.failImages--, res.writeHead(500), res.end('fora do ar'))
      if (url.pathname === '/sdapi/v1/txt2img') return json({ images: [texture.toString('base64')] })
      if (url.pathname === '/sdapi/v1/img2img') return json({ images: [inpainted.toString('base64')] })
      if (url.pathname === '/sdapi/v1/sd-models') return json([{ title: 'modelo-teste' }])
      if (url.pathname.startsWith('/IPublishedFileService/QueryFiles')) {
        if (url.searchParams.get('key') !== 'CHAVE-STEAM-TESTE') return (res.writeHead(403), res.end())
        return json({ response: { total: 2, publishedfiledetails: [item('3000000001', 'Neon Teste'), item('3000000002', 'Onda Teste')] } })
      }
      if (url.pathname.startsWith('/ISteamRemoteStorage/GetPublishedFileDetails')) {
        const ids = [...new URLSearchParams(body).entries()].filter(([k]) => k.startsWith('publishedfileids')).map(([, v]) => v)
        return json({ response: { publishedfiledetails: ids.map((id) => (id === '3000000555' ? { publishedfileid: id, result: 9 } : item(id, id === '3000000099' ? 'Minha Submissão Teste' : `Item ${id}`))) } })
      }
      if (url.pathname.startsWith('/source/')) {
        // página oficial simulada: muda de conteúdo na segunda leitura
        sourceReads++
        return (res.writeHead(200, { 'content-type': 'text/html' }), res.end(`<html><body><h1>Guia</h1><p>versão ${sourceReads > 1 ? 2 : 1}</p></body></html>`))
      }
      if (url.pathname.startsWith('/ISteamNews/GetNewsForApp'))
        return json({ appnews: { newsitems: [{ title: 'Atualização do CS2 (teste)', url: 'https://www.counter-strike.net/news', date: 1762700000, contents: 'Novas coleções e ajustes.', feedlabel: 'Counter-Strike 2' }] } })
      // página "Imagens e vídeos" da Steam: na 1ª visita pede login (a página se recarrega sozinha)
      if (url.pathname === '/sharedfiles/managepreviews/') {
        stats.previewPageHits++
        const html =
          stats.previewPageHits === 1
            ? '<html><body><p>Entrar na Steam</p><script>setTimeout(() => location.reload(), 400)</script></body></html>'
            : `<html><body><h1>Imagens</h1>${stats.previews.map((f) => `<img src="/preview/1.png" alt="${f}">`).join('')}<script>gPreviewImages = ${JSON.stringify(stats.previews.map((f, i) => ({ previewid: String(700 + stats.sent.indexOf(f)), sortorder: i + 1, filename: f })))}</script><form method="post" action="/sharedfiles/setpreviewsortorder"><input type="hidden" name="id" value="${url.searchParams.get('id')}">${stats.previews.map((f, i) => `<input type="hidden" name="previews[${700 + stats.sent.indexOf(f)}][sort_order]" value="${i + 1}">`).join('')}</form><form id="PreviewImageUploadForm" method="post" enctype="multipart/form-data" action="/sharedfiles/addpreview"><input type="hidden" name="id" value="${url.searchParams.get('id')}"><input type="file" name="file" multiple><button type="submit">Upload</button></form></body></html>`
        return (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(html))
      }
      if (url.pathname === '/sharedfiles/addpreview' && req.method === 'POST') {
        // a Steam não garante a ordem do envio: aqui as fotos entram de trás para a frente
        for (const m of [...body.matchAll(/filename="([^"]+)"/g)].reverse()) (stats.previews.push(m[1]), stats.sent.push(m[1]))
        const id = /name="id"\r\n\r\n(\d+)/.exec(body)?.[1] ?? ''
        return (res.writeHead(302, { location: `/sharedfiles/managepreviews/?id=${id}` }), res.end())
      }
      if (url.pathname === '/sharedfiles/setpreviewsortorder' && req.method === 'POST') {
        const q = new URLSearchParams(body)
        const place = (f) => Number(q.get(`previews[${700 + stats.sent.indexOf(f)}][sort_order]`))
        stats.previews.sort((a, b) => place(a) - place(b))
        return (res.writeHead(302, { location: `/sharedfiles/managepreviews/?id=${q.get('id')}` }), res.end())
      }
      if (url.pathname.startsWith('/preview/')) return (res.writeHead(200, { 'content-type': 'image/png' }), res.end(preview))
      if (url.pathname === '/repos/AjKaBaL/forja/releases')
        return json([{ tag_name: 'v9.9.0', name: 'Forja 9.9.0', published_at: '2026-11-10T00:00:00Z', body: 'teste', assets: [{ name: 'Forja-Setup-9.9.0.exe', browser_download_url: `${base}/dl/Forja-Setup-9.9.0.exe`, size: installer.length, digest: `sha256:${sha}` }] }])
      if (url.pathname === '/dl/Forja-Setup-9.9.0.exe') return (res.writeHead(200, { 'content-type': 'application/octet-stream' }), res.end(installer))
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
  return { base, calls, stats, close: () => new Promise((r) => server.close(r)) }
}

/**
 * CS2 falso para o teste: escuta como o console remoto do jogo (vconsole), diz qual skin está no
 * Inspect e, a cada "png_screenshot <nome>", grava uma foto em `dir` e avisa que salvou. As fotos
 * de "em_maos" são quase todas a pose parada; só a 20ª é diferente (a arma erguida).
 */
export async function startFakeVcon(dir) {
  const net = await import('node:net')
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const state = { port: 0, commands: [], inspect: 'ak_47_teste_automatico_ak', dir, close: () => undefined }
  const pkt = (type, text) => {
    const body = Buffer.concat([Buffer.alloc(28), Buffer.from(text + '\0', 'utf8')])
    const head = Buffer.alloc(12)
    head.write(type, 0, 'ascii')
    head.writeUInt16BE(0xd4, 4)
    head.writeUInt32BE(12 + body.length, 6)
    return Buffer.concat([head, body])
  }
  let n = 0
  let hands = 0
  const server = net.createServer((sock) => {
    sock.write(Buffer.concat([pkt('AINF', 'x'), pkt('PRNT', 'Build Game Items: Completed.'), pkt('PRNT', `Inspect: ${state.inspect}`), pkt('PRNT', '=============== End VConsole Buffered Messages ===============')]))
    let buf = Buffer.alloc(0)
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      while (buf.length >= 12) {
        const len = buf.readUInt32BE(6)
        if (buf.length < len) break
        const cmd = buf.subarray(12, len).toString('utf8').replace(/\0+$/, '')
        buf = buf.subarray(len)
        state.commands.push(cmd)
        if (cmd === 'find ui_inspect_bkgnd_map') sock.write(pkt('PRNT', 'ui_inspect_bkgnd_map_TESTE de_dust2 warehouse client archive Inspect background map'))
        const m = /^png_screenshot (\S+)/.exec(cmd)
        if (m) {
          n++
          mkdirSync(state.dir, { recursive: true })
          const file = `${m[1]}_0000.png`
          // a primeira foto de frente sai preta (mapa carregando): a Forja tem de tirar de novo
          // fotos do cenário: a primeira é o mapa antigo, a segunda sai preta (carregando), depois o mapa novo parado
          const scene = /_cenario/.test(m[1]) ? (state.scenes = (state.scenes ?? 0) + 1) : 0
          const black = scene === 2 || (/_frente/.test(m[1]) && !state.blackDone)
          if (black && !scene) state.blackDone = true
          const k = scene ? (scene === 1 ? 2 : 11) : /em_maos/.test(m[1]) ? (++hands % 36 === 20 ? 9 : 3) : n + 20
          writeFileSync(join(state.dir, file), makePng(64, 48, (x, y) => black ? [0, 0, 0, 255] : [(x * 4 + k * 37) % 256, (y * 5 + k * 61) % 256, (k * 23) % 256, 255]))
          sock.write(pkt('PRNT', `Screenshot written to: screenshots\\${file}`))
        }
      }
    })
    sock.on('error', () => undefined)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  state.port = server.address().port
  state.close = () => server.close()
  return state
}
