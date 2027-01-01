import { describe, expect, it } from 'vitest'
import { cleanServicesConfig, LocalServices, type ServiceDeps, type ServicesConfig } from '../src/main/services/localServices'

function fake(cfg: ServicesConfig) {
  let t = 0
  let up = false
  let alive = false
  const calls: string[] = []
  const deps: ServiceDeps = {
    env: { LOCALAPPDATA: 'L', USERPROFILE: 'U' },
    exists: (p) => p.split(String.fromCharCode(92)).join('/').endsWith('Ollama/ollama.exe'),
    spawn: (l) => {
      calls.push(`spawn ${l.cmd} ${l.args.join(' ')}`)
      return 4242
    },
    run: (l) => calls.push(`run ${l.cmd}`),
    killTree: (pid) => calls.push(`killTree ${pid}`),
    killImage: (n) => calls.push(`killImage ${n}`),
    probe: async (url) => url.includes('11434') && up,
    alive: () => alive,
    log: () => undefined,
    now: () => t
  }
  return { svc: new LocalServices(deps, () => cfg), calls, setUp: (v: boolean) => (up = v), advance: (ms: number) => (t += ms), setAlive: (v: boolean) => (alive = v) }
}

describe('serviços de IA no PC', () => {
  it('subindo devagar (processo ainda vivo): não abre outra cópia; se o processo morreu, abre de novo', async () => {
    const f = fake({ ollama: { autoStart: true } })
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn'))).toHaveLength(1)
    f.setAlive(true)
    f.advance(10 * 60_000)
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn'))).toHaveLength(1)
    f.setAlive(false)
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn'))).toHaveLength(2)
  })

  it('abre o Ollama ligado, espera subir e reabre se ele fechar com a Forja aberta', async () => {
    const f = fake({ ollama: { autoStart: true } })
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn')).length).toBe(1)
    expect(f.calls[0]).toMatch(/ollama\.exe serve$/)
    // ainda subindo: não abre de novo
    f.advance(5000)
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn')).length).toBe(1)
    f.setUp(true)
    f.advance(60_000)
    await f.svc.tick()
    // caiu: reabre
    f.setUp(false)
    f.advance(1000)
    await f.svc.tick()
    expect(f.calls.filter((c) => c.startsWith('spawn')).length).toBe(2)
    expect((await f.svc.status()).find((s) => s.id === 'ollama')?.restarts).toBe(1)
  })

  it('não insiste para sempre se o serviço cai sem parar', async () => {
    const f = fake({ ollama: { autoStart: true } })
    for (let i = 0; i < 20; i++) {
      await f.svc.tick()
      f.advance(31_000)
    }
    expect(f.calls.filter((c) => c.startsWith('spawn')).length).toBeLessThanOrEqual(6)
  })

  it('desligado: não abre nada; ao fechar a Forja, fecha os ligados (uma vez só)', async () => {
    const off = fake({ ollama: { autoStart: false } })
    await off.svc.tick()
    expect(off.calls).toEqual([])
    const on = fake({ ollama: { autoStart: true } })
    await on.svc.tick()
    on.svc.shutdown()
    on.svc.shutdown()
    expect(on.calls.filter((c) => c === 'killTree 4242').length).toBe(1)
    expect(on.calls).toContain('killImage ollama.exe')
    expect(on.calls).toContain('killImage ollama app.exe')
  })

  it('valida a configuração', () => {
    expect(cleanServicesConfig({ ollama: { autoStart: true }, a1111: { autoStart: true, path: 'C:/x/webui-user.bat' }, outro: { autoStart: true } })).toEqual({ ollama: { autoStart: true }, a1111: { autoStart: true, path: 'C:/x/webui-user.bat' } })
    expect(cleanServicesConfig({ a1111: { autoStart: true, path: 'C:/x/virus.exe' } })).toEqual({ a1111: { autoStart: true } })
  })
})
