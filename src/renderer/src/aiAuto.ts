// Configura a IA grátis com um clique: usa o que estiver aberto neste computador (Ollama, LM Studio,
// Automatic1111) ou, se não houver, os serviços grátis da Pollinations (sem conta e sem chave).

import { presetById, type AiPreset } from '@shared/aiPresets'
import type { AiStatus, AppSettings } from '@shared/types'

async function applyPreset(p: AiPreset, model?: string): Promise<AppSettings> {
  const cur = await window.forja.settings.get()
  const base = p.kind === 'text' ? cur.ai.text : cur.ai.image
  let s = await window.forja.settings.set({ ai: { ...cur.ai, [p.kind]: { ...base, provider: p.provider, baseUrl: p.baseUrl, model: model ?? p.model, preset: p.id } } as AppSettings['ai'] })
  const cfg = p.kind === 'text' ? s.ai.text : s.ai.image
  if (!cfg.model && p.provider !== 'pollinations') {
    try {
      const models = await window.forja.ai.models(p.kind)
      if (models[0]) s = await window.forja.settings.set({ ai: { ...s.ai, [p.kind]: { ...cfg, model: models[0] } } as AppSettings['ai'] })
    } catch {
      // o serviço ainda não respondeu: o modelo é escolhido depois em Configurações
    }
  }
  return s
}

export { applyPreset }

export async function autoSetupAi(): Promise<{ status: AiStatus; message: string }> {
  const found = await window.forja.ai.detectLocal()
  const local = found.find((f) => f.preset === 'ollama' && f.models.length) ?? found.find((f) => f.preset === 'lmstudio' && f.models.length)
  const a1111 = found.find((f) => f.preset === 'a1111')
  const textPreset = presetById(local?.preset ?? 'pollinations-text')!
  const imagePreset = presetById(a1111 ? 'a1111' : 'pollinations-image')!
  await applyPreset(textPreset, local?.models[0])
  await applyPreset(imagePreset)
  const status = await window.forja.ai.status()
  return {
    status,
    message: `IA configurada: texto com ${textPreset.label}, imagem com ${imagePreset.label}.${!local ? ' Dica: com o Ollama aberto e um modelo baixado, o texto roda no seu PC sem limite.' : ''}`
  }
}
