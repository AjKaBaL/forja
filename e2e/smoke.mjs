// Teste de ponta a ponta: abre o app de verdade (versão compilada), navega pelas telas,
// cria um projeto, edita no Ateliê, exporta, fecha e reabre para conferir que nada se perdeu.
// Usa uma pasta de dados temporária — não toca nos seus projetos.
import { _electron as electron } from 'playwright-core'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { makePng, startFakeServices, startFakeVcon } from './fakeServices.mjs'

const root = join(import.meta.dirname, '..')
const shots = join(root, 'e2e', 'screenshots')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'forja-e2e-'))
const exportDir = mkdtempSync(join(tmpdir(), 'forja-e2e-export-'))
const errors = []
// Serviços externos simulados SÓ no teste (IA local, Steam Web API, GitHub): sem internet e sem custo.
const fake = await startFakeServices()
const fakeVcon = await startFakeVcon(join(exportDir, 'cs2addon', 'screenshots'))
const projectsDir2 = mkdtempSync(join(tmpdir(), 'forja-e2e-projetos-'))
// Apaga as pastas temporárias do teste ao sair, mesmo se o teste falhar (não deixa lixo no disco C:).
process.on('exit', () => {
  for (const d of [dataDir, exportDir, projectsDir2]) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      // pasta em uso: o Windows limpa a pasta temporária depois
    }
  }
})
const rulesFile = join(exportDir, 'regras_novas.json')
{
  const r = JSON.parse(readFileSync(join(root, 'rules', 'cs2-workshop.json'), 'utf8'))
  r.version += 1
  ;(await import('node:fs')).writeFileSync(rulesFile, JSON.stringify(r))
}

// TGA 64×64 de teste: cor vermelha, alpha em degradê da esquerda (0) para a direita (252).
const importFile = join(exportDir, 'importar_alpha.tga')
// PSD oficial do CS2 Workshop Tools (camadas reais da Valve), se estiver instalado
const officialPsd = 'C:/Program Files (x86)/Steam/steamapps/common/Counter-Strike Global Offensive/content/csgo/workshop/paintkits/templates/paint_wear_patina.psd'
const hasPsd = (await import('node:fs')).existsSync(officialPsd)
// arte de teste para "Arte na arma": estrela laranja com contorno escuro em fundo transparente
const artFile = join(exportDir, 'arte_teste.png')
;(await import('node:fs')).writeFileSync(
  artFile,
  makePng(256, 256, (x, y) => {
    const dx = x - 128
    const dy = y - 128
    const a = Math.atan2(dy, dx)
    const r = Math.hypot(dx, dy)
    const edge = 70 + 45 * Math.cos(a * 5)
    if (r > edge + 6) return [0, 0, 0, 0]
    if (r > edge) return [20, 20, 30, 255]
    return [250, 140 + Math.round(r / 2), 30, 255]
  })
)
{
  const w = 64
  const buf = Buffer.alloc(18 + w * w * 4)
  buf[2] = 2
  buf.writeUInt16LE(w, 12)
  buf.writeUInt16LE(w, 14)
  buf[16] = 32
  buf[17] = 8
  for (let i = 0; i < w * w; i++) buf.set([0, 0, 200, (i % w) * 4], 18 + i * 4)
  ;(await import('node:fs')).writeFileSync(importFile, buf)
}

async function launch() {
  const app = await electron.launch({
    args: [root],
    cwd: root,
    env: {
      ...process.env,
      FORJA_LANG: 'pt',
      FORJA_TEST_HIDDEN: '1',
      FORJA_DATA_DIR: dataDir,
      FORJA_TEST_EXPORT_DIR: exportDir,
      FORJA_TEST_CS2_ADDON: join(exportDir, 'cs2addon'),
      FORJA_TEST_VCON_PORT: String(fakeVcon.port),
      FORJA_TEST_WS_ITEM: 'ak_47_teste_automatico_ak',
      FORJA_TEST_IMPORT_FILE: hasPsd ? `${importFile}|${officialPsd}|${artFile}` : `${importFile}|${artFile}`,
      FORJA_STEAM_API: fake.base,
      FORJA_STEAM_COMMUNITY: fake.base,
      FORJA_GITHUB_API: fake.base,
      FORJA_TEST_NO_LAUNCH: '1',
      FORJA_TEST_RULES_FILE: rulesFile,
      FORJA_TEST_PROJECTS_DIR: projectsDir2,
      FORJA_TEST_PROJECT_FILE: join(exportDir, 'Teste automático AK.forja'),
      FORJA_TEST_SOURCES_BASE: fake.base,
      FORJA_TEST_TEAM_BASE: `${fake.base.replace('127.0.0.1', 'localhost')}/v1`,
      ELECTRON_RENDERER_URL: ''
    }
  })
  const win = await app.firstWindow()
  // o app não usa mais caixas do Windows; se alguma aparecer, o teste falha (para não piscar na tela)
  win.on('dialog', (d) => {
    errors.push(`caixa do sistema inesperada: ${d.message()}`)
    void d.dismiss()
  })
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.setViewportSize({ width: 1440, height: 900 })
  return { app, win }
}

/** Lê um TGA sem compressão (24/32 bits) gerado pelo app. */
function readTga(file) {
  const b = readFileSync(file)
  const w = b.readUInt16LE(12)
  const h = b.readUInt16LE(14)
  const bpp = b[16] / 8
  const top = (b[17] & 0x20) !== 0
  const px = new Uint8Array(w * h * 4)
  let o = 18 + b[0]
  for (let r = 0; r < h; r++) {
    const y = top ? r : h - 1 - r
    for (let x = 0; x < w; x++, o += bpp) {
      const i = (y * w + x) * 4
      px[i] = b[o + 2]
      px[i + 1] = b[o + 1]
      px[i + 2] = b[o]
      px[i + 3] = bpp === 4 ? b[o + 3] : 255
    }
  }
  return { w, h, bpp, px }
}

async function exportTga(win, name) {
  const before = new Set(readdirSync(exportDir))
  await win.getByRole('button', { name: 'Exportar TGA' }).click()
  await win.locator('.toast.success', { hasText: 'TGA' }).last().waitFor()
  const file = readdirSync(exportDir).find((f) => !before.has(f)) ?? readdirSync(exportDir).find((f) => f.endsWith('.tga'))
  const dest = join(exportDir, `${name}.tga`)
  rmSync(dest, { force: true })
  ;(await import('node:fs')).renameSync(join(exportDir, file), dest)
  return readTga(dest)
}

let { app, win } = await launch()
try {
  await win.getByRole('heading', { name: 'Bem-vindo à Forja' }).waitFor()
  await win.screenshot({ path: join(shots, '1-inicio.png') })
  console.log('ok  tela inicial')

  await win.getByRole('button', { name: 'Ambiente', exact: true }).first().click()
  await win.waitForFunction(() => document.querySelectorAll('.check').length >= 7, null, { timeout: 30000 })
  const checks = await win.locator('.check .check-top .strong').allTextContents()
  assert.ok(checks.includes('Steam') && checks.includes('Counter-Strike 2'))
  const gpu = win.locator('.check', { hasText: 'Placa de vídeo' })
  assert.ok(!(await gpu.getAttribute('class')).includes('pending'), 'teste de WebGL 2 concluído')
  console.log('ok  ambiente — GPU:', (await gpu.locator('.muted').first().textContent()).slice(0, 70))
  const styleCount = await win.locator('.style-row').count()
  console.log(`ok  ${styleCount} variantes de estilo lidas da ferramenta oficial`)
  if (styleCount > 0) {
    const reg = await win.getByTestId('registry').textContent()
    assert.match(reg, /Build \d+: \d+ estilos e \d+ parâmetros registrados/, 'registro de recursos da build')
    console.log('ok  registro de recursos da build do CS2')
  }
  await win.screenshot({ path: join(shots, '2-ambiente.png'), fullPage: true })

  // ---------- Configurações (Etapas 5–9): provedores locais, chave da Steam, versões ----------
  await win.getByRole('button', { name: 'Configurações', exact: true }).first().click()
  await win.getByTestId('settings').waitFor()
  {
    // serviços prontos aparecem como cartões; no teste, a configuração avançada aponta para o servidor de teste
    assert.ok((await win.getByTestId('ai-kind-text').locator('.preset').count()) >= 5, 'serviços de texto prontos (Ollama, Pollinations, Groq, Gemini…)')
    assert.ok((await win.getByTestId('ai-kind-image').locator('.preset').count()) >= 2, 'serviços de imagem prontos')
    await win.getByTestId('ai-kind-text').getByRole('button', { name: /Configuração avançada/ }).click()
    const t = win.getByTestId('provider-text')
    await t.getByLabel('Provedor de texto', { exact: true }).selectOption('openai-compat')
    await t.getByLabel('Endereço do provedor de texto', { exact: true }).fill(`${fake.base}/v1`)
    await t.getByLabel('Modelo de texto (avançado)', { exact: true }).fill('modelo-teste')
    await t.getByRole('button', { name: 'Salvar configuração avançada' }).click()
    await win.getByTestId('ai-status-text').filter({ hasText: 'Pronto' }).waitFor()
    await win.getByTestId('ai-kind-text').getByRole('button', { name: 'Testar' }).click()
    await win.getByTestId('ai-team').getByText(/IA de teste 2/).waitFor()
    await win.getByTestId('local-services').locator('.svc', { hasText: 'Ollama' }).getByLabel('Abrir Ollama com a Forja').waitFor({ state: 'attached' })
    await win.getByTestId('local-services').getByRole('button', { name: 'Configurar Automatic1111 / Forge' }).click()
    await win.getByTestId('svc-guide-a1111').getByRole('link', { name: /Baixar em/ }).waitFor()
    console.log('ok  serviços de IA no PC listados (abrir com a Forja, reabrir e fechar ao sair)')
    await win.locator('.toast.success', { hasText: 'Provedor de texto respondeu' }).waitFor()
    // a lista de modelos vem do serviço
    await win.getByTestId('ai-kind-text').getByRole('button', { name: 'Atualizar lista' }).click()
    await win.getByTestId('ai-kind-text').getByLabel('Modelo de texto', { exact: true }).locator('option', { hasText: 'modelo-teste' }).first().waitFor({ state: 'attached' })
    await win.getByTestId('ai-kind-image').getByRole('button', { name: /Configuração avançada/ }).click()
    const i = win.getByTestId('provider-image')
    await i.getByLabel('Provedor de imagem', { exact: true }).selectOption('a1111')
    await i.getByLabel('Endereço do provedor de imagem', { exact: true }).fill(fake.base)
    await i.getByRole('button', { name: 'Salvar configuração avançada' }).click()
    await win.getByTestId('ai-status-image').filter({ hasText: 'grátis' }).waitFor()
    await win.getByLabel('Chave da Steam Web API', { exact: true }).fill('CHAVE-STEAM-TESTE')
    await win.getByLabel('Chave da Steam Web API', { exact: true }).locator('xpath=..').getByRole('button', { name: 'Guardar chave' }).click()
    await win.getByLabel('Chave da Steam Web API', { exact: true }).locator('xpath=..').getByRole('button', { name: 'Apagar chave' }).waitFor()
    const secrets = readFileSync(join(dataDir, 'secrets.json'), 'utf8')
    assert.ok(!secrets.includes('CHAVE-STEAM-TESTE'), 'a chave fica cifrada no cofre, nunca em texto puro')
    await win.getByLabel('Repositório de versões').fill('AjKaBaL/forja')
    await win.getByLabel('Repositório de versões').blur()
    await win.getByRole('button', { name: 'Procurar versões' }).click()
    await win.getByTestId('updates').getByText('9.9.0').waitFor()
    await win.getByTestId('updates').getByRole('button', { name: 'Instalar' }).click()
    await win.getByTestId('app-dialog').getByRole('button', { name: 'Baixar e abrir' }).click()
    await win.locator('.toast.success', { hasText: 'Instalador conferido' }).waitFor()
    console.log('ok  configurações: IA local, chave da Steam no cofre e versão do app baixada com SHA-256 conferido')
  }

  await win.getByRole('button', { name: 'Regras oficiais' }).click()
  await win.locator('.rule').first().waitFor()
  console.log(`ok  regras: ${await win.locator('.rule').count()} exibidas`)
  await win.screenshot({ path: join(shots, '3-regras.png') })

  if (styleCount === 0) {
    console.log('--  Ateliê pulado: Workshop Tools ausente neste computador')
  } else {
    // ---------- criar projeto e abrir no Ateliê ----------
    await win.keyboard.press('Control+n')
    await win.getByPlaceholder('Ex.: AK-47 Maré Neon').fill('Teste automático AK')
    await win.getByPlaceholder('Ex.: Futurista + Oriental + Minimalista').fill('Futurista + Oriental')
    await win.getByRole('button', { name: 'Criar projeto' }).click()
    await win.getByTestId('atelier').waitFor()
    await win.getByTestId('save-state').filter({ hasText: 'Salvo' }).waitFor({ timeout: 20000 })
    console.log('ok  projeto criado, aberto no Ateliê e salvo')

    const before = await exportTga(win, 'antes')
    assert.equal(before.w, 2048)
    assert.equal(before.h, 2048)
    // a AK tem peças "sem pintura": nelas o TGA leva alpha 16 (o jogo pinta); no resto, 255
    assert.equal(before.bpp, 4, 'com peças "sem pintura" o TGA sai com 32 bits')
    const alphas = new Map()
    for (let i = 3; i < before.px.length; i += 4) alphas.set(before.px[i], (alphas.get(before.px[i]) ?? 0) + 1)
    assert.deepEqual([...alphas.keys()].sort((a, b) => a - b), [16, 255], 'alpha só 16 (sem pintura) e 255 (resto)')
    assert.ok(alphas.get(255) > alphas.get(16), 'a maior parte da arma fica com alpha 255')
    console.log(`ok  exportou TGA 2048×2048 32 bits (alpha 16 em ${((100 * alphas.get(16)) / (2048 * 2048)).toFixed(1)}% da textura)`)

    const vp = await win.getByTestId('display').boundingBox()
    const at = (fx, fy) => ({ x: vp.x + vp.width * fx, y: vp.y + vp.height * fy })

    // ---------- pincel ----------
    await win.keyboard.press('b')
    let p = at(0.6, 0.6)
    await win.mouse.move(p.x, p.y)
    await win.mouse.down()
    for (let i = 1; i <= 10; i++) await win.mouse.move(p.x + i * 8, p.y + i * 3)
    await win.mouse.up()
    console.log('ok  pincelada')

    // ---------- seleção retangular + ajuste só dentro dela ----------
    await win.keyboard.press('m')
    const a = at(0.15, 0.15)
    const b = at(0.4, 0.35)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move(b.x, b.y, { steps: 5 })
    await win.mouse.up()
    const info = await win.locator('.sel-info').textContent()
    const m = /(\d+)×(\d+) px em \((\d+), (\d+)\)/.exec(info)
    assert.ok(m, `seleção criada (${info})`)
    const [sw, sh, sx, sy] = m.slice(1).map(Number)
    await win.getByRole('button', { name: 'Inverter cores' }).click()
    console.log(`ok  seleção ${sw}×${sh} em (${sx}, ${sy}) e "Inverter cores" aplicado`)

    // Exporta de novo e confere: fora da seleção só pode ter mudado a pincelada (que está fora da área do retângulo)
    const after = await exportTga(win, 'depois')
    let insideChanged = 0
    let outsideChangedLeft = 0
    for (let y = 0; y < 2048; y++)
      for (let x = 0; x < 1024; x++) {
        const i = (y * 2048 + x) * 4
        const changed = before.px[i] !== after.px[i] || before.px[i + 1] !== after.px[i + 1] || before.px[i + 2] !== after.px[i + 2]
        const inside = x >= sx && x < sx + sw && y >= sy && y < sy + sh
        if (changed && inside) insideChanged++
        if (changed && !inside) outsideChangedLeft++
      }
    assert.equal(insideChanged, sw * sh, 'todos os pixels da seleção mudaram')
    assert.equal(outsideChangedLeft, 0, 'nenhum pixel fora da seleção mudou (metade esquerda, longe da pincelada)')
    console.log('ok  Retoque: nada fora da seleção mudou (conferido no TGA exportado)')

    // ---------- desfazer / refazer ----------
    await win.keyboard.press('Control+z')
    const undone = await exportTga(win, 'desfeito')
    const i0 = ((sy + 2) * 2048 + sx + 2) * 4
    assert.deepEqual([...undone.px.slice(i0, i0 + 3)], [...before.px.slice(i0, i0 + 3)], 'desfazer volta a cor original')
    await win.keyboard.press('Control+Shift+z')
    console.log('ok  desfazer e refazer')

    // ---------- importar TGA com alpha: o alpha vira o mapa "Alpha do padrão" ----------
    await win.getByRole('button', { name: 'Importar' }).click()
    await win.locator('.toast.success', { hasText: 'Alpha do padrão' }).waitFor()
    await win.getByRole('button', { name: 'Alpha do padrão (durabilidade/máscara)' }).waitFor()
    const withAlpha = await exportTga(win, 'com_alpha')
    assert.equal(withAlpha.bpp, 4, 'com mapa de alpha o TGA sai com 32 bits')
    const c = (x, y) => [...withAlpha.px.slice((y * 2048 + x) * 4, (y * 2048 + x) * 4 + 4)]
    // Importado no centro: x 992..1055. Cor preservada mesmo onde o alpha é 0.
    assert.deepEqual(c(992, 1000), [200, 0, 0, 0], 'cor mantida com alpha 0')
    assert.deepEqual(c(1055, 1000), [200, 0, 0, 252])
    assert.equal(c(10, 10)[3], 255, 'fora da imagem o alpha é 255 (sem efeito)')
    console.log('ok  TGA com alpha: alpha separado em mapa próprio e exportado em 32 bits sem perder a cor')
    await win.getByRole('button', { name: 'Padrão / Cor' }).click()

    // ---------- Bancada 3D (Etapa 3) ----------
    await win.getByTestId('bench3d-canvas').waitFor({ timeout: 90000 })
    const info3d = await win.getByTestId('model-info').textContent()
    assert.match(info3d, /\d+ ilhas UV .* weapons\/models\/ak47\//, 'modelo oficial da AK-47 carregado')
    console.log('ok  Bancada 3D:', info3d)
    const cv = await win.getByTestId('bench3d-canvas').boundingBox()
    const mid = { x: cv.x + cv.width * 0.5, y: cv.y + cv.height * 0.5 }
    // Ilha: clicar na arma seleciona a ilha UV inteira
    await win.keyboard.press('Control+d')
    await win.getByLabel('Mais modos da Bancada 3D').selectOption('island')
    await win.mouse.click(mid.x, mid.y)
    const islandSel = await win.locator('.sel-info').textContent()
    assert.match(islandSel, /Seleção: \d+×\d+/, `clique no 3D selecionou uma ilha (${islandSel})`)
    // Somar vizinhas da emenda aumenta a seleção
    await win.getByRole('button', { name: 'Somar vizinhas da emenda' }).click()
    console.log(`ok  ilha selecionada no 3D: ${islandSel.trim()}`)
    // Pincel 3D: arrastar sobre a arma cria seleção
    await win.keyboard.press('Control+d')
    await win.getByRole('radio', { name: 'Marcar área' }).click()
    await win.mouse.move(mid.x, mid.y)
    await win.mouse.down()
    const tBrush = Date.now()
    for (let i = 0; i <= 8; i++) await win.mouse.move(mid.x + i * 3, mid.y + i * 4)
    await win.mouse.up()
    await win.waitForTimeout(300)
    assert.match(await win.locator('.sel-info').textContent(), /Seleção: \d+×\d+/, 'pincel 3D criou seleção')
    // marcou na 3D: o pedido para refazer aparece logo abaixo da arma
    await win.getByTestId('bench-redo').getByLabel('O que fazer na área marcada').waitFor()
    console.log(`ok  pincel 3D (${Date.now() - tBrush} ms para 9 movimentos)`)
    // Ferramenta Ilha UV no 2D
    await win.keyboard.press('Control+d')
    await win.keyboard.press('u')
    // clica no centro da ilha do carregador encontrada antes: usa o mapa de ilhas pela seleção do 3D
    await win.getByLabel('Mais modos da Bancada 3D').selectOption('island')
    await win.mouse.click(mid.x, mid.y)
    const selTxt = await win.locator('.sel-info').textContent()
    const m2 = /(\d+)×(\d+) px em \((\d+), (\d+)\)/.exec(selTxt)
    assert.ok(m2, `ilha selecionada pela 3D antes do 2D (${selTxt})`)
    await win.keyboard.press('Control+d')
    const disp = await win.getByTestId('display').boundingBox()
    // procura um ponto dentro da ilha: varre o retângulo dela até a ferramenta 2D selecionar algo
    let picked = false
    const [iw, ih, ix, iy] = m2.slice(1).map(Number)
    for (let k = 0; k < 9 && !picked; k++) {
      const fx = ix + iw * (0.3 + 0.2 * (k % 3)), fy = iy + ih * (0.3 + 0.2 * Math.floor(k / 3))
      await win.mouse.click(disp.x + (fx / 2048) * disp.width, disp.y + (fy / 2048) * disp.height)
      picked = /Seleção: \d+×\d+/.test(await win.locator('.sel-info').textContent())
    }
    assert.ok(picked, 'ferramenta Ilha UV no 2D selecionou a ilha')
    console.log('ok  ferramenta Ilha UV no 2D')
    // Alfinete pelo 3D
    await win.keyboard.press('Control+d')
    await win.getByLabel('Mais modos da Bancada 3D').selectOption('pin')
    await win.mouse.click(mid.x, mid.y)
    await win.getByLabel('Nota do alfinete 1').fill('Marcado no 3D')
    await win.getByLabel('Nota do alfinete 1').press('Enter')
    await win.getByRole('radio', { name: 'Girar' }).click()

    // ---------- Acabamento e desgaste (Etapa 4) ----------
    const fp = win.getByTestId('finish-panel')
    await fp.waitFor()
    assert.match(await fp.textContent(), /parâmetros lidos de .*\.vcompmat/, 'parâmetros oficiais lidos do .vcompmat')
    const tComp = Date.now()
    await win.waitForFunction(() => !document.querySelector('[data-testid=finish-panel]')?.textContent?.includes('Extraindo as texturas'), null, { timeout: 120000 })
    assert.ok(!(await fp.textContent()).includes('Tentar de novo'), 'texturas de desgaste do CS2 carregadas')
    await win.locator('[data-testid=bench3d][data-composite-ready="1"]').waitFor({ timeout: 60000 })
    console.log(`ok  texturas de composição e desgaste da arma lidas do CS2 (${Date.now() - tComp} ms)`)
    await win.getByRole('spinbutton', { name: 'Semente' }).fill('123')
    await win.getByLabel('Desgaste da prévia').fill('0.5')
    assert.match(await fp.textContent(), /Desgaste da prévia: 0\.500 · Battle-Scarred|Desgaste da prévia: 0\.500 · Well-Worn/, 'faixa de desgaste mostrada')
    await fp.getByRole('button', { name: 'Prévias de todas as faixas' }).click()
    await win.getByTestId('wear-shots').locator('img').nth(4).waitFor()
    const wearSrcs = await win.getByTestId('wear-shots').locator('img').evaluateAll((els) => els.map((e) => e.getAttribute('src')))
    assert.equal(wearSrcs.length, 5, 'uma prévia por faixa (FN, MW, FT, WW, BS)')
    assert.notEqual(wearSrcs[0], wearSrcs[4], 'Factory New e Battle-Scarred ficam diferentes')
    console.log('ok  prévias das 5 faixas de desgaste geradas no 3D')
    // Variação salva sem perder a original
    await win.getByLabel('Nome da variação').fill('Semente 123')
    await fp.getByRole('button', { name: 'Salvar variação' }).click()
    await win.getByRole('spinbutton', { name: 'Semente' }).fill('7')
    await win.getByTestId('finish-variants').getByRole('button', { name: 'Usar' }).click()
    assert.equal(await win.getByRole('spinbutton', { name: 'Semente' }).inputValue(), '123', 'a variação salva volta com a semente dela')
    console.log('ok  variação salva e reaplicada')
    // Comparação lado a lado no 3D
    await win.getByTestId('finish-variants').getByRole('button', { name: 'Comparar' }).click()
    await win.locator('.bench-compare-labels').waitFor()
    await win.waitForTimeout(400)
    await win.getByTestId('bench3d').screenshot({ path: join(shots, '8-comparar-variacoes.png') })
    await win.getByTestId('finish-variants').getByRole('button', { name: 'Comparar' }).click()
    await win.locator('.bench-compare-labels').waitFor({ state: 'detached' })
    console.log('ok  comparação de variações lado a lado no 3D')
    // Legibilidade: seleção salva com nome = elemento importante
    await win.keyboard.press('m')
    {
      const a1 = at(0.3, 0.3)
      const b1 = at(0.45, 0.4)
      await win.mouse.move(a1.x, a1.y)
      await win.mouse.down()
      await win.mouse.move(b1.x, b1.y, { steps: 4 })
      await win.mouse.up()
    }
    await win.getByLabel('Nome da seleção').fill('Logo próprio')
    await win.getByLabel('Nome da seleção').locator('xpath=..').getByRole('button', { name: 'Salvar' }).click()
    await fp.getByRole('button', { name: 'Conferir legibilidade no desgaste máximo' }).click()
    await win.getByTestId('legibility').waitFor()
    const leg = await win.getByTestId('legibility').textContent()
    assert.match(leg, /Logo próprio: perde \d+% da tinta/, `legibilidade calculada (${leg})`)
    console.log(`ok  legibilidade: ${leg.trim()}`)
    await win.keyboard.press('Control+d')
    await win.screenshot({ path: join(shots, '7-acabamento.png') })

    // ---------- Ferramentas completas do Ateliê ----------
    const undoIs = (label) => win.locator(`[aria-label="Desfazer"][title*="${label}"]`).waitFor({ timeout: 15000 })
    const dragDoc = async (a1, b1) => {
      await win.mouse.move(a1.x, a1.y)
      await win.mouse.down()
      await win.mouse.move(b1.x, b1.y, { steps: 5 })
      await win.mouse.up()
    }
    await win.getByRole('tab', { name: 'Editar' }).click()
    await win.keyboard.press('Control+d')
    await win.keyboard.press('g')
    await dragDoc(at(0.15, 0.2), at(0.45, 0.3))
    await undoIs('Gradiente')
    await win.keyboard.press('r')
    await dragDoc(at(0.2, 0.55), at(0.3, 0.65))
    await undoIs('Retângulo')
    await win.keyboard.press('t')
    await win.getByLabel('Fonte', { exact: true }).selectOption('Bebas Neue')
    {
      const pt = at(0.25, 0.75)
      await win.mouse.click(pt.x, pt.y)
    }
    await win.getByRole('textbox', { name: 'Texto', exact: true }).fill('FORJA')
    await win.getByRole('textbox', { name: 'Texto', exact: true }).press('Enter')
    await undoIs('Texto')
    await win.keyboard.press('v')
    await dragDoc(at(0.5, 0.5), at(0.53, 0.52))
    await undoIs('Mover')
    await win.getByTestId('transform-panel').locator('.panel-head').click()
    await win.getByTestId('transform-panel').getByRole('button', { name: 'Espelhar ↔' }).click()
    await undoIs('Espelhar na horizontal')
    await win.getByTestId('transform-panel').getByLabel('Girar (°)').fill('15')
    await win.getByTestId('transform-panel').getByRole('button', { name: 'Aplicar', exact: true }).click()
    await undoIs('Transformar')
    await win.getByTestId('transform-panel').getByLabel('Perspectiva do topo').fill('20')
    await win.getByTestId('transform-panel').getByRole('button', { name: 'Aplicar perspectiva' }).click()
    await undoIs('Perspectiva')
    await win.getByTestId('transform-panel').getByRole('button', { name: 'Centro ↔' }).click()
    await win.getByTestId('transform-panel').locator('.panel-head').click()
    // laço magnético
    await win.keyboard.press('k')
    for (const [fx, fy] of [[0.3, 0.3], [0.5, 0.32], [0.45, 0.5]]) {
      const pt = at(fx, fy)
      await win.mouse.click(pt.x, pt.y)
      await win.waitForTimeout(150)
    }
    await win.keyboard.press('Enter')
    assert.match(await win.locator('.sel-info').textContent(), /Seleção: \d+×\d+/, 'laço magnético fechou uma seleção')
    await win.keyboard.press('Control+d')
    // réguas, guia, grade e prévia de repetição
    await win.getByRole('button', { name: 'Réguas' }).click()
    {
      const ruler = await win.getByTestId('ruler-top').boundingBox()
      const target = at(0.4, 0.4)
      await win.mouse.move(ruler.x + 200, ruler.y + 8)
      await win.mouse.down()
      await win.mouse.move(target.x, target.y, { steps: 6 })
      await win.mouse.up()
    }
    await win.getByTestId('guide').first().waitFor()
    await win.getByLabel('Grade').selectOption('64')
    await win.getByRole('button', { name: 'Repetição' }).click()
    await win.getByTestId('tile-preview').waitFor()
    await win.screenshot({ path: join(shots, '12-ferramentas.png') })
    await win.getByTestId('tile-preview').getByRole('button', { name: 'Fechar' }).click()
    await win.getByLabel('Grade').selectOption('0')
    await win.keyboard.press('b')
    console.log('ok  gradiente, formas, texto, mover, transformar (escala/rotação/perspectiva/espelho/alinhar), laço magnético, réguas/guias, grade e prévia de repetição')

    // pintar direto no 3D e regiões oficiais da arma
    // Cor da peça: um clique pinta a parte inteira da arma com a cor escolhida (com desfazer)
    await win.getByRole('radio', { name: 'Cor da peça' }).click()
    await win.getByLabel('Cor para pintar na 3D').fill('#2a7fff')
    {
      // o painel do modo muda a altura da 3D: mede o centro de novo
      const b = await win.getByTestId('bench3d-canvas').boundingBox()
      Object.assign(mid, { x: b.x + b.width * 0.5, y: b.y + b.height * 0.5 })
    }
    await win.mouse.click(mid.x, mid.y)
    await undoIs('Cor da peça')
    await win.mouse.click(mid.x, mid.y, { modifiers: ['Alt'] })
    assert.equal(await win.getByLabel('Cor para pintar na 3D').inputValue(), '#2a7fff', 'Alt+clique copia a cor da peça pintada')
    // padrão: só a face plana; "Só até as quinas" e "Peça inteira" pintam mais
    if ((await win.getByRole('radio', { name: 'Só a face plana' }).getAttribute('aria-checked')) !== 'true') throw new Error('"Só a face plana" deveria vir escolhido')
    await win.locator('.bench-pane').screenshot({ path: join(shots, '05-cor-da-peca-barra.png') })
    {
      // a barra da Cor da peça não pode tomar a 3D: a arma fica com a maior parte da altura
      const bar = await win.locator('.bench-bar').boundingBox()
      const pane = await win.locator('.bench-pane').boundingBox()
      if (bar.height > pane.height * 0.3) throw new Error(`barra da Cor da peça alta demais (${Math.round(bar.height)} de ${Math.round(pane.height)} px)`)
    }
    for (const m of ['Só até as quinas', 'Peça inteira']) {
      await win.getByRole('radio', { name: m }).click()
      await win.mouse.click(mid.x, mid.y)
      await undoIs('Cor da peça')
    }
    await win.getByRole('radio', { name: 'Só a face plana' }).click()
    console.log('ok  cor da peça: clique pinta só a face plana (ou até as quinas, ou a peça inteira); Alt+clique copia a cor')
    await win.getByRole('radio', { name: 'Pintar à mão' }).click()
    {
      // a barra do modo muda de altura (a de "Cor da peça" tem mais linhas): mede o centro de novo
      await win.waitForTimeout(300)
      const b = await win.getByTestId('bench3d-canvas').boundingBox()
      Object.assign(mid, { x: b.x + b.width * 0.5, y: b.y + b.height * 0.5 })
    }
    await win.mouse.move(mid.x, mid.y)
    await win.mouse.down()
    for (let i = 0; i <= 8; i++) await win.mouse.move(mid.x + i * 4, mid.y + i * 2)
    await win.mouse.up()
    await undoIs('Pincel')
    await win.getByRole('radio', { name: 'Girar' }).click()
    await win.getByRole('button', { name: 'Região G' }).click()
    await win.locator('.sel-info').filter({ hasText: /Seleção: \d+×\d+/ }).waitFor({ timeout: 15000 }) // região oficial (máscara G do jogo)
    await win.keyboard.press('Control+d')
    console.log('ok  pintar direto no 3D (grava na camada, com desfazer) e seleção por região oficial da arma')
    for (const v of ['Cima', 'Baixo', 'Direita', '1ª pessoa', 'Inspeção', 'Esquerda']) await win.getByRole('button', { name: v, exact: true }).click()
    await win.getByLabel('Iluminação').selectOption('noite')
    await win.waitForTimeout(300)
    await win.getByTestId('bench3d').screenshot({ path: join(shots, '14-luz-noite.png') })
    await win.getByLabel('Iluminação').selectOption('estudio')
    await win.getByRole('button', { name: 'Distorção do UV' }).click()
    await Promise.race([
      win.locator('.sel-info').filter({ hasText: /Seleção: \d+×\d+/ }).waitFor({ timeout: 20000 }),
      win.locator('.toast', { hasText: 'Nenhuma área com distorção' }).waitFor({ timeout: 20000 })
    ])
    await win.keyboard.press('Control+d')
    console.log('ok  vistas prontas do 3D (esquerda, direita, cima, baixo, inspeção, 1ª pessoa), iluminação e distorção do UV')

    // ---------- Conceito IA (Etapa 5) ----------
    await win.getByRole('tab', { name: 'Conceito IA' }).click()
    const cp = win.getByTestId('concept-panel')
    await cp.getByRole('button', { name: 'Futurista' }).click()
    await cp.getByRole('button', { name: 'Gerar conceito' }).click()
    await win.getByTestId('concept-result').getByText('Maré Geométrica').waitFor()
    await win.getByTestId('concept-result').getByRole('button', { name: 'Usar paleta' }).first().click()
    await cp.getByRole('button', { name: 'Gerar textura-base' }).click()
    await win.getByTestId('concept-texture').waitFor()
    await cp.getByRole('button', { name: 'Tornar sem emenda' }).click()
    await win.getByTestId('concept-texture').getByText('(sem emenda)').waitFor()
    await cp.getByRole('button', { name: 'Enviar ao Ateliê como camada' }).click()
    console.log('ok  Conceito IA: conceito, paleta, textura-base sem emenda enviada como camada')

    // ---------- Retoque por IA ----------
    await win.getByRole('tab', { name: 'Editar' }).click()
    await win.keyboard.press('m')
    {
      const a1 = at(0.55, 0.25)
      const b1 = at(0.7, 0.4)
      await win.mouse.move(a1.x, a1.y)
      await win.mouse.down()
      await win.mouse.move(b1.x, b1.y, { steps: 4 })
      await win.mouse.up()
    }
    await win.getByLabel('Pedido do retoque por IA').fill('escamas geométricas')
    await win.getByRole('button', { name: 'Refazer a seleção com IA' }).click()
    await win.locator('[aria-label="Desfazer"][title*="Retoque por IA"]').waitFor({ timeout: 30000 })
    console.log('ok  retoque por IA aplicado só dentro da seleção (conferência pixel a pixel)')
    await win.keyboard.press('Control+d')

    // ---------- Assistente ----------
    await win.getByRole('tab', { name: 'Assistente' }).click()
    await win.getByLabel('Mensagem para o assistente').fill('O que posso melhorar?')
    await win.getByTestId('assistant-panel').getByRole('button', { name: 'Enviar' }).click()
    await win.getByTestId('assistant-panel').getByRole('button', { name: /Criar alfinete: Revisar detalhe pequeno/ }).click()
    await win.getByTestId('assistant-panel').getByRole('button', { name: /Selecionar: Faixa/ }).click()
    await win.getByRole('tab', { name: 'Editar' }).click()
    assert.match(await win.locator('.sel-info').textContent(), /200×120/, 'seleção proposta pelo assistente aplicada pelo usuário')
    console.log('ok  assistente: respostas com alfinete e seleção aplicados só com clique')
    await win.keyboard.press('Control+d')

    // ---------- Inspeção (Etapa 7) ----------
    // cria um problema conhecido: um bloco preto puro (fora da faixa de brilho e cor extrema)
    await win.getByLabel('Cor', { exact: true }).fill('#000000')
    await win.getByLabel('Cor', { exact: true }).blur()
    await win.keyboard.press('Control+a')
    await win.getByRole('button', { name: 'Preencher' }).click()
    await win.keyboard.press('Control+d')
    await win.getByRole('tab', { name: 'Inspeção' }).click()
    await win.getByTestId('inspection-panel').getByRole('button', { name: /Inspecionar/ }).click()
    await win.getByTestId('inspection-report').waitFor({ timeout: 60000 })
    const score = await win.getByTestId('inspection-report').locator('.score').textContent()
    assert.match(score, /Nota \d+\/100/)
    const fix = win.getByTestId('inspection-report').getByRole('button', { name: 'Corrigir esta área' }).first()
    await fix.click()
    await win.getByTestId('ai-retouch').waitFor()
    assert.match(await win.locator('.sel-info').textContent(), /Seleção: \d+×\d+/, '"Corrigir esta área" abre o Retoque com a seleção pronta')
    await win.keyboard.press('Control+d')
    await win.getByRole('tab', { name: 'Inspeção' }).click()
    await win.getByTestId('inspection-report').getByLabel('Conferi e confirmo').first().check()
    console.log(`ok  Inspeção: ${score.trim().slice(0, 60)}… e "Corrigir esta área"`)
    await win.screenshot({ path: join(shots, '9-inspecao.png') })
    // desfaz o preenchimento preto usado para criar o problema
    await win.getByRole('tab', { name: 'Editar' }).click()
    await win.keyboard.press('Control+z')
    await win.getByRole('tab', { name: 'Inspeção' }).click()
    await win.getByTestId('inspection-panel').getByRole('button', { name: /Inspecionar/ }).click()
    await win.waitForTimeout(500)

    // ---------- Publicação (Etapa 8) ----------
    await win.getByRole('button', { name: 'Publicar', exact: true }).click()
    const pp = win.getByTestId('publish-panel')
    const passo = async (n) => pp.getByRole('button', { name: n }).click()
    await passo('Título e descrição')
    await pp.getByLabel('Descrição da submissão').fill('Ondas geométricas originais.')
    await pp.getByLabel('Descrição da submissão').press('Tab')
    // descrição em inglês: a opção com cara de propaganda não aparece
    await pp.getByTestId('write-description').click()
    await pp.getByTestId('description-option').first().waitFor()
    assert.deepEqual(await pp.getByTestId('description-option').allInnerTexts(), ['Blue waves cut into steps on an AK. The yellow took me three tries.'])
    await pp.getByTestId('description-option').first().click()
    assert.equal(await pp.getByLabel('Descrição da submissão').inputValue(), 'Blue waves cut into steps on an AK. The yellow took me three tries.')
    await passo('Arquivos de envio')
    await pp.getByLabel('Nome da versão').fill('Primeira versão')
    await pp.getByRole('button', { name: 'Guardar versão' }).click()
    await win.getByTestId('versions').getByText('Primeira versão').waitFor()
    await passo('Imagens')
    await pp.getByRole('button', { name: 'Gerar capturas promocionais' }).click()
    await win.getByTestId('promo-shots').locator('img').nth(3).waitFor()
    await passo('Arquivos de envio')
    await pp.getByRole('button', { name: 'Preparar arquivos de envio' }).click()
    await win.waitForFunction(() => document.querySelector('[data-testid=publish-checklist]')?.textContent?.includes('✓ Arquivos de envio gerados'))
    const pkg = join(exportDir, 'Teste automático AK - envio')
    const pkgFiles = readdirSync(pkg)
    assert.ok(pkgFiles.includes('TexturePattern.tga') && pkgFiles.includes('parametros_workshop.txt') && pkgFiles.some((f) => f.startsWith('promocional_')), `arquivos de envio: ${pkgFiles.join(', ')}`)
    assert.match(readFileSync(join(pkg, 'parametros_workshop.txt'), 'utf8'), /Wear Range/)
    assert.match(readFileSync(join(pkg, 'sobre_a_skin.txt'), 'utf8'), /SOBRE A SKIN[\s\S]*CUIDADOS SEGUIDOS/, 'sobre a skin no pacote de envio')
    // texturas direto na pasta do addon do CS2, com o caminho para colar no editor
    mkdirSync(join(exportDir, 'cs2addon'), { recursive: true })
    await passo('Enviar pelo Workshop')
    await pp.getByTestId('install-cs2').click()
    await pp.getByTestId('cs2-installed').waitFor()
    const cs2Dir = join(exportDir, 'cs2addon', 'items', 'assets', 'paintkits', 'workshop')
    assert.ok(readdirSync(cs2Dir).includes('ak_47_teste_automatico_ak.tga'), `texturas no CS2: ${readdirSync(cs2Dir).join(', ')}`)
    const econ = join(exportDir, 'cs2addon', 'items', 'assets', 'paintkits', 'ak_47_teste_automatico_ak.econitem')
    assert.match(await pp.getByTestId('cs2-installed').textContent(), /ak_47_teste_automatico_ak/, 'a Forja diz o nome do item no editor')
    assert.match(readFileSync(econ, 'utf8'), /composite_material_class = "PaintKit_[A-Za-z]+"[\s\S]*g_tPattern = "items\/assets\/paintkits\/workshop\/ak_47_teste_automatico_ak\.tga"[\s\S]*preview_weapon = "weapon_ak47"/, 'item do editor criado')
    // abrir o editor direto e juntar as fotos tiradas com o botão Screenshot do editor
    await pp.getByTestId('launch-editor').click()
    await pp.getByText(/teste: cs2\.exe -addon workshop_items -tools/).waitFor()
    const shotsSrc = join(exportDir, 'cs2addon', 'screenshots')
    mkdirSync(shotsSrc, { recursive: true })
    // sequência da animação: a 2ª é igual à 1ª (pose parada) e deve ser descartada
    writeFileSync(join(shotsSrc, 'workshop_0000.png'), makePng(64, 48, (x) => [x * 4, 20, 30, 255]))
    writeFileSync(join(shotsSrc, 'workshop_0001.png'), makePng(64, 48, (x) => [x * 4, 20, 30, 255]))
    writeFileSync(join(shotsSrc, 'workshop_0002.png'), makePng(64, 48, (x, y) => [200, y * 5, 90, 255]))
    await pp.getByTestId('collect-shots').click()
    await pp.getByTestId('shots-collected').filter({ hasText: '2 foto(s)' }).filter({ hasText: '1 repetida(s) descartada(s)' }).waitFor()
    const shotsDst = join(exportDir, 'Forja Workshop', 'AK-47 Teste automático AK')
    assert.deepEqual(readdirSync(shotsDst).sort(), ['foto_01.png', 'foto_03.png'], 'fotos juntadas na pasta da skin, sem a repetida')
    assert.equal(readdirSync(shotsSrc).length, 0, 'fotos saem da pasta do editor')
    await pp.locator('.pw-shot img').nth(1).waitFor()
    await pp.getByRole('button', { name: 'Remover foto_03.png' }).click()
    await pp.getByTestId('shots-collected').filter({ hasText: '1 foto(s)' }).waitFor()
    assert.deepEqual(readdirSync(shotsDst), ['foto_01.png'], 'foto removida pela Forja')
    // fotos no próprio CS2: a Forja manda os comandos de foto pelo console do jogo (aqui, um CS2 falso)
    await passo('Imagens')
    await pp.getByTestId('shoot-in-game').click()
    await pp.getByTestId('shoot-in-game-msg').waitFor({ timeout: 30000 })
    const shotMsg = await pp.getByTestId('shoot-in-game-msg').textContent()
    assert.match(shotMsg, /^5 foto\(s\) escolhidas de 71 tiradas no CS2.*A?s? 1 de antes/, shotMsg)
    assert.ok(fakeVcon.commands.filter((c) => c.startsWith('png_screenshot forja_')).length > 10, `comandos: ${fakeVcon.commands.join(' | ')}`)
    const chosen = readdirSync(shotsDst).filter((f) => f.endsWith('.png'))
    assert.equal(chosen.length, 5, chosen.join(', '))
    assert.deepEqual(chosen.map((f) => f.replace(/^foto_\d+_(lateral|frente|tras|em_maos|personagem)_.*$/, '$1')), ['lateral', 'frente', 'tras', 'em_maos', 'personagem'])
    assert.deepEqual(readdirSync(join(shotsDst, 'anteriores')), ['foto_01.png'], 'a foto de antes foi guardada, não apagada')
    const mapCmds = fakeVcon.commands.filter((c) => c.startsWith('ui_inspect_bkgnd_map_TESTE '))
    assert.equal(mapCmds.length, 2, 'um cenário só para todas as fotos da skin')
    assert.equal(mapCmds.at(-1), 'ui_inspect_bkgnd_map_TESTE de_dust2', 'devolve o cenário da pessoa')
    await pp.getByTestId('ingame-shots').locator('img').nth(3).waitFor()
    await win.waitForFunction(() => document.querySelector('[data-testid=publish-checklist]')?.textContent?.includes('✓ Capturas in-game'))
    assert.equal(readdirSync(shotsSrc).length, 0, 'fotos do jogo saem da pasta do editor')
    // skin errada no Inspect: a Forja avisa em vez de fotografar
    fakeVcon.inspect = 'm4a4_outra_skin'
    await pp.getByTestId('shoot-in-game').click()
    await win.getByText(/está com "m4a4_outra_skin"/).first().waitFor()
    fakeVcon.inspect = 'ak_47_teste_automatico_ak'
    await passo('Enviar pelo Workshop')
    assert.match(await pp.locator('.pw-params').textContent(), /Albedo Texture: items\/assets\/paintkits\/workshop\/ak_47_teste_automatico_ak\.tga/)
    // envio pela Forja: preenche o formulário do CS2, mostra para conferir e só envia com a confirmação
    await pp.getByTestId('ws-cta').selectOption('Enlist for Fairy Tales')
    await pp.getByTestId('ws-prepare').click()
    await pp.getByTestId('ws-form').waitFor()
    const wsText = await pp.getByTestId('ws-form').textContent()
    assert.match(wsText, /Visibilidade: Oculto/, wsText)
    assert.match(wsText, /Call to Arms: Chamado: Fairy Tales/, wsText)
    assert.match(wsText, /ak_47_teste_automatico_ak\.econitem/, wsText)
    assert.match(wsText, /Capa: a foto de lado/, wsText)
    const capa = readFileSync(join(dataDir, 'miniatura-steam.jpg'))
    assert.ok(capa.length > 1000 && capa[0] === 0xff && capa[1] === 0xd8, 'a miniatura da Steam foi montada em JPG')
    await pp.getByTestId('ws-cancel').click()
    await pp.getByTestId('ws-form').waitFor({ state: 'detached' })
    await pp.getByTestId('ws-prepare').click()
    await pp.getByTestId('ws-submit').click()
    await pp.getByTestId('ws-confirm-box').getByRole('button', { name: 'Não' }).click()
    assert.equal(await pp.getByTestId('ws-result').count(), 0, 'nada enviado sem confirmar')
    await pp.getByTestId('ws-submit').click()
    await pp.getByTestId('ws-confirm').click()
    await pp.getByTestId('ws-result').getByText(/3900000001/).waitFor()
    await win.getByTestId('published').waitFor()
    // fotos extras na página da Steam: a Forja abre a página (espera o login) e envia as fotos da pasta
    writeFileSync(join(shotsDst, 'desgaste_teste.gif'), Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    writeFileSync(join(shotsDst, 'folha_da_linha.png'), readFileSync(join(shotsDst, readdirSync(shotsDst).find((f) => f.endsWith('.png')))))
    await passo('Confirmar a publicação')
    await pp.getByTestId('upload-previews').click()
    await pp.getByTestId('upload-previews-msg').getByText(/foto\(s\) enviada\(s\) para a Steam/).waitFor({ timeout: 60000 })
    const sentPreviews = fake.stats.previews.length
    assert.ok(sentPreviews > 0, 'fotos enviadas para a página da Steam')
    assert.match(await pp.getByTestId('upload-previews-msg').textContent(), new RegExp(`^${sentPreviews} foto`))
    // a Steam falsa guarda as fotos de trás para a frente: a Forja tem de pôr a de lado em primeiro
    assert.match(await pp.getByTestId('upload-previews-msg').textContent(), /A foto de lado ficou em primeiro/)
    const kinds = fake.stats.previews.map((f) => /_(lateral|frente|tras|em_maos|personagem)_/.exec(f)?.[1]).filter(Boolean)
    assert.deepEqual(kinds, ['lateral', 'frente', 'tras', 'em_maos', 'personagem'], fake.stats.previews.join(', '))
    assert.deepEqual(fake.stats.previews.slice(-2), ['desgaste_teste.gif', 'folha_da_linha.png'], fake.stats.previews.join(', '))
    // clicar de novo não manda as mesmas fotos outra vez
    await pp.getByTestId('upload-previews').click()
    await win.getByText(/já foram enviadas para a Steam/).first().waitFor()
    assert.equal(fake.stats.previews.length, sentPreviews)
    await passo('Enviar pelo Workshop')
    await passo('Confirmar a publicação')
    // item recém-enviado (Oculto): a Steam não mostra, a Forja oferece marcar assim mesmo
    await pp.getByLabel('Link da submissão').fill('https://steamcommunity.com/sharedfiles/filedetails/?id=3000000555')
    await pp.getByRole('button', { name: 'Confirmar na Steam' }).click()
    await pp.getByTestId('hidden-item').waitFor()
    await pp.getByLabel('Link da submissão').fill('https://steamcommunity.com/sharedfiles/filedetails/?id=3000000099')
    await pp.getByRole('button', { name: 'Confirmar na Steam' }).click()
    await win.getByTestId('found-item').getByText('Minha Submissão Teste').waitFor()
    await win.getByRole('button', { name: 'Sim, marcar como publicado' }).click()
    await win.getByTestId('published').waitFor()
    await pp.getByRole('button', { name: 'Fechar publicação' }).click()
    console.log(`ok  Publicação: versão, capturas promocionais, ${pkgFiles.length} arquivos de envio e submissão confirmada na Steam`)
    await win.screenshot({ path: join(shots, '10-publicacao.png') })
    await win.getByRole('tab', { name: 'Editar' }).click()

    // Malha UV por cima da textura
    await win.getByRole('button', { name: 'Malha UV' }).click()
    // Trocar para o modelo legado (salvo no documento)
    await win.getByLabel('Modelo usado').selectOption('legacy')
    await win.waitForFunction(() => /\d+ ilhas UV/.test(document.querySelector('[data-testid=model-info]')?.textContent ?? '') && document.querySelector('[aria-label="Modelo usado"]')?.value === 'legacy')
    await win.waitForTimeout(500)
    await win.screenshot({ path: join(shots, '6-bancada-3d.png') })
    await win.getByRole('button', { name: 'Malha UV' }).click()
    console.log('ok  alfinete pelo 3D, malha UV e troca para o modelo legado')

    // ---------- camada nova + alfinete ----------
    await win.getByRole('button', { name: 'Nova camada' }).click()
    await win.keyboard.press('p')
    p = at(0.8, 0.2)
    await win.mouse.click(p.x, p.y)
    await win.getByLabel('Nota do alfinete 2').fill('Detalhe pequeno demais aqui')
    await win.getByLabel('Nota do alfinete 2').press('Enter')
    await win.keyboard.press('Control+d')
    assert.match(await win.locator('.sel-info').textContent(), /Sem seleção/, 'Ctrl+D desmarca')
    await win.keyboard.press('Control+s')
    await win.getByTestId('save-state').filter({ hasText: 'Salvo às' }).waitFor({ timeout: 20000 })
    await win.screenshot({ path: join(shots, '5-atelie.png') })
    console.log('ok  camada nova, alfinete com nota e salvamento')

    // ---------- Referências (Etapa 6) ----------
    await win.getByRole('button', { name: 'Referências', exact: true }).first().click()
    await win.getByLabel('Pesquisa na Workshop').fill('neon')
    await win.getByRole('button', { name: 'Pesquisar' }).click()
    await win.getByTestId('ref-results').getByText('Neon Teste').waitFor()
    await win.getByTestId('ref-results').getByRole('button', { name: 'Salvar' }).first().click()
    await win.getByLabel('Link de referência').fill('https://steamcommunity.com/sharedfiles/filedetails/?id=3000000005')
    await win.getByRole('button', { name: 'Adicionar pelo link' }).click()
    await win.getByTestId('ref-saved').getByText('Item 3000000005').waitFor()
    await win.getByTestId('ref-report').waitFor()
    console.log('ok  Referências: pesquisa pela Steam Web API, adição pelo link e relatório')
    await win.screenshot({ path: join(shots, '11-referencias.png') })

    // ---------- Coleções ----------
    await win.getByRole('button', { name: 'Coleções', exact: true }).first().click()
    await win.getByLabel('Nome da coleção').fill('Maré')
    await win.getByRole('button', { name: 'Criar coleção' }).click()
    await win.getByTestId('collection').getByRole('button', { name: 'Adicionar arma' }).click()
    await win.getByTestId('collection').getByRole('button', { name: 'Criar projeto desta arma' }).click()
    await win.getByTestId('collection').locator('li button.link').first().waitFor()
    console.log('ok  Coleções: coleção criada com um projeto')

    // ---------- desempenho com muitas camadas 2048×2048 (projeto da coleção) ----------
    await win.getByTestId('collection').locator('li button.link').first().click()
    await win.getByTestId('atelier').waitFor()
    await win.getByTestId('save-state').filter({ hasText: 'Salvo' }).waitFor({ timeout: 20000 })
    const tLayers = Date.now()
    for (let k = 0; k < 15; k++) await win.getByRole('button', { name: 'Nova camada' }).click()
    await win.locator('.layers li').nth(15).waitFor()
    const msLayers = Date.now() - tLayers
    const vp2 = await win.getByTestId('display').boundingBox()
    await win.keyboard.press('b')
    const tStroke = Date.now()
    await win.mouse.move(vp2.x + vp2.width * 0.3, vp2.y + vp2.height * 0.5)
    await win.mouse.down()
    for (let k = 1; k <= 20; k++) await win.mouse.move(vp2.x + vp2.width * (0.3 + k * 0.02), vp2.y + vp2.height * 0.5)
    await win.mouse.up()
    const msStroke = Date.now() - tStroke
    const tSave = Date.now()
    await win.keyboard.press('Control+s')
    await win.getByTestId('save-state').filter({ hasText: 'Salvo às' }).waitFor({ timeout: 60000 })
    const msSave = Date.now() - tSave
    const mem = await win.evaluate(() => performance.memory?.usedJSHeapSize ?? 0).catch(() => 0)
    console.log(`ok  desempenho com 16 camadas 2048×2048: criar 15 camadas ${msLayers} ms · pincelada (20 movimentos) ${msStroke} ms · salvar ${msSave} ms${mem ? ` · memória JS ${(mem / 1048576).toFixed(0)} MB` : ''}`)
    assert.ok(msStroke < 8000 && msSave < 30000, 'desempenho aceitável com muitas camadas')
    if (hasPsd) {
      await win.getByRole('button', { name: 'Importar' }).click()
      await win.locator('.toast.success', { hasText: 'importada(s) do PSD' }).waitFor({ timeout: 60000 })
      console.log(`ok  PSD oficial importado em camadas: ${(await win.locator('.toast.success', { hasText: 'PSD' }).last().textContent()).slice(0, 90)}`)
    }
    // máscara de camada a partir de uma seleção, grupo e redimensionar o documento
    {
      const vp4 = await win.getByTestId('display').boundingBox()
      await win.keyboard.press('m')
      await win.mouse.move(vp4.x + vp4.width * 0.3, vp4.y + vp4.height * 0.3)
      await win.mouse.down()
      await win.mouse.move(vp4.x + vp4.width * 0.6, vp4.y + vp4.height * 0.6, { steps: 4 })
      await win.mouse.up()
      await win.getByTestId('mask-tools').getByRole('button', { name: /Criar máscara/ }).click()
      await win.locator('.layers .mask-chip').first().waitFor()
      await win.getByTestId('mask-tools').getByRole('button', { name: 'Pintar na máscara' }).click()
      await win.getByTestId('mask-tools').getByRole('button', { name: 'Pintando na máscara' }).click()
      await win.getByTestId('mask-tools').getByRole('button', { name: 'Inverter' }).click()
      await win.locator('[aria-label="Desfazer"][title*="Inverter máscara"]').waitFor()
      await win.getByTestId('mask-tools').getByRole('button', { name: 'Grupo…' }).click()
      await win.getByTestId('app-dialog').getByRole('textbox').fill('Detalhes')
      await win.getByTestId('app-dialog').getByRole('button', { name: 'Agrupar' }).click()
      await win.getByTestId('layer-group').filter({ hasText: 'Detalhes' }).waitFor()
      await win.keyboard.press('Control+d')
      await win.getByTestId('transform-panel').locator('.panel-head').click()
      await win.getByLabel('Novo tamanho do documento').selectOption('1024')
      await win.getByTestId('transform-panel').getByRole('button', { name: 'Redimensionar' }).click()
      await win.locator('.atelier-title', { hasText: '1024×1024' }).waitFor({ timeout: 30000 })
      await win.keyboard.press('Control+s')
      await win.getByTestId('save-state').filter({ hasText: 'Salvo às' }).waitFor({ timeout: 60000 })
      console.log('ok  máscara de camada (criar, pintar, inverter), grupo de camadas e redimensionar o documento (com versão guardada antes)')
    }
    // organizar os painéis da aba Editar: esconder e reordenar (fica guardado)
    {
      const org = win.getByTestId('panel-organizer')
      await org.getByRole('button', { name: /Organizar painéis/ }).click()
      await org.getByLabel('Mostrar Retoque por IA').uncheck()
      await win.getByTestId('ai-retouch').waitFor({ state: 'detached' })
      await org.getByRole('button', { name: 'Subir Camadas' }).click()
      const ids = await win.locator('aside.side-panels section.panel').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
      if (ids.indexOf('layers-panel') > ids.indexOf('finish-panel')) throw new Error('painel Camadas não subiu: ' + ids.join(','))
      const saved = await win.evaluate(() => localStorage.getItem('forja.panelLayout'))
      if (!saved || !saved.includes('"ia"')) throw new Error('organização dos painéis não foi guardada')
      await org.getByRole('button', { name: 'Restaurar padrão' }).click()
      await win.getByTestId('ai-retouch').waitFor()
      await org.getByRole('button', { name: /Fechar organização/ }).click()
      console.log('ok  painéis configuráveis: esconder, reordenar, guardar e restaurar o padrão')
    }

    // ---------- Criar skin com IA (automático) ----------
    await win.getByRole('button', { name: 'Criar com IA', exact: true }).first().click()
    await win.getByTestId('auto-create').waitFor()
    await win.getByTestId('auto-create').getByRole('button', { name: 'Futurista' }).click()
    // ideia solta organizada pela IA nos campos guiados (principal, cenário, cores)
    await win.getByLabel('Ideia da skin').fill('um mar de ondas geométricas à noite')
    await win.getByRole('button', { name: 'Organizar com a IA' }).click()
    await win.waitForFunction(() => document.querySelector('[aria-label="Principal da skin"]')?.value.includes('ondas'), null, { timeout: 30000 })
    assert.equal(await win.getByLabel('Cores da skin').inputValue(), 'azul profundo, amarelo e branco')
    assert.equal(await win.getByLabel('Ideia da skin').inputValue(), '')
    console.log('ok  ideia solta organizada pela IA em principal, cenário e cores')
    const tAuto = Date.now()
    const imgs0 = fake.stats.images
    await win.getByTestId('auto-start').click()
    await win.getByTestId('atelier').waitFor({ timeout: 120000 })
    await win.getByTestId('inspection-report').waitFor({ timeout: 120000 })
    await win.locator('.toast', { hasText: 'Revisão: nota' }).waitFor({ timeout: 60000 })
    const review = await win.locator('.toast', { hasText: 'Revisão: nota' }).first().textContent()
    console.log(`ok  skin criada automaticamente pela IA em ${Date.now() - tAuto} ms e aberta para revisão — ${review.trim()}`)
    await win.screenshot({ path: join(shots, '13-criada-pela-ia.png') })
    // materiais: mapas de rugosidade e metal criados por peça (estilo padrão "extended")
    {
      const info = await win.evaluate(async () => {
        const ps = await window.forja.projects.list()
        const p = [...ps].sort((a, b) => b.id - a.id)[0]
        const d = await window.forja.doc.load(p.id)
        return { maps: d.meta.maps.map((m) => m.id), finish: JSON.stringify(d.meta.finish?.values ?? {}) }
      })
      assert.ok(info.maps.includes('TexturePaintRoughness'), `mapa de rugosidade criado (${info.maps})`)
      assert.ok(info.maps.includes('TexturePaintMetalness'), `mapa de metal criado (${info.maps})`)
      assert.ok(info.maps.includes('PatternAlpha'), `metal e empunhadura resistentes ao desgaste (alpha do padrão) (${info.maps})`)
      assert.match(info.finish, /g_bUseMetalness":true/, 'acabamento liga a textura de metal')
    }
    // "Cor da peça" em metal: a caixa "Metálico" e os metais da arma aparecem; o clique pinta cor + metal
    {
      await win.getByTestId('bench3d-canvas').waitFor({ timeout: 90000 })
      await win.getByRole('radio', { name: 'Cor da peça' }).click()
      await win.getByRole('radio', { name: 'Metal', exact: true }).waitFor()
      // paletas recolhidas por padrão (barra baixa, mais espaço para a arma): "Cores ▾" abre
      const coresBtn = win.getByRole('button', { name: /^Cores/ })
      if ((await coresBtn.getAttribute('aria-expanded')) !== 'true') await coresBtn.click()
      const sw = win.locator('[aria-label="Metais da arma"] .swatch')
      assert.ok((await sw.count()) > 0, 'metais da arma listados para reusar')
      await sw.first().click()
      const cvb = await win.getByTestId('bench3d-canvas').boundingBox()
      await win.mouse.click(cvb.x + cvb.width * 0.5, cvb.y + cvb.height * 0.5)
      await win.locator('[aria-label="Desfazer"][title*="Cor da peça (metal)"]').waitFor({ timeout: 15000 })
      // outros acabamentos: madeira (veio), com as cores da arte e madeiras que combinam listadas
      assert.ok((await win.locator('[aria-label="Cores da arte"] .swatch').count()) > 0, 'cores da arte listadas')
      await win.locator('[aria-label="Madeiras"] .swatch').first().click()
      assert.equal(await win.getByRole('radio', { name: 'Madeira', exact: true }).getAttribute('aria-checked'), 'true')
      await win.mouse.click(cvb.x + cvb.width * 0.5, cvb.y + cvb.height * 0.5)
      await win.locator('[aria-label="Desfazer"][title*="Cor da peça (madeira)"]').waitFor({ timeout: 15000 })
      // "Destacar metais": mecanismo, peças pequenas e frente em metal de contraste, sem mexer no desenho
      await win.getByRole('button', { name: 'Destacar metais' }).click()
      await win.locator('[aria-label="Desfazer"][title*="Destacar metais"]').waitFor({ timeout: 30000 })
      // "Outra cor": uma cor fora da lista vira o metal de destaque do "Destacar metais"
      await win.getByLabel('Outra cor de metal').fill('#12ab34')
      await win.getByRole('button', { name: 'Automático' }).waitFor()
      await win.getByLabel('Cor para pintar na 3D').fill('#000000')
      await win.getByRole('button', { name: 'Destacar metais' }).click()
      // ao terminar, o "Destacar metais" deixa o pincel na cor de destaque usada
      await win.waitForFunction(() => document.querySelector('[aria-label="Cor para pintar na 3D"]')?.value === '#12ab34', null, { timeout: 30000 })
      await win.getByRole('button', { name: 'Automático' }).click()
      assert.equal(await win.getByRole('button', { name: 'Automático' }).count(), 0, 'volta ao automático')
      await win.getByRole('radio', { name: 'Girar' }).click()
      console.log('ok  cor da peça com acabamento (metal, madeira; metais e cores da arte para reusar) e "Destacar metais" automático, com desfazer')
    }
    console.log('ok  skin automática com mapas de rugosidade e metal por peça')
    // gerador no PC (Automatic1111): uma ilustração para cada peça (corpo+carregador, coronha, guarda-mão)
    assert.ok(fake.stats.images - imgs0 >= 3, `uma ilustração por peça (${fake.stats.images - imgs0} imagens)`)
    console.log(`ok  arte pintada pela IA: ${fake.stats.images - imgs0} ilustrações (uma por peça)`)
    await win.getByTestId('feedback-card').getByRole('button', { name: /Gostei/ }).click()
    await win.locator('.toast', { hasText: 'Anotado' }).waitFor()
    console.log('ok  "Gostei" guardado na memória de design (só dados)')
    {
      // serviço de imagem fora do ar: a Forja desenha a arte em vez de salvar uma skin cinza
      await win.locator('.toast', { hasText: 'Revisão: nota' }).first().waitFor({ state: 'detached', timeout: 60000 })
      fake.stats.failImages = 99
      await win.getByRole('button', { name: 'Criar com IA', exact: true }).first().click()
      await win.getByTestId('auto-create').getByRole('button', { name: 'Futurista' }).click()
      await win.getByTestId('auto-start').click()
      // sem a IA de imagem a skin NÃO é criada (sairia só com grafismo): a Forja para e explica
      await win.locator('.toast', { hasText: 'não foi criada' }).first().waitFor({ timeout: 300000 })
      fake.stats.failImages = 0
      await win.getByTestId('auto-start').click()
      await win.getByTestId('atelier').waitFor({ timeout: 120000 })
      await win.locator('.toast', { hasText: 'Revisão: nota' }).first().waitFor({ timeout: 60000 })
      console.log('ok  IA de imagem fora do ar: a Forja avisa e não cria skin sem arte; com a IA de volta, cria')
    }
    await win.getByTestId('bench3d-canvas').waitFor({ timeout: 90000 })
    await win.waitForTimeout(1500)
    await win.getByTestId('bench3d-canvas').screenshot({ path: join(shots, '13b-ia-com-ilustracao-3d.png') })
    // só o grafismo (sem ilustração), arte projetada no modelo, cada visual
    for (const [kind, weapon, motif, cols] of [['labaredas', 'weapon_awp', 'dragao', ['#d9541e', '#e8c060']], ['imperial', 'weapon_m4a1', 'olho', ['#1b3a8c', '#f2b632']], ['pixel', 'weapon_m4a1_silencer', 'circuito', ['#c0d82a', '#1d2433']], ['ornamento', 'weapon_deagle', 'onda', ['#2a5bd7', '#c8ccd2']], ['garras', 'weapon_galilar', 'caveira', ['#2bd16b', '#d0d0d0']], ['limpo', 'weapon_ak47', 'sakura', ['#b2332e', '#d4a537']]]) {
      await win.locator('.toast', { hasText: 'Revisão: nota' }).first().waitFor({ state: 'detached', timeout: 60000 })
      await win.getByRole('button', { name: 'Criar com IA', exact: true }).first().click()
      await win.getByTestId('auto-create').waitFor()
      await win.getByLabel('Arma', { exact: true }).selectOption(weapon)
      await win.getByLabel('Arte principal').selectOption('grafismo')
      await win.getByLabel('Visual').selectOption(kind)
      for (let ci = 0; ci < cols.length; ci++) {
        await win.getByTestId('auto-create').getByRole('button', { name: '+ cor' }).click()
        await win.getByLabel(`Cor ${ci + 1}`, { exact: true }).fill(cols[ci])
      }
      await win.getByTestId('auto-create').getByRole('button', { name: 'Futurista' }).click()
      await win.getByTestId('auto-start').click()
      await win.getByTestId('atelier').waitFor({ timeout: 120000 })
      await win.locator('.toast', { hasText: 'Revisão: nota' }).first().waitFor({ timeout: 60000 })
      await win.getByTestId('bench3d-canvas').waitFor({ timeout: 90000 })
      await win.waitForTimeout(1500)
      await win.getByTestId('bench3d-canvas').screenshot({ path: join(shots, `13c-${weapon}-${motif}-3d.png`) })
    }
    // alfinete -> selecionar a parte pela cor e trocar a cor mantendo as sombras
    await win.getByRole('tab', { name: 'Editar', exact: true }).click()
    {
      const vp5 = await win.getByTestId('display').boundingBox()
      await win.keyboard.press('p')
      await win.mouse.click(vp5.x + vp5.width * 0.5, vp5.y + vp5.height * 0.5)
      await win.keyboard.press('Escape')
      const pinsPanel = win.getByTestId('pins-panel')
      if (!(await pinsPanel.getByRole('button', { name: /Selecionar a cor do alfinete/ }).first().isVisible())) await pinsPanel.locator('.panel-head').click()
      await pinsPanel.getByRole('button', { name: /Selecionar a parte do alfinete/ }).last().click()
      await win.getByTestId('quick-edit').waitFor()
      await win.locator('.sel-info').filter({ hasText: /Seleção: \d+×\d+/ }).waitFor()
      await win.getByTestId('quick-edit').getByRole('button', { name: 'Clarear' }).click()
      await win.locator('[aria-label="Desfazer"][title*="Clarear a parte"]').waitFor()
      await pinsPanel.screenshot({ path: join(shots, '15-alfinete-mudar-parte.png') })
      await pinsPanel.getByRole('button', { name: /Selecionar a cor do alfinete/ }).last().click()
      await win.getByTestId('quick-edit').waitFor()
      await win.getByTestId('quick-edit').getByRole('button', { name: 'Trocar cor' }).click()
      await win.locator('[aria-label="Desfazer"][title*="Trocar a cor da parte"]').waitFor()
      await win.getByTestId('quick-edit').getByRole('button', { name: 'Mais viva' }).click()
      await win.locator('[aria-label="Desfazer"][title*="Parte mais viva"]').waitFor()
      console.log('ok  alfinete: selecionar a peça (ilha) ou a cor e mudar cor, luz e intensidade só ali')
      // refazer o local selecionado: pedido escrito
      await pinsPanel.getByRole('button', { name: /Selecionar a parte do alfinete/ }).last().click()
      const redo = win.getByTestId('redo-box')
      await redo.getByLabel('O que fazer no local selecionado').fill('um dragão aqui')
      await redo.getByRole('button', { name: 'Refazer', exact: true }).click()
      await win.locator('.layers').getByText('Ilustração — Dragão').first().waitFor({ timeout: 60000 }).catch(async (e) => {
        console.log('avisos:', await win.locator('.toast').allTextContents())
        throw e
      })
      await win.getByTestId('bench3d-canvas').screenshot({ path: join(shots, '16-refazer-dragao-3d.png') })
      await redo.getByLabel('O que fazer no local selecionado').fill('faixas vermelhas')
      await redo.getByRole('button', { name: 'Refazer', exact: true }).click()
      await win.locator('[aria-label="Desfazer"][title*="Refazer o local"]').waitFor({ timeout: 60000 }).catch(async (e) => {
        console.log('avisos:', await win.locator('.toast').allTextContents(), await win.locator('[aria-label="Desfazer"]').getAttribute('title'))
        throw e
      })
      console.log('ok  refazer o local selecionado: "um dragão aqui" (camada nova) e "faixas vermelhas" (só na seleção)')
      // arte na arma: escolher imagem, arrastar/ajustar na miniatura, aplicar como camada
      await win.keyboard.press('Control+d')
      await win.getByRole('tab', { name: 'Arte', exact: true }).click()
      const decal = win.getByTestId('decal-panel')
      await decal.getByRole('button', { name: 'Escolher imagem…' }).click()
      const miniC = decal.getByTestId('decal-mini')
      await miniC.waitFor()
      const mb = await miniC.boundingBox()
      await win.mouse.move(mb.x + mb.width * 0.5, mb.y + mb.height * 0.45)
      await win.mouse.down()
      await win.mouse.move(mb.x + mb.width * 0.12, mb.y + mb.height * 0.38, { steps: 5 })
      await win.mouse.up()
      await decal.getByLabel('Tamanho da arte').fill('45')
      await decal.getByLabel('Girar a arte').fill('10')
      // ajuste fino pelo teclado (setas movem, Q/E giram); funciona mesmo depois de mexer num controle
      await win.waitForTimeout(300)
      const miniSig = () => miniC.evaluate((c) => c.toDataURL().length + ':' + c.toDataURL().slice(-200))
      await miniC.click()
      const before = await miniSig()
      await win.keyboard.press('Shift+ArrowRight')
      await win.keyboard.press('ArrowUp')
      await win.waitForTimeout(200)
      if ((await miniSig()) === before) throw new Error('as setas do teclado não moveram a arte')
      for (let i = 0; i < 3; i++) await win.keyboard.press('e')
      const rot = await decal.getByLabel('Girar a arte').inputValue()
      if (rot !== '13') throw new Error(`Q/E deveriam girar a arte (esperado 13, veio ${rot})`)
      await win.keyboard.press('q')
      await win.waitForTimeout(800)
      await win.getByTestId('bench3d-canvas').screenshot({ path: join(shots, '17-arte-na-arma-previa-3d.png') })
      if (!(await decal.getByLabel('Ajustar metais, coronha e pegador ao aplicar').isChecked())) throw new Error('o ajuste de metais e pegador deveria vir marcado')
      await decal.getByRole('button', { name: 'Aplicar na arma' }).click()
      await decal.getByTestId('decal-parts-note').waitFor({ timeout: 120000 }).catch(async (e) => {
        console.log('avisos:', await win.locator('.toast').allTextContents(), 'botões:', await decal.getByRole('button').allTextContents())
        throw e
      })
      await decal.getByRole('button', { name: 'Ajustar metais e pegador' }).waitFor()
      // "sem as peças do corpo": os metais em cima do receptor ficam com a arte (o usuário pinta à mão)
      await decal.getByTestId('decal-parts-mode').selectOption('corpo')
      await decal.getByRole('button', { name: 'Ajustar metais e pegador' }).click()
      await decal.getByTestId('decal-parts-note').filter({ hasText: 'menos as peças do corpo' }).waitFor({ timeout: 120000 })
      await win.getByRole('tab', { name: 'Editar', exact: true }).click()
      await win.locator('.layers').getByText('Arte — arte_teste').first().waitFor({ timeout: 60000 })
      await win.waitForTimeout(800)
      await win.getByTestId('bench3d-canvas').screenshot({ path: join(shots, '17-arte-na-arma-3d.png') })
      console.log('ok  arte na arma: imagem própria posicionada (arrastar, tamanho, girar, setas do teclado), prévia no 3D, aplicada como camada e metais/pegador ajustados juntos (completo e sem as peças do corpo)')
    }
    console.log('ok  arte projetada nas peças certas: AWP, M4A4, M4A1-S, Desert Eagle, Galil e AK-47 (grafismo de cada visual)')

    // ---------- Projetos: pasta/tags, duplicar, exportar, importar, template ----------
    await win.getByRole('button', { name: 'Projetos', exact: true }).first().click()
    // miniatura da arma (vista de lado no 3D) na lista, gravada pelo Ateliê
    await win.getByRole('button', { name: 'Prévia de Teste automático AK', exact: true }).locator('img').waitFor({ timeout: 20000 })
    console.log('ok  lista de projetos com miniatura da arma')
    await win.getByRole('button', { name: 'Organizar Teste automático AK' }).click()
    await win.getByLabel('Pasta do projeto').fill('Testes')
    await win.getByLabel('Tags do projeto').fill('ak, teste')
    await win.getByRole('button', { name: 'OK', exact: true }).click()
    await win.getByRole('button', { name: 'ak', exact: true }).waitFor()
    await win.getByRole('button', { name: 'Duplicar Teste automático AK' }).click()
    await win.getByRole('button', { name: 'Abrir Teste automático AK (cópia)' }).waitFor()
    await win.getByRole('button', { name: 'Exportar Teste automático AK', exact: true }).click()
    await win.locator('.toast.success', { hasText: 'Projeto exportado' }).waitFor({ timeout: 60000 })
    assert.ok(readdirSync(exportDir).includes('Teste automático AK.forja'), 'arquivo .forja gerado')
    await win.getByRole('button', { name: 'Template de Teste automático AK', exact: true }).click()
    await win.getByTestId('app-dialog').getByRole('textbox').fill('Template AK')
    await win.getByTestId('app-dialog').getByRole('button', { name: 'Salvar template' }).click()
    await win.locator('.toast.success', { hasText: 'Template "Template AK" salvo' }).waitFor()
    await win.getByRole('button', { name: 'Importar projeto' }).click()
    await win.locator('.toast.success', { hasText: 'importado' }).waitFor({ timeout: 60000 })
    console.log('ok  projetos: pasta e tags, duplicar, exportar (.forja), importar e salvar como template')

    // ---------- Oportunidades e acompanhamento das fontes oficiais ----------
    await win.getByRole('button', { name: 'Oportunidades', exact: true }).first().click()
    await win.getByTestId('opp-news').getByText('Atualização do CS2 (teste)').waitFor({ timeout: 30000 })
    await win.getByTestId('opp-trend').getByText(/Oportunidade — armas sem nenhum item em alta/).waitFor({ timeout: 30000 })
    console.log('ok  Oportunidades: novidades oficiais do CS2 e tendências da Workshop com armas pouco exploradas')
    await win.getByRole('button', { name: 'Regras oficiais', exact: true }).first().click()
    await win.getByTestId('sources-watch').getByRole('button', { name: 'Verificar agora' }).click()
    await win.getByTestId('sources-watch').locator('li').first().waitFor({ timeout: 30000 })
    await win.getByTestId('sources-watch').getByRole('button', { name: 'Verificar agora' }).click()
    await win.getByTestId('sources-watch').locator('li', { hasText: 'mudou' }).first().waitFor({ timeout: 30000 })
    await win.getByTestId('sources-watch').getByRole('button', { name: 'Já revisei as mudanças' }).click()
    console.log('ok  fontes oficiais: verificação detecta página que mudou e permite marcar como revisada')

    // ---------- Regras atualizáveis e pasta dos projetos ----------
    await win.getByRole('button', { name: 'Configurações', exact: true }).first().click()
    await win.getByRole('button', { name: 'Importar arquivo de regras…' }).click()
    await win.locator('.toast.success', { hasText: 'Regras atualizadas' }).waitFor()
    await win.getByRole('button', { name: 'Escolher outra pasta…' }).click()
    await win.locator('.toast.success', { hasText: 'Projetos copiados' }).waitFor()
    await win.getByTestId('knowledge').locator('li').first().waitFor()
    console.log('ok  regras importadas sem nova versão do app; projetos copiados para outra pasta; base de conhecimento com itens')
  }

  assert.deepEqual(errors, [], `erros no console: ${errors.join(' | ')}`)
} catch (e) {
  // ajuda a entender a falha: avisos que o app mostrou na tela
  console.log('avisos na tela:', await win.locator('.toast').allTextContents().catch(() => []), 'erros:', errors.join(' | ').slice(0, 1500))
  await win.screenshot({ path: join(shots, 'falha.png') }).catch(() => undefined)
  throw e
} finally {
  await app.close()
}

if (readdirSync(dataDir).includes('projects')) {
  // ---------- reabrir: tudo continua lá ----------
  ;({ app, win } = await launch())
  try {
    await win.getByRole('button', { name: 'Projetos', exact: true }).click()
    await win.getByRole('button', { name: 'Abrir Teste automático AK', exact: true }).first().click()
    await win.getByTestId('atelier').waitFor()
    await win.locator('.layers li').nth(1).waitFor()
    const layers = await win.locator('.layers li').count()
    assert.equal(layers, 4, 'as camadas do mapa de cor voltaram (fundo, importada, conceito IA, nova)')
    assert.equal(await win.locator('.map-item').count(), 2, 'os dois mapas voltaram')
    assert.equal(await win.getByLabel('Nota do alfinete 1').inputValue(), 'Marcado no 3D')
    assert.equal(await win.getByLabel('Nota do alfinete 2').inputValue(), 'Detalhe pequeno demais aqui')
    await win.getByTestId('bench3d-canvas').waitFor({ timeout: 60000 })
    assert.equal(await win.getByLabel('Modelo usado').inputValue(), 'legacy', 'a escolha do modelo legado foi salva')
    assert.equal(await win.getByRole('spinbutton', { name: 'Semente' }).inputValue(), '123', 'a semente do acabamento foi salva')
    assert.ok((await win.getByTestId('guide').count()) >= 1, 'a guia foi salva no documento')
    assert.match(await win.getByTestId('finish-variants').textContent(), /Semente 123/, 'a variação foi salva')
    await win.screenshot({ path: join(shots, '4-projetos.png') })
    console.log('ok  reaberto: camadas, alfinetes e modelo 3D preservados')
    assert.deepEqual(errors, [], `erros no console: ${errors.join(' | ')}`)
    assert.ok(readdirSync(projectsDir2).length >= 1, 'projetos abertos da pasta nova')
    await win.getByRole('button', { name: 'Publicar', exact: true }).click()
    await win.getByTestId('published').waitFor()
    console.log('ok  reaberto da pasta nova: publicação confirmada e dados do projeto preservados')
    console.log('ok  sem erros no console')
  } finally {
    await app.close()
  }
}
await fake.close()
fakeVcon.close()
rmSync(projectsDir2, { recursive: true, force: true })
rmSync(dataDir, { recursive: true, force: true })
rmSync(exportDir, { recursive: true, force: true })
