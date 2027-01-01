// Testes contra a instalação real da Steam/CS2. São pulados em computadores sem o CS2.
import { describe, expect, it } from 'vitest'
import { findCs2, findSteamPath, scanFinishStyles, steamLibraries, workshopToolsPaths } from '../src/main/env/steam'
import { existsSync } from 'node:fs'

const steamPath = await findSteamPath()
const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
const tools = cs2 ? workshopToolsPaths(cs2.path) : null
const hasTemplates = !!tools && existsSync(tools.paintKitTemplates)

describe.skipIf(!hasTemplates)('instalação local do CS2 Workshop Tools', () => {
  it('encontra o CS2 com build', () => {
    expect(cs2!.buildId).toMatch(/^\d+$/)
  })

  it('lê todos os 9 estilos base dos templates oficiais', () => {
    const styles = scanFinishStyles(tools!.paintKitTemplates)
    const base = styles.filter((s) => s.variant === 'base')
    expect(base.map((s) => s.paintStyle).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(base.find((s) => s.paintStyle === 8)!.name).toBe('Gunsmith')
    // Todo estilo tem textura de padrão ou é Solid Color/Anodized
    for (const s of styles) expect(Object.keys(s.parameters).length).toBeGreaterThan(5)
  })

  it('encontra as variantes Extended do CS2', () => {
    const styles = scanFinishStyles(tools!.paintKitTemplates)
    expect(styles.some((s) => s.code === 'cu' && s.variant === 'extended')).toBe(true)
  })
})
