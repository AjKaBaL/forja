import type { ForjaApi } from '@shared/types'

declare global {
  interface Window {
    forja: ForjaApi
  }
}

export {}
