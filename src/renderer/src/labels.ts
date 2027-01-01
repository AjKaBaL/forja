import type { CheckStatus, FinishStyleInfo } from '@shared/types'

const VARIANT: Record<FinishStyleInfo['variant'], string> = {
  base: '',
  extended: ' (Extended)',
  case_hardening: ' (Case Hardening)',
  halftone: ' (Halftone)'
}

export const styleLabel = (s: FinishStyleInfo): string => `${s.name}${VARIANT[s.variant]}`

export const STATUS_LABEL: Record<CheckStatus, string> = {
  ok: 'Instalado / OK',
  missing: 'Não instalado',
  update: 'Atualização necessária',
  pending: 'Configuração pendente',
  incompatible: 'Incompatível',
  warning: 'Atenção'
}
