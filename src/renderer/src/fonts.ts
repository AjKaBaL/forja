// Fontes de uso livre (SIL Open Font License 1.1) embutidas no app, para o texto nas skins.
// Vêm dos pacotes @fontsource (licença na pasta de cada um em node_modules/@fontsource).
import '@fontsource/bebas-neue/latin-400.css'
import '@fontsource/anton/latin-400.css'
import '@fontsource/oswald/latin-400.css'
import '@fontsource/russo-one/latin-400.css'
import '@fontsource/orbitron/latin-400.css'
import '@fontsource/black-ops-one/latin-400.css'
import '@fontsource/bungee/latin-400.css'
import '@fontsource/permanent-marker/latin-400.css'
import '@fontsource/press-start-2p/latin-400.css'
import '@fontsource/audiowide/latin-400.css'
import '@fontsource/teko/latin-400.css'
import '@fontsource/rajdhani/latin-400.css'
import '@fontsource/cinzel/latin-400.css'
import '@fontsource/unifrakturmaguntia/latin-400.css'
import '@fontsource/monoton/latin-400.css'
import '@fontsource/righteous/latin-400.css'
import '@fontsource/metal-mania/latin-400.css'
import '@fontsource/creepster/latin-400.css'

export const SYSTEM_FONTS = ['Segoe UI', 'Arial', 'Bahnschrift', 'Consolas', 'Georgia', 'Impact', 'Trebuchet MS', 'Verdana']
export const FREE_FONTS: { name: string; desc: string }[] = [
  { name: 'Bebas Neue', desc: 'condensada forte' },
  { name: 'Anton', desc: 'pôster' },
  { name: 'Oswald', desc: 'condensada' },
  { name: 'Russo One', desc: 'militar arredondada' },
  { name: 'Orbitron', desc: 'futurista' },
  { name: 'Black Ops One', desc: 'estêncil militar' },
  { name: 'Bungee', desc: 'letreiro' },
  { name: 'Permanent Marker', desc: 'pincel/marcador' },
  { name: 'Press Start 2P', desc: 'pixel 8-bit' },
  { name: 'Audiowide', desc: 'tecnológica' },
  { name: 'Teko', desc: 'condensada técnica' },
  { name: 'Rajdhani', desc: 'técnica' },
  { name: 'Cinzel', desc: 'clássica romana' },
  { name: 'UnifrakturMaguntia', desc: 'gótica' },
  { name: 'Monoton', desc: 'neon em linhas' },
  { name: 'Righteous', desc: 'retrô arredondada' },
  { name: 'Metal Mania', desc: 'heavy metal' },
  { name: 'Creepster', desc: 'terror' },
]

/** Carrega as fontes antes de desenhar texto no canvas (o canvas não espera a fonte sozinho). */
export function preloadFonts(): Promise<unknown> {
  return Promise.all(FREE_FONTS.map((f) => document.fonts.load(`40px "${f.name}"`).catch(() => undefined)))
}
