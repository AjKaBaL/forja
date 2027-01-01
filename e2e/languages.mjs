// Passeia pelo app escondido em cada idioma, guarda fotos das telas e compara com o português:
// texto igual nos dois idiomas é texto que ficou sem tradução.
// Uso: node e2e/languages.mjs [en es zh ru ko] (precisa de npm run build antes)
import { _electron as electron } from 'playwright-core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeServices } from './fakeServices.mjs'

const root = join(import.meta.dirname, '..')
const shots = join(root, 'e2e', 'screenshots')
mkdirSync(shots, { recursive: true })
const fake = await startFakeServices()
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['en', 'es', 'zh', 'ru', 'ko']

/** Nomes que são iguais em todos os idiomas. */
const SAME = /^(Forja|Steam|Steam Web API|Counter-Strike 2|CS2.*|Workshop Tools|Workshop|WebGL 2|UV|RGB|AI|PSD|TGA|PNG|App|Albedo|Alpha|Overlay|Windows.*|GitHub|Weapon Finish|Hydrographic|Patina|Gunsmith|Solid Color|Spray-Paint.*|Anodized.*|Custom Paint Job.*|AK-47.*|.*\b(Extended|Case Hardening)\b.*|Ctrl\+.*|https?:.*|[\d\s×.,:/%+\-–—·#()]+|[A-Z]:\\.*)$/

const collect = () => {
  const out = new Set()
  const skip = (el) => el.closest('[translate="no"],script,style,code,pre')
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const p = walk.currentNode.parentElement
    const s = walk.currentNode.data.trim()
    if (p && /\p{L}/u.test(s) && !skip(p)) out.add(s)
  }
  for (const el of document.querySelectorAll('[title],[placeholder],[aria-label],[alt]'))
    if (!skip(el)) for (const a of ['title', 'placeholder', 'aria-label', 'alt']) {
      const s = el.getAttribute(a)?.trim()
      if (s && /\p{L}/u.test(s)) out.add(s)
    }
  return [...out]
}

async function walk(lang) {
  const dataDir = mkdtempSync(join(tmpdir(), `forja-lang-${lang}-`))
  const seen = {}
  const app = await electron.launch({
    args: [root],
    cwd: root,
    env: { ...process.env, FORJA_TEST_HIDDEN: '1', FORJA_LANG: lang, FORJA_DATA_DIR: dataDir, FORJA_TEST_NO_LAUNCH: '1', FORJA_STEAM_API: fake.base, FORJA_STEAM_COMMUNITY: fake.base, FORJA_GITHUB_API: fake.base, FORJA_TEST_SOURCES_BASE: fake.base, ELECTRON_RENDERER_URL: '' }
  })
  try {
    const win = await app.firstWindow()
    const errors = []
    win.on('pageerror', (e) => errors.push(String(e)))
    await win.setViewportSize({ width: 1440, height: 900 })
    await win.locator('.nav-item').first().waitFor()
    const look = async (name, full = false) => {
      await win.waitForTimeout(700)
      for (const s of await win.evaluate(collect)) seen[s] ??= name
      await win.screenshot({ path: join(shots, `lang-${lang}-${name}.png`), fullPage: full })
    }
    await win.locator('.mode-switch button').nth(1).click()
    await win.evaluate(() => window.forja.projects.create({ name: 'AK-47 Lumen', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: '', docSize: 2048 }))
    await win.reload()
    await win.locator('.nav-item').first().waitFor()
    await look('home')
    for (const [name, key] of [['environment', 3], ['rules', 4], ['references', 6], ['collections', 7], ['settings', 8], ['autocreate', 9], ['opportunities', 0], ['projects', 2]]) {
      await win.keyboard.press(`Control+${key}`)
      if (name === 'environment') await win.waitForFunction(() => document.querySelectorAll('.check').length >= 7, null, { timeout: 30000 })
      await win.waitForTimeout(400)
      if (name === 'settings') for (const b of await win.locator('[data-testid="ai-kind-text"] .link, [data-testid="local-services"] .link').all()) await b.click().catch(() => undefined)
      await look(name, true)
    }
    await win.keyboard.press('Control+n')
    await look('new-project')
    await win.keyboard.press('Control+2')
    await win.locator('.proj-thumb').first().click()
    await win.getByTestId('atelier').waitFor({ timeout: 30000 })
    await win.waitForTimeout(3000)
    const tabs = win.locator('[data-testid="atelier"] [role="tab"]')
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click()
      for (const d of await win.locator('details:not([open]) > summary').all()) await d.click().catch(() => undefined)
      await look(`atelier-${i}`)
    }
    // janela de publicar
    const pub = win.locator('[data-testid="atelier"] .btn.sm.primary').first()
    if (await pub.count()) {
      await pub.click()
      for (let i = 0; i < 6; i++) {
        await look(`publish-${i}`)
        const step = win.locator('.pw-steps button').nth(i + 1)
        if (!(await step.count())) break
        await step.click()
      }
    }
    if (errors.length) console.log(lang, 'ERROS', errors)
  } finally {
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
  return seen
}

const [pt, first] = await Promise.all([walk('pt'), walk(wanted[0])])
const result = { [wanted[0]]: first }
for (let i = 1; i < wanted.length; i += 2) {
  const pair = wanted.slice(i, i + 2)
  const got = await Promise.all(pair.map(walk))
  pair.forEach((l, k) => (result[l] = got[k]))
}
let bad = 0
const report = {}
for (const [l, seen] of Object.entries(result)) {
  report[l] = Object.entries(seen).filter(([s]) => s in pt && !SAME.test(s))
  console.log(`${l}: ${Object.keys(seen).length} textos, ${report[l].length} iguais ao português`)
  bad += report[l].length
}
writeFileSync(join(shots, 'languages.json'), JSON.stringify({ report, textos: Object.keys(pt) }, null, 1))
fake.close?.()
process.exit(bad && process.env.FORJA_LANG_STRICT ? 1 : 0)
