// Serviços de IA prontos para configurar com um clique. Endereços conferidos na documentação
// oficial de cada serviço em 10/11/2026. "free" = sem custo (pode ter limite).

export interface AiPreset {
  id: string
  kind: 'text' | 'image'
  label: string
  /** Provedor interno usado pela Forja. */
  provider: 'openai-compat' | 'a1111' | 'pollinations' | 'huggingface'
  baseUrl: string
  /** Modelo sugerido (a lista real vem do serviço). */
  model: string
  free: boolean
  local: boolean
  needsKey: boolean
  /** Página oficial para pegar a chave (abre no navegador). */
  keyUrl?: string
  /** Endereço da lista de modelos, quando não é {base}/models. */
  modelsUrl?: string
  /** Limites e observações em linguagem simples. */
  note: string
}

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'ollama',
    kind: 'text',
    label: 'Ollama (no seu PC)',
    provider: 'openai-compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
    free: true,
    local: true,
    needsKey: false,
    modelsUrl: 'http://127.0.0.1:11434/api/tags',
    note: 'Grátis e sem limite; roda no seu computador. Precisa do Ollama aberto e de um modelo baixado (ex.: "ollama pull llama3.2").'
  },
  {
    id: 'lmstudio',
    kind: 'text',
    label: 'LM Studio (no seu PC)',
    provider: 'openai-compat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: '',
    free: true,
    local: true,
    needsKey: false,
    note: 'Grátis; roda no seu computador com o servidor local do LM Studio ligado.'
  },
  {
    id: 'pollinations-text',
    kind: 'text',
    label: 'Pollinations (grátis, sem chave)',
    provider: 'openai-compat',
    baseUrl: 'https://text.pollinations.ai/v1',
    model: 'openai',
    free: true,
    local: false,
    needsKey: false,
    modelsUrl: 'https://text.pollinations.ai/models',
    note: 'Funciona na hora, sem conta. Sem chave: um pedido a cada ~30 s (a Forja espera sozinha). Serviço público, sem garantia de funcionamento.'
  },
  {
    id: 'groq',
    kind: 'text',
    label: 'Groq (grátis com chave)',
    provider: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    free: true,
    local: false,
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    note: 'Muito rápido. Crie uma chave grátis na Groq; o plano gratuito tem limite por minuto.'
  },
  {
    id: 'gemini',
    kind: 'text',
    label: 'Google Gemini (grátis com chave)',
    provider: 'openai-compat',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: '',
    free: true,
    local: false,
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'Chave grátis no Google AI Studio. Escolha o modelo na lista depois de guardar a chave.'
  },
  {
    id: 'openrouter',
    kind: 'text',
    label: 'OpenRouter (modelos grátis com chave)',
    provider: 'openai-compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    free: true,
    local: false,
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    note: 'Use só modelos terminados em ":free" (a lista mostra só eles). Limite de 50 pedidos por dia na conta gratuita.'
  },
  {
    id: 'hf-flux',
    kind: 'image',
    label: 'Hugging Face FLUX (pago: créditos da conta)',
    provider: 'huggingface',
    baseUrl: 'https://router.huggingface.co/fal-ai',
    model: 'fal-ai/flux/schnell',
    free: false,
    local: false,
    needsKey: true,
    keyUrl: 'https://huggingface.co/settings/tokens',
    note: 'Ilustrações de qualidade muito melhor (modelo FLUX). PAGO: cada imagem gasta ~US$ 0,003 de créditos pré-pagos da conta do Hugging Face (a conta grátis não tem créditos para imagens). A Forja mostra a estimativa e pede confirmação antes de usar. Não faz retoque por máscara.'
  },
  {
    id: 'pollinations-image',
    kind: 'image',
    label: 'Pollinations (grátis, sem chave)',
    provider: 'pollinations',
    baseUrl: 'https://image.pollinations.ai',
    model: '',
    free: true,
    local: false,
    needsKey: false,
    note: 'Funciona na hora. Sem chave: até 768×768, uma imagem a cada ~45 s e uma pequena marca no canto — a Forja corta a borda e monta a textura sem a marca. Não faz retoque por máscara.'
  },
  {
    id: 'a1111',
    kind: 'image',
    label: 'Automatic1111 / Forge (no seu PC)',
    provider: 'a1111',
    baseUrl: 'http://127.0.0.1:7860',
    model: '',
    free: true,
    local: true,
    needsKey: false,
    note: 'Grátis e sem limite; faz padrão sem emenda e retoque por máscara. Precisa estar instalado e aberto com a opção --api.'
  }
]

export const presetById = (id: string | undefined): AiPreset | undefined => AI_PRESETS.find((p) => p.id === id)

/** Extrai a lista de modelos das respostas mais comuns ({data:[{id}]}, {models:[{name}]}, [..]). */
export function parseModelList(json: unknown, onlyFree = false): string[] {
  const out: string[] = []
  const push = (v: unknown) => {
    if (typeof v === 'string') out.push(v)
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      const id = o.id ?? o.name ?? o.model
      if (typeof id === 'string') out.push(id)
    }
  }
  if (Array.isArray(json)) json.forEach(push)
  else if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>
    for (const k of ['data', 'models']) if (Array.isArray(o[k])) (o[k] as unknown[]).forEach(push)
  }
  const ids = [...new Set(out.map((s) => s.replace(/^models\//, '')))]
  return (onlyFree ? ids.filter((i) => i.endsWith(':free')) : ids).slice(0, 300)
}
