// Aparência: escuro é o padrão; a escolha fica salva neste computador.
export type Theme = 'dark' | 'light'

export function readTheme(): Theme {
  try {
    return localStorage.getItem('forja.theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem('forja.theme', theme)
  } catch {
    /* sem armazenamento: só não lembra a escolha */
  }
}
