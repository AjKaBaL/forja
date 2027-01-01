// Teste do app EMPACOTADO (pasta gerada pelo instalador): abre escondido, confere regras, banco e 3D.
// Uso: node e2e/packaged.mjs <pasta com Forja.exe>
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = process.argv[2]
const dataDir = mkdtempSync(join(tmpdir(), 'forja-pkg-'))
const app = await electron.launch({ executablePath: join(dir, 'Forja.exe'), env: { ...process.env, FORJA_TEST_HIDDEN: '1', FORJA_LANG: 'pt', FORJA_DATA_DIR: dataDir } })
const errors = []
try {
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.getByRole('heading', { name: 'Bem-vindo à Forja' }).waitFor()
  await win.getByRole('button', { name: 'Regras oficiais', exact: true }).first().click()
  await win.locator('.rule').first().waitFor()
  const n = await win.locator('.rule').count()
  assert.ok(n >= 30, `regras carregadas da pasta resources (${n})`)
  await win.getByRole('button', { name: 'Ambiente', exact: true }).first().click()
  await win.waitForFunction(() => document.querySelectorAll('.check').length >= 7, null, { timeout: 30000 })
  await win.keyboard.press('Control+n')
  await win.getByPlaceholder('Ex.: AK-47 Maré Neon').fill('Teste empacotado')
  await win.getByRole('button', { name: 'Criar projeto' }).click()
  await win.getByTestId('atelier').waitFor()
  await win.getByTestId('save-state').filter({ hasText: 'Salvo' }).waitFor({ timeout: 20000 })
  const version = await app.evaluate(({ app }) => app.getVersion())
  console.log(`ok  app empacotado ${version}: ${n} regras, projeto criado e salvo`)
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
}
