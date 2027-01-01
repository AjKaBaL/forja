// Fotos tiradas dentro do CS2: com o editor aberto e a skin no Inspect, a Forja manda os comandos
// de foto pelo console remoto do jogo (porta 29000) e troca as vistas do painel de inspeção
// (arma, em mãos, personagem) com cliques de mouse de verdade na janela do jogo — o painel não
// aceita cliques "por trás". Enquanto isso acontece (uns 20 segundos) o jogo fica na frente.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Socket } from 'node:net'
import { SAME_POSE } from '@shared/shots'
import { log } from '../log'
import { agentMenu, encodeCommand, INSPECT_MAPS, inspectButton, lastInspected, mapSetting, parsePackets, poseDrags, RESET_DRAGS, printText, restPoint, shotPlan, VCON_PORT, writtenShot, type ShotStep } from '@shared/vconsole'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Conexão com o console remoto do CS2. */
export class Vcon {
  /** Linhas que o jogo já tinha guardado antes da conexão (histórico). */
  history: string[] = []
  private live = false
  private rest: Uint8Array = new Uint8Array(0)
  private waiters: { test: (l: string) => boolean; done: (l: string) => void }[] = []

  private constructor(private sock: Socket) {
    sock.on('data', (d: Buffer) => this.onData(d))
  }

  static connect(port = VCON_PORT, timeoutMs = 3000): Promise<Vcon> {
    return new Promise((resolve, reject) => {
      const sock = new Socket()
      const t = setTimeout(() => {
        sock.destroy()
        reject(new Error('timeout'))
      }, timeoutMs)
      sock.once('error', (e) => {
        clearTimeout(t)
        reject(e)
      })
      sock.connect(port, '127.0.0.1', () => {
        clearTimeout(t)
        const v = new Vcon(sock)
        // o histórico chega logo após conectar; termina com "End VConsole Buffered Messages"
        const t2 = setTimeout(() => {
          v.live = true
          resolve(v)
        }, 1500)
        v.waitLine((l) => /End VConsole Buffered Messages/.test(l), 1500)
          .then(() => {
            clearTimeout(t2)
            v.live = true
            resolve(v)
          })
          .catch(() => undefined)
      })
    })
  }

  private onData(d: Buffer): void {
    const all = new Uint8Array(this.rest.length + d.length)
    all.set(this.rest)
    all.set(d, this.rest.length)
    const { packets, rest } = parsePackets(all)
    this.rest = rest.slice()
    for (const p of packets) {
      if (p.type !== 'PRNT') continue
      for (const line of printText(p.body).split('\n')) {
        if (!line.trim()) continue
        if (!this.live) this.history.push(line)
        for (const w of [...this.waiters]) {
          if (w.test(line)) {
            this.waiters.splice(this.waiters.indexOf(w), 1)
            w.done(line)
          }
        }
      }
    }
  }

  send(cmd: string): void {
    this.sock.write(encodeCommand(cmd))
  }

  waitLine(test: (l: string) => boolean, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const w = {
        test,
        done: (l: string) => {
          clearTimeout(t)
          resolve(l)
        }
      }
      const t = setTimeout(() => {
        const i = this.waiters.indexOf(w)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(new Error('timeout'))
      }, timeoutMs)
      this.waiters.push(w)
    })
  }

  close(): void {
    this.sock.destroy()
  }
}

// ---------- mouse e janela (Windows), por um PowerShell que fica aberto durante as fotos ----------

const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class ForjaInput {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MON i);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  public struct MON { public int Size; public RECT Full, Work; public uint Flags; }
  public struct RECT { public int L, T, R, B; }
  public struct POINT { public int X, Y; }
  public static IntPtr Find(uint pid, string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); if (sb.ToString() == title) { found = h; return false; } } return true; }, IntPtr.Zero);
    return found;
  }
  // com zoom do Windows (125%, 150%...) as medidas viriam encolhidas: pede pixels de verdade
  public static void RealPixels() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { } }
  // deixa a parte de dentro da janela em w x t (ou o maior que couber na tela, na mesma proporcao)
  public static string Size(IntPtr h, int w, int t) {
    if (IsIconic(h) || IsZoomed(h)) { ShowWindow(h, 9); System.Threading.Thread.Sleep(300); }
    RECT o, c; GetWindowRect(h, out o); GetClientRect(h, out c);
    int bw = o.R - o.L - c.R, bh = o.B - o.T - c.B;
    var m = new MON(); m.Size = Marshal.SizeOf(typeof(MON)); GetMonitorInfo(MonitorFromWindow(h, 2), ref m);
    int ww = m.Work.R - m.Work.L, wh = m.Work.B - m.Work.T;
    double s = Math.Min(1.0, Math.Min((ww - bw) / (double)w, (wh - bh) / (double)t));
    int nw = (int)(w * s) + bw, nh = (int)(t * s) + bh;
    SetWindowPos(h, IntPtr.Zero, m.Work.L + (ww - nw) / 2, m.Work.T + (wh - nh) / 2, nw, nh, 0x14);
    return Info(h);
  }
  public static string Info(IntPtr h) { RECT r; GetClientRect(h, out r); return r.R + " " + r.B; }
  public static void Focus(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, IntPtr.Zero); keybd_event(0x12, 0, 2, IntPtr.Zero);
    BringWindowToTop(h); SetForegroundWindow(h);
  }
  static POINT Scr(IntPtr h, int x, int y) { var p = new POINT { X = x, Y = y }; ClientToScreen(h, ref p); return p; }
  public static void Move(IntPtr h, int x, int y) { var p = Scr(h, x, y); SetCursorPos(p.X, p.Y); }
  public static void Click(IntPtr h, int x, int y) { Move(h, x, y); System.Threading.Thread.Sleep(60); mouse_event(2, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(4, 0, 0, 0, IntPtr.Zero); }
  public static void Drag(IntPtr h, int x, int y, int dx, int dy) {
    Move(h, x, y); System.Threading.Thread.Sleep(80); mouse_event(2, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(60);
    for (int i = 1; i <= 24; i++) { Move(h, x + dx * i / 24, y + dy * i / 24); System.Threading.Thread.Sleep(24); }
    System.Threading.Thread.Sleep(150); mouse_event(4, 0, 0, 0, IntPtr.Zero);
  }
}
"@
[ForjaInput]::RealPixels()
[Console]::Out.WriteLine('pronto')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $a = $line.Split(' ')
  try {
    switch ($a[0]) {
      'find' { $h = [ForjaInput]::Find([uint32]$a[1], ($a[2..($a.Length-1)] -join ' ')); [Console]::Out.WriteLine("ok $h") }
      'info' { [Console]::Out.WriteLine('ok ' + [ForjaInput]::Info([IntPtr][long]$a[1])) }
      'size' { [Console]::Out.WriteLine('ok ' + [ForjaInput]::Size([IntPtr][long]$a[1], [int]$a[2], [int]$a[3])) }
      'focus' { [ForjaInput]::Focus([IntPtr][long]$a[1]); [Console]::Out.WriteLine('ok') }
      'move' { [ForjaInput]::Move([IntPtr][long]$a[1], [int]$a[2], [int]$a[3]); [Console]::Out.WriteLine('ok') }
      'click' { [ForjaInput]::Click([IntPtr][long]$a[1], [int]$a[2], [int]$a[3]); [Console]::Out.WriteLine('ok') }
      'drag' { [ForjaInput]::Drag([IntPtr][long]$a[1], [int]$a[2], [int]$a[3], [int]$a[4], [int]$a[5]); [Console]::Out.WriteLine('ok') }
      default { [Console]::Out.WriteLine('erro comando') }
    }
  } catch { [Console]::Out.WriteLine('erro ' + $_.Exception.Message) }
}
`

/** Mouse e janelas pelo PowerShell (só Windows). */
export class InputHelper {
  private buf = ''
  private queue: ((l: string) => void)[] = []
  private constructor(private ps: ChildProcessWithoutNullStreams) {
    ps.stdout.setEncoding('utf8')
    ps.stdout.on('data', (d: string) => {
      this.buf += d
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim()
        this.buf = this.buf.slice(i + 1)
        if (line) this.queue.shift()?.(line)
      }
    })
  }

  static async start(): Promise<InputHelper> {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true })
    const h = new InputHelper(ps)
    const ready = new Promise<string>((r) => h.queue.push(r))
    ps.stdin.write(HELPER + '\n')
    const first = await Promise.race([ready, sleep(20000).then(() => 'timeout')])
    if (first !== 'pronto') {
      ps.kill()
      throw new Error('Não consegui controlar o mouse (PowerShell).')
    }
    return h
  }

  cmd(line: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`sem resposta: ${line}`)), 10000)
      this.queue.push((l) => {
        clearTimeout(t)
        if (l.startsWith('ok')) resolve(l.slice(2).trim())
        else reject(new Error(l))
      })
      this.ps.stdin.write(line + '\n')
    })
  }

  stop(): void {
    try {
      this.ps.stdin.end()
    } catch {
      // já fechado
    }
    setTimeout(() => this.ps.kill(), 500)
  }
}

export interface InGameShotsResult {
  /** Item que estava no Inspect do editor. */
  inspected: string | null
  /** Fotos salvas pelo jogo (nomes na pasta screenshots do addon). */
  files: string[]
  /** Fotos só para olhar o cenário (podem ser apagadas). */
  probes: string[]
}

/**
 * Tira as fotos do roteiro. `cs2Pid` = processo do CS2; `forjaHwnd` = janela da Forja (volta
 * para a frente no fim). Sem `cs2Pid` (testes), só manda os comandos de foto, sem mouse.
 */
export async function shootInGame(opts: {
  port?: number
  cs2Pid: number | null
  forjaHwnd: string | null
  expectedItem?: string
  plan?: ShotStep[]
  /** Cenário de todas as fotos desta skin. */
  map?: string
  /** Testes: as esperas do roteiro ficam 20× mais curtas. */
  fast?: boolean
  onStep?: (text: string) => void
  /** A foto (nome na pasta do jogo) saiu vazia? Se sim, espera o cenário carregar e tira de novo. */
  isBlank?: (file: string) => boolean
  /** Quanto muda de uma foto para a outra (0 a 1): serve para saber se o cenário já carregou e parou de mudar. */
  diff?: (a: string, b: string) => number
  /** O botão neste ponto da foto está aceso (vista escolhida)? */
  buttonOn?: (file: string, x: number, y: number) => boolean
  /** Arma comprida (rifle de precisão): outros ângulos. */
  long?: boolean
  /** Pistola: um ângulo a mais e mais fotos do personagem. */
  pistol?: boolean
  /** Pistola dos dois lados: fotografa também o terrorista. */
  bothSides?: boolean
  /** Giro da foto de lado (a AWP só cabe com zero). */
  side?: number
}): Promise<InGameShotsResult> {
  let vcon: Vcon
  try {
    vcon = await Vcon.connect(opts.port ?? VCON_PORT)
  } catch {
    throw new Error('O editor do CS2 não está aberto. Abra o editor (passo 5), clique na skin e em Inspect, e tente de novo.')
  }
  let input: InputHelper | null = null
  const files: string[] = []
  const probes: string[] = []
  try {
    const inspected = lastInspected(vcon.history)
    if (!inspected) throw new Error('A skin ainda não está no Inspect. No editor do CS2, clique na skin e em Inspect, espere a arma aparecer e tente de novo.')
    if (opts.expectedItem && inspected !== opts.expectedItem)
      throw new Error(`O Inspect do editor está com "${inspected}", não com "${opts.expectedItem}". Clique na skin certa e em Inspect, e tente de novo.`)

    let hwnd = ''
    let w = 1024
    let h = 768
    if (opts.cs2Pid) {
      input = await InputHelper.start()
      hwnd = await input.cmd(`find ${opts.cs2Pid} Counter-Strike 2`)
      if (!hwnd || hwnd === '0') throw new Error('Não achei a janela do jogo do CS2.')
      await input.cmd(`focus ${hwnd}`)
      await sleep(700)
      // o giro da arma e os botões foram medidos em 1280×960: o CS2 às vezes abre a janela em outro tamanho
      await input.cmd(`size ${hwnd} 1280 960`)
      await sleep(1500)
      const [cw, ch] = (await input.cmd(`info ${hwnd}`)).split(' ').map(Number)
      if (cw > 0 && ch > 0) {
        w = cw
        h = ch
      }
    }
    const rest = restPoint(w, h)
    if (input) log('info', `Fotos no CS2: janela do jogo em ${w}×${h}`)
    let n = 0
    const shot = async (label: string) => {
      n++
      const name = `forja_${String(n).padStart(2, '0')}_${label}`
      const got = vcon.waitLine((l) => (writtenShot(l) ?? '').startsWith(name), 8000)
      vcon.send(`png_screenshot ${name}`)
      const line = await got.catch(() => null)
      const f = line ? writtenShot(line) : null
      if (f) files.push(f)
    }
    // foto só para olhar o cenário: não entra na seleção
    const probe = async (): Promise<string | null> => {
      const before = files.length
      await shot('cenario')
      const f = files.length > before ? files.pop()! : null
      if (f) probes.push(f)
      return f
    }
    // cenário do painel: guarda o que a pessoa usa e devolve no fim
    let setting: { name: string; value: string } | null = null
    const found = vcon.waitLine((l) => !!(setting = mapSetting([l])), 3000)
    vcon.send('find ui_inspect_bkgnd_map')
    await found.catch(() => null)
    const mapVar = setting as { name: string; value: string } | null
    if (input) {
      // aviso do jogo por cima da arma (ex.: "pouco espaço em disco"): fecha; sem aviso, o clique não faz nada
      const k = h / 960
      await input.cmd(`click ${hwnd} ${Math.round(w / 2 + 250 * k)} ${Math.round(568 * k)}`)
      await sleep(400)
    }
    const plan = (opts.plan ?? shotPlan(opts.map ?? INSPECT_MAPS[0], opts.long, opts.pistol, { side: opts.side, bothSides: opts.bothSides })).map((st) =>
      opts.fast && 'wait' in st ? { ...st, wait: Math.round(st.wait / 20) } : opts.fast && st.kind === 'burst' ? { ...st, every: Math.round(st.every / 20) } : st
    )
    for (const step of plan) {
      if (step.kind === 'view') {
        opts.onStep?.(`vista: ${step.view}`)
        if (input) {
          const b = inspectButton(step.view, w, h)
          // o painel às vezes ignora o clique (a foto do personagem saía com a arma na mão): confere e clica de novo
          for (let i = 0; i < 4; i++) {
            await input.cmd(`click ${hwnd} ${b.x} ${b.y}`)
            await input.cmd(`move ${hwnd} ${rest.x} ${rest.y}`)
            if (!opts.buttonOn) break
            await sleep(500)
            const f = await probe()
            if (!f || opts.buttonOn(f, b.x, b.y)) break
          }
        }
        await sleep(step.wait)
      } else if (step.kind === 'agent') {
        if (input) {
          const menu = agentMenu(w, h)
          await input.cmd(`click ${hwnd} ${menu.open.x} ${menu.open.y}`)
          await sleep(900)
          await input.cmd(`click ${hwnd} ${menu.last.x} ${menu.last.y}`)
          await input.cmd(`move ${hwnd} ${rest.x} ${rest.y}`)
        }
        await sleep(step.wait)
      } else if (step.kind === 'map') {
        const old = mapVar && mapVar.value !== step.map && opts.diff ? await probe() : null
        if (mapVar) vcon.send(`${mapVar.name} ${step.map}`)
        await sleep(step.wait)
        // mapa pesado: com o jogo engasgado o giro sai torto. Espera o cenário novo aparecer e ficar parado
        let last: string | null = null
        for (let i = 0; i < 10 && opts.diff; i++) {
          const now = await probe()
          if (now && !opts.isBlank?.(now) && (!old || opts.diff(old, now) > 0.3) && last && opts.diff(last, now) < 0.1) break
          last = now
          await sleep(opts.fast ? 20 : 1500)
        }
      } else if (step.kind === 'pose') {
        if (input) {
          const k = h / 960
          const drags = poseDrags(step.turn, step.tilt)
          const go = async (list: typeof drags): Promise<string | null> => {
            for (const d of list)
              await input!.cmd(`drag ${hwnd} ${Math.round(w / 2 + (d.x - 640) * k)} ${Math.round(d.y * k)} ${Math.round(d.dx * k)} ${Math.round(d.dy * k)}`)
            await input!.cmd(`move ${hwnd} ${rest.x} ${rest.y}`)
            await sleep(300)
            return opts.diff ? probe() : null
          }
          // confere cada pedaço do giro: se a arma não se mexeu, o jogo perdeu aquele arraste e ele é repetido
          // (com um pedaço a menos a foto saía num ângulo repetido)
          let before = await go(drags.slice(0, RESET_DRAGS))
          // janela menor (tela pequena): o arraste encolhe junto e não chega ao fim de curso; repete para zerar de verdade
          if (k < 0.98) before = await go(drags.slice(0, RESET_DRAGS))
          for (const d of drags.slice(RESET_DRAGS))
            for (let i = 0; i < 3; i++) {
              const after = await go([d])
              const moved = !before || !after || opts.diff!(before, after) > SAME_POSE
              before = after
              if (moved) break
            }
        }
        await sleep(step.wait)
      } else if (step.kind === 'shot') {
        const before = files.length
        await shot(step.label)
        for (let i = 0; i < 6 && files.length > before && opts.isBlank?.(files[files.length - 1]); i++) {
          files.length = before
          await sleep(opts.fast ? 20 : 2000)
          await shot(step.label)
        }
      } else {
        for (let i = 0; i < step.count; i++) {
          const t0 = Date.now()
          await shot(step.label)
          await sleep(Math.max(0, step.every - (Date.now() - t0)))
        }
      }
    }
    if (mapVar) {
      vcon.send(`${mapVar.name} ${mapVar.value}`)
      await sleep(opts.fast ? 20 : 300)
    }
    if (input && opts.forjaHwnd) await input.cmd(`focus ${opts.forjaHwnd}`).catch(() => undefined)
    return { inspected, files, probes }
  } finally {
    vcon.close()
    input?.stop()
  }
}
