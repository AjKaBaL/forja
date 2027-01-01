// Idioma da Forja no processo principal. Ordem: o escolhido em Configurações, o escolhido no
// instalador (language.txt, ao lado do programa) e, por fim, o idioma do Windows.
import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isLang, langFromLcid, langFromLocale, setLang, type Lang } from '@shared/i18n'
import type { AppSettings } from '@shared/types'

function installerLang(): Lang | null {
  if (!app.isPackaged) return null
  try {
    const file = join(dirname(app.getPath('exe')), 'language.txt')
    return existsSync(file) ? langFromLcid(Number(readFileSync(file, 'utf8').trim())) : null
  } catch {
    return null
  }
}

export function applyLanguage(choice: AppSettings['language'] | undefined): void {
  const forced = process.env.FORJA_LANG // só nos testes
  setLang(isLang(forced) ? forced : isLang(choice) ? choice : (installerLang() ?? langFromLocale(app.getPreferredSystemLanguages()[0] ?? app.getLocale())))
}
