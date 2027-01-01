// Ícones de traço simples desenhados em SVG (sem dependências externas).

const PATHS = {
  gradient: 'M4 4h16v16H4zM8 4v16M12 4v16M16 4v16',
  shapes: 'M4 13h7v7H4zM17 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM14 20l3-6 3 6z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4',
  grid: 'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16',
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  pulse: 'M3 12h4l2-5 4 10 2-5h6',
  book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10',
  anvil: 'M4 7h13a3 3 0 0 0 3-3h1v5a4 4 0 0 1-4 4h-1v3h2v3H6v-3h2v-3H7a3 3 0 0 1-3-3z',
  plus: 'M12 5v14M5 12h14',
  brush: 'M14 4l6 6-8 8H6v-6zM4 20h4',
  lasso: 'M12 4c5 0 8 2.5 8 5.5S16 15 12 15s-8-2.5-8-5.5S7 4 12 4zM7 14c-1 2 0 4 2 4s2 2 1 3',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l4-5',
  spark: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l4 4',
  check: 'M4 12l5 5L20 6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  x: 'M6 6l12 12M18 6L6 18',
  eraser: 'M8 20h12M5 15l9-9 5 5-9 9H8z',
  selRect: 'M4 4h3M10 4h4M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4M4 7V4',
  selEllipse: 'M12 4a8 7 0 0 1 0 16M12 20a8 7 0 0 1 0-16',
  polygon: 'M5 18l2-12 9 3 3 8-7 3zM5 18h0',
  wand: 'M4 20l11-11M15 4v3M19 8h-3M18 5l-2 2M12 5l1 1',
  selBrush: 'M14 4l6 6-8 8H6v-6zM3 21h2M8 21h2M13 21h2',
  dropper: 'M15 4l5 5-2 2-1-1-8 8H6v-3l8-8-1-1z',
  pin: 'M12 21s-6-6-6-11a6 6 0 1 1 12 0c0 5-6 11-6 11zM12 8v4',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v6M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-2-4a1.5 1.5 0 0 1 2.5-1.5L8 13',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  save: 'M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1zM8 4v5h7V4M8 20v-6h8v6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  eyeOff: 'M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.5 7.5C3.8 9.3 2 12 2 12s4 7 10 7a9 9 0 0 0 4.2-1',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  copy: 'M8 8h11v11H8zM5 16V5h11',
  merge: 'M12 3v8M8 7l4 4 4-4M5 14h14v6H5z',
  import: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  back: 'M15 6l-6 6 6 6'
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  )
}
