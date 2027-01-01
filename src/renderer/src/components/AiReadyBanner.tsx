// Aviso com botão "Configurar IA grátis (1 clique)" para as telas que usam IA.

import { useEffect, useState } from 'react'
import type { AiStatus } from '@shared/types'
import { autoSetupAi } from '../aiAuto'
import { errorText, useStore } from '../store'

export function AiReadyBanner({ kind, onReady }: { kind: 'text' | 'image' | 'both'; onReady?(): void }) {
  const { notify } = useStore()
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.forja.ai.status().then(setStatus).catch(() => setStatus(null))
  }, [])
  if (!status) return null
  const ready = kind === 'both' ? status.text.ready && status.image.ready : status[kind].ready
  if (ready) return null
  return (
    <div className="banner warn ai-banner" data-testid="ai-banner">
      <span>A IA ainda não está configurada.</span>
      <button
        className="btn sm primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            const r = await autoSetupAi()
            setStatus(r.status)
            notify('success', r.message)
            onReady?.()
          } catch (e) {
            notify('error', errorText(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? 'Configurando…' : 'Configurar IA grátis (1 clique)'}
      </button>
    </div>
  )
}
