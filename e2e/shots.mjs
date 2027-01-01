// Takes the README images with the app hidden. Usage: node e2e/shots.mjs <data folder with demo projects> <en|pt> <output folder>
import { _electron as electron } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeServices } from './fakeServices.mjs'

const root = join(import.meta.dirname, '..')
const [data, lang = 'en', out = join(root, 'docs')] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const fake = await startFakeServices()
const app = await electron.launch({
  args: [root],
  cwd: root,
  env: { ...process.env, FORJA_TEST_HIDDEN: '1', FORJA_LANG: lang, FORJA_DATA_DIR: data, FORJA_TEST_NO_LAUNCH: '1', FORJA_STEAM_API: fake.base, FORJA_STEAM_COMMUNITY: fake.base, FORJA_GITHUB_API: fake.base, FORJA_TEST_SOURCES_BASE: fake.base, ELECTRON_RENDERER_URL: '' }
})
const win = await app.firstWindow()
win.setDefaultTimeout(12000)
await win.setViewportSize({ width: 1440, height: 900 })
const shot = async (name) => {
  await win.evaluate(() => document.querySelectorAll('.toast').forEach((t) => (t.style.display = 'none')))
  await win.screenshot({ path: join(out, `${name}.png`) })
  console.log(name)
}
const open = async (i) => {
  await win.keyboard.press('Control+2')
  await win.locator('.proj-thumb').nth(i).click()
  await win.getByTestId('bench3d-canvas').waitFor({ timeout: 90000 })
  await win.waitForTimeout(7000)
}
try {
  await win.locator('.nav-item').first().waitFor()
  await win.evaluate(() => (localStorage.setItem('forja.theme', 'dark'), localStorage.setItem('forja.mode', 'avancado')))
  await win.reload()
  await win.locator('.recent-card').first().waitFor()
  await win.waitForTimeout(1500)
  await shot('home')
  await open(4)
  // new weapon, a little closer
  await win.locator('[data-testid="atelier"] button', { hasText: /^(Factory New|Nova de Fábrica)$/ }).first().click()
  const box = await win.getByTestId('bench3d-canvas').boundingBox()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.wheel(0, -60)
  await win.mouse.move(box.x + 5, box.y - 60)
  await win.waitForTimeout(1500)
  await shot('atelier')
  const tabs = win.locator('[data-testid="atelier"] .side-tabs [role="tab"], [data-testid="atelier"] [role="tablist"] [role="tab"]')
  await tabs.last().click()
  await win.locator('[data-testid="inspection-panel"] .btn.primary').first().click()
  await win.getByTestId('inspection-report').waitFor({ timeout: 60000 })
  await win.waitForTimeout(1500)
  await shot('inspection')
  await win.evaluate(() => window.forja.settings.set({ ai: { text: { provider: 'openai-compat', preset: 'pollinations-text', baseUrl: 'https://text.pollinations.ai/v1', model: 'openai' }, image: { provider: 'pollinations', preset: 'pollinations-image', baseUrl: 'https://image.pollinations.ai', model: '' } } }))
  await win.keyboard.press('Control+9')
  const fields = win.locator('[data-testid="auto-create"] input[placeholder]')
  const idea = lang === 'pt' ? ['um dragão de jade com olhos dourados', 'mar de nuvens ao amanhecer', 'verde jade, vermelho e branco'] : ['a jade dragon with glowing eyes', 'sea of clouds at dawn', 'jade green, red and white']
  for (let i = 0; i < 3; i++) await fields.nth(i).fill(idea[i])
  await win.locator('[data-testid="auto-create"] button', { hasText: /^(Oriental)$/ }).click()
  await win.waitForTimeout(1200)
  await shot('create')
  await win.keyboard.press('Control+8')
  await win.getByTestId('theme').selectOption('light')
  await win.keyboard.press('Control+2')
  await win.waitForTimeout(1500)
  await shot('light')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close()
  process.exit(process.exitCode ?? 0)
}
