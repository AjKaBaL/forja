// Protocolo do console remoto do CS2 (vconsole, porta 29000 quando o jogo abre com -tools).
// Cada pacote tem um cabeçalho de 12 bytes: tipo (4 letras), versão (uint16), tamanho total
// (uint32, big-endian, cabeçalho incluído) e um identificador (uint16). Comando = pacote CMND
// com o texto terminado em \0. A saída do console chega em pacotes PRNT.

export const VCON_PORT = 29000
const VERSION = 0x00d4

export interface VconPacket {
  type: string
  body: Uint8Array
}

/** Pacote CMND com o comando de console. */
export function encodeCommand(cmd: string): Uint8Array {
  const text = new TextEncoder().encode(cmd + '\0')
  const out = new Uint8Array(12 + text.length)
  const v = new DataView(out.buffer)
  for (let i = 0; i < 4; i++) out[i] = 'CMND'.charCodeAt(i)
  v.setUint16(4, VERSION)
  v.setUint32(6, out.length)
  v.setUint16(10, 0)
  out.set(text, 12)
  return out
}

/** Separa os pacotes completos; o que sobrar (pacote pela metade) volta em `rest`. */
export function parsePackets(buf: Uint8Array): { packets: VconPacket[]; rest: Uint8Array } {
  const packets: VconPacket[] = []
  let o = 0
  while (buf.length - o >= 12) {
    const v = new DataView(buf.buffer, buf.byteOffset + o)
    const len = v.getUint32(6)
    if (len < 12) {
      // fluxo corrompido: descarta tudo para não travar
      return { packets, rest: new Uint8Array(0) }
    }
    if (buf.length - o < len) break
    const type = String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3])
    packets.push({ type, body: buf.subarray(o + 12, o + len) })
    o += len
  }
  return { packets, rest: buf.subarray(o) }
}

/** Texto legível de um pacote PRNT (o começo do corpo tem campos binários: viram espaço). */
export function printText(body: Uint8Array): string {
  let s = ''
  for (const c of body) s += c === 10 || (c >= 32 && c < 127) ? String.fromCharCode(c) : ' '
  return s.replace(/ {2,}/g, ' ').trim()
}

/** Último item aberto no Inspect do editor, lido da saída do console ("Inspect: <nome>"). */
export function lastInspected(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /Inspect: ([a-z0-9_]+)/.exec(lines[i])
    if (m) return m[1]
  }
  return null
}

/** Arquivo da foto que o jogo avisou ter salvo ("Screenshot written to: screenshots\x.png"). */
export function writtenShot(line: string): string | null {
  const m = /Screenshot written to: (?:.*[\\/])?([^\\/\s]+\.(?:png|jpe?g))/i.exec(line)
  return m ? m[1] : null
}

// ---------- roteiro das fotos no painel de inspeção ----------

export type InspectView = 'arma' | 'maos' | 'personagem'

/**
 * Ponto (em pixels da área da janela do jogo) do botão de cada vista no painel de inspeção.
 * O painel é desenhado para 1280×960 e cresce pela altura, centralizado; os três primeiros
 * ícones da barra de baixo ficam sempre no mesmo lugar.
 */
export function inspectButton(view: InspectView, clientW: number, clientH: number): { x: number; y: number } {
  const s = clientH / 960
  const dx = { arma: 236, maos: 289, personagem: 341 }[view] - 640
  return { x: Math.round(clientW / 2 + dx * s), y: Math.round(926 * s) }
}

/**
 * Lista de agentes ao lado dos três botões (só aparece na vista do personagem): o botão que abre e o último
 * nome dela, que é o agente padrão dos terroristas quando a arma é dos dois lados.
 */
export function agentMenu(clientW: number, clientH: number): { open: { x: number; y: number }; last: { x: number; y: number } } {
  const s = clientH / 960
  const at = (x: number, y: number) => ({ x: Math.round(clientW / 2 + (x - 640) * s), y: Math.round(y * s) })
  return { open: at(560, 926), last: at(450, 888) }
}

/** Ponto neutro (alto da tela, longe dos botões) para o mouse não deixar dica na foto. */
export function restPoint(clientW: number, clientH: number): { x: number; y: number } {
  return { x: Math.round(clientW * 0.9), y: Math.round(clientH * 0.04) }
}

export type ShotStep =
  | { kind: 'view'; view: InspectView; wait: number }
  | { kind: 'map'; map: string; wait: number }
  | { kind: 'pose'; turn: number; tilt: number; wait: number }
  /** Troca o personagem pelo agente padrão dos terroristas (só nas armas dos dois lados). */
  | { kind: 'agent'; wait: number }
  | { kind: 'shot'; label: string }
  | { kind: 'burst'; label: string; count: number; every: number }

/** Cenários do painel de inspeção em que a arma fica bem iluminada (os noturnos escondem skins escuras, na Ancient a chuva molha a arma e as gotas parecem manchas, e na Cache o lado da arma fica na sombra). */
export const INSPECT_MAPS = ['de_mirage', 'de_inferno', 'de_anubis', 'de_dust2', 'de_nuke', 'de_overpass', 'de_vertigo', 'cs_italy']

/**
 * O cenário da próxima skin: todas as fotos de uma skin saem no mesmo mapa, e cada skin nova pega um dos
 * mapas menos usados até agora, sem repetir os das últimas 3. `photos` = nomes das fotos já guardadas de
 * todas as skins, da mais antiga para a mais nova.
 */
export function chooseMap(photos: string[], random: () => number = Math.random): string {
  const mapOf = (f: string): string | undefined => INSPECT_MAPS.find((m) => f.includes(`_${m}.`))
  const recent = [...new Set(photos.map(mapOf).filter(Boolean).reverse())].slice(0, 3)
  const maps = INSPECT_MAPS.filter((m) => !recent.includes(m))
  const uses = maps.map((m) => photos.filter((f) => mapOf(f) === m).length)
  const free = maps.filter((_, i) => uses[i] === Math.min(...uses))
  return free[Math.min(free.length - 1, Math.floor(random() * free.length))]
}

/** Nome e valor atual da opção do jogo que guarda o cenário (o nome tem um código que pode mudar). */
export function mapSetting(lines: string[]): { name: string; value: string } | null {
  for (const l of lines) {
    const m = /(ui_inspect_bkgnd_map_\w+)\s+(\w+)/.exec(l)
    if (m) return { name: m[1], value: m[2] }
  }
  return null
}

/**
 * Giro da arma no painel, em pixels de 1280×960. O giro tem fim de curso: arrastar bastante para a
 * direita e para baixo sempre para no mesmo ponto (arma de lado, vista de cima). Dali, cada posição
 * é exata: 1300 px para a esquerda = uma volta; 330 px para cima = câmera na altura da arma (de lado, reta).
 * Com menos que isso a arma aparece tombada, vista de cima (os pés do bipé da Scout saíam separados).
 */
export function poseDrags(turn: number, tilt: number): { x: number; y: number; dx: number; dy: number }[] {
  const drag = (dx: number, dy: number) => ({ x: Math.round(640 - dx / 2), y: Math.round(420 - dy / 2), dx, dy })
  const reset = drag(700, 540)
  // em pedaços curtos, no meio da tela: um arraste longo começa perto da borda e pode cair fora do painel
  const parts = Math.max(1, Math.ceil(Math.abs(turn) / 300))
  const at = (total: number, i: number) => Math.round((total * i) / parts)
  return [reset, reset, ...Array.from({ length: parts }, (_, i) => drag(at(turn, i + 1) - at(turn, i), at(tilt, i + 1) - at(tilt, i)))]
}

/** Quantos dos arrastes de `poseDrags` só levam a arma ao fim de curso. */
export const RESET_DRAGS = 2

/** Rifles de precisão: compridos demais para o enquadramento comum (a coronha saía cortada). */
export function isLongWeapon(name: string): boolean {
  return /^(awp|ssg|scar|g3sg)/i.test(name.trim())
}

/** Pistolas: ganham mais um ângulo, e o personagem demora mais para mostrar a arma (braços cruzados, atrás da perna). */
export function isPistol(name: string): boolean {
  return /^(glock|usp|p2000|p250|five-?seven|tec-?9|cz75|desert eagle|r8|dual berettas)/i.test(name.trim())
}

/** Subida que deixa a arma reta, com a câmera olhando direto para o lado dela. */
export const LEVEL_TILT = -330
/** Pistolas que os dois lados usam: o terrorista levanta a arma de lado; o policial só mostra ela de quina. */
export function isBothSidesPistol(name: string): boolean {
  return /^(desert eagle|p250|cz75|dual berettas|r8)/i.test(name.trim())
}

/** Armas compridas: um tico de giro, senão a ponta do cano encosta na borda da foto. */
const LONG_SIDE = -20

/** Giro da foto de lado. A AWP só cabe inteira sem giro nenhum (com ele a coronha sai cortada). */
export function sideTurn(name: string): number {
  return isLongWeapon(name) && !/^awp/i.test(name.trim()) ? LONG_SIDE : 0
}

/**
 * Roteiro das fotos: poucas e planejadas, todas no mesmo cenário. A arma de lado (uma só), dois ângulos de
 * perspectiva, em mãos e com o personagem (duas sequências, e de cada uma só a melhor fica).
 * O cenário é trocado na vista da arma: trocar com a arma nas mãos trava o painel.
 */
export function shotPlan(map: string, long = false, pistol = false, opts: { side?: number; bothSides?: boolean } = {}): ShotStep[] {
  const pose = (label: string, turn: number, tilt: number): ShotStep[] => [{ kind: 'pose', turn, tilt, wait: 400 }, { kind: 'shot', label: `${label}_${map}` }]
  return [
    { kind: 'view', view: 'arma', wait: 1500 },
    { kind: 'map', map, wait: 3000 },
    // de lado: arma reta, de frente para a câmera — é a foto que mostra o desenho (uma só: a do outro
    // lado repetia a mesma coisa)
    ...pose('lateral', opts.side ?? (long ? LONG_SIDE : 0), LEVEL_TILT),
    ...pose('frente', -1150, -190),
    ...pose('tras', long ? -230 : -150, -190),
    ...(pistol ? pose('outro_lado_frente', -800, -190) : []),
    { kind: 'pose', turn: 0, tilt: -240, wait: 200 },
    { kind: 'view', view: 'maos', wait: 400 },
    { kind: 'burst', label: `em_maos_${map}`, count: 36, every: 550 },
    // o personagem muda de pose sozinho e quase sempre esconde a arma: muitas fotos, fica a que mostra melhor
    { kind: 'view', view: 'personagem', wait: 1500 },
    { kind: 'burst', label: `personagem_${map}`, count: pistol && !opts.bothSides ? 48 : 32, every: 750 },
    ...(opts.bothSides ? ([{ kind: 'agent', wait: 300 }, { kind: 'burst', label: `personagem_${map}`, count: 48, every: 750 }] as ShotStep[]) : []),
    { kind: 'view', view: 'arma', wait: 600 }
  ]
}
