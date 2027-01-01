// Tipos compartilhados entre o processo principal (Electron) e a interface (React).
import type { Lang } from './i18n'
import type { LoadedDocument, SaveDocumentInput } from './document'

export type CheckStatus = 'ok' | 'missing' | 'update' | 'pending' | 'incompatible' | 'warning'

export interface EnvCheck {
  id: string
  label: string
  status: CheckStatus
  detail: string
  /** Orientação para o usuário quando algo precisa ser feito manualmente. */
  action?: string
}

export interface FinishStyleInfo {
  /** Nome do arquivo de template oficial, ex.: "cu_template.vmat". */
  templateFile: string
  /** Código curto do estilo, ex.: "cu". */
  code: string
  /** Número do estilo no shader (F_PAINT_STYLE). 0 = Solid Color (sem a flag). */
  paintStyle: number
  /** Nome do estilo como aparece no template oficial. */
  name: string
  /** Variante: base, extended, case_hardening, halftone. */
  variant: 'base' | 'extended' | 'case_hardening' | 'halftone'
  /** Flags do shader (F_*) encontradas no template. */
  features: Record<string, number>
  /** Parâmetros editáveis (g_*) com seus valores padrão. */
  parameters: Record<string, string>
  /** Texturas usadas pelo estilo (Texture*) e seus valores padrão. */
  textures: Record<string, string>
  /** Parâmetros do Workshop Item Editor, lidos do .vcompmat oficial correspondente. */
  spec?: FinishSpec
}

export type FinishParamType = 'float' | 'float2' | 'float3' | 'float4' | 'bool' | 'int' | 'color' | 'texture' | 'material'

/** Um parâmetro de acabamento, exatamente como o .vcompmat oficial descreve. */
export interface FinishParam {
  /** Grupo de variáveis no .vcompmat (econ_instance, exposed_params, grunge_wear...). */
  container: string
  name: string
  /** Nome mostrado no Workshop Item Editor (em inglês, como no editor). */
  label: string
  /** Ordem de exibição no editor. */
  order: number
  group: string
  type: FinishParamType
  /** Aparece no Workshop Item Editor. */
  exposed: boolean
  /** Valor único (true) ou faixa mínimo–máximo (false) no editor. */
  fixed: boolean
  /** A semente (pattern seed) sorteia um valor dentro da faixa. */
  rolled: boolean
  /** Números (float/int/cor 0–255), booleano ou caminho de textura. */
  default: number[] | boolean | string | null
  min?: number[]
  max?: number[]
  visibleWhen?: string
  hiddenWhen?: string
  textureType?: string
  /** Textura padrão já compilada no VPK do jogo (ex.: ".../copper_patina_ramp_tga_7a6d4127.vtex"). */
  runtimePath?: string
}

export interface FinishSpec {
  /** Nome do .vcompmat, ex.: "custom_paint_job.vcompmat". */
  file: string
  /** Template .vmat usado como base, ex.: "cu_template.vmat". */
  templateVmat?: string
  params: FinishParam[]
  /** Variáveis sorteadas pela semente ("container.nome"). */
  rolled: string[]
  /** Texturas que o jogo gera ao compor o acabamento (g_tColor, g_tMetalness...). */
  outputs: { param: string; resolution: number }[]
}

/** Texturas de composição de uma arma (lidas do CS2 instalado) e as compartilhadas de desgaste. */
export interface CompositeInputs {
  weaponId: string
  /** Escala de UV e comprimento da arma (g_flUvScale1, g_flWeaponLength1 do composite_inputs). */
  uvScale: number | null
  weaponLength: number | null
  /** Nome → PNG. Chaves: cavity, ao, nopaint, masks, surface, color, rough, metal, wear, grunge. */
  textures: Record<string, Uint8Array>
  /** Caminho de origem de cada textura no jogo (para mostrar ao usuário). */
  sources: Record<string, string>
  fromCache: boolean
}

export interface WorkshopEnvironment {
  steamPath: string | null
  cs2Path: string | null
  cs2BuildId: string | null
  workshopToolsInstalled: boolean
  paintKitTemplatesPath: string | null
  finishStyles: FinishStyleInfo[]
}

export interface EnvironmentReport {
  generatedAt: string
  checks: EnvCheck[]
  workshop: WorkshopEnvironment
  /** Recursos desta build do CS2 e o que mudou desde a build anterior registrada. */
  registry: FeatureRegistry | null
}

export interface FeatureRegistry {
  build: string
  /** Quando a Forja viu esta build pela primeira vez. */
  firstSeen: string
  styleCount: number
  paramCount: number
  previousBuild: string | null
  changes: string[]
}

export interface Weapon {
  id: string
  name: string
  category: string
}

export interface Project {
  id: number
  name: string
  weaponId: string
  finishStyle: string
  theme: string
  createdAt: string
  updatedAt: string
  collectionId: number | null
  /** Pasta (organização) e tags. */
  folder: string
  tags: string[]
  /** Lado da textura em pixels (resolução escolhida ao criar). */
  docSize: number
}

export interface NewProjectInput {
  name: string
  weaponId: string
  finishStyle: string
  theme: string
  collectionId?: number | null
  folder?: string
  tags?: string[]
  docSize?: number
  /** Começar a partir de um template salvo. */
  templateId?: string
}

export interface TemplateInfo {
  id: string
  name: string
  width: number
  height: number
  maps: string[]
  createdAt: string
}

export interface RuleEntry {
  id: string
  category: string
  description: string
  value?: unknown
  source: string
  sourceUrl?: string
  verifiedAt: string
  cs2Build?: string
  status: 'confirmada' | 'a verificar' | 'divergente' | 'obsoleta'
  notes?: string
}

export interface RulesFile {
  version: number
  updatedAt: string
  rules: RuleEntry[]
  weapons: Weapon[]
}

export interface ModelReaderStatus {
  installed: boolean
  version: string | null
  /** Versão que a Forja usa e sabe conferir. */
  expectedVersion: string
}

export interface LoadedModel {
  weaponId: string
  /** Caminho do modelo dentro dos arquivos do CS2. */
  modelPath: string
  cs2Build: string | null
  /** GLB exportado pelo leitor. */
  bytes: Uint8Array
  fromCache: boolean
}

/** API exposta pelo preload para a interface. Toda comunicação passa por aqui. */
export interface ForjaApi {
  env: {
    scan(): Promise<EnvironmentReport>
    openWorkshopTools(): Promise<{ ok: boolean; message: string }>
    /** Abre o CS2 direto no Workshop Item Editor (sem a janela de opções da Steam). */
    launchItemEditor(): Promise<{ ok: boolean; message: string }>
  }
  projects: {
    list(): Promise<Project[]>
    create(input: NewProjectInput): Promise<Project>
    rename(id: number, name: string): Promise<Project>
    remove(id: number): Promise<void>
    /** Pasta, tags e tema. */
    update(id: number, info: { folder?: string; tags?: string[]; theme?: string }): Promise<Project>
    /** Cópia completa: documento, conceito, referências, inspeção (a publicação não é copiada). */
    duplicate(id: number): Promise<Project>
    /** Salva o projeto inteiro num arquivo .forja. Devolve o caminho ou null se cancelado. */
    exportFile(id: number): Promise<string | null>
    /** Abre um arquivo .forja e cria o projeto. */
    importFile(): Promise<Project | null>
  }
  templates: {
    list(): Promise<TemplateInfo[]>
    /** Guarda o documento salvo do projeto como template reutilizável. */
    save(projectId: number, name: string): Promise<TemplateInfo>
    remove(id: string): Promise<void>
  }
  rules: {
    get(): Promise<RulesFile>
  }
  doc: {
    load(projectId: number): Promise<LoadedDocument>
    save(projectId: number, input: SaveDocumentInput): Promise<string>
  }
  files: {
    /** Abre a janela do Windows para escolher uma imagem. null se o usuário cancelar. */
    importImage(): Promise<{ name: string; bytes: Uint8Array } | null>
    /** Abre a janela "Salvar como". Devolve o caminho salvo ou null se cancelado. */
    exportFile(defaultName: string, bytes: Uint8Array): Promise<string | null>
  }
  models: {
    status(): Promise<ModelReaderStatus>
    /** Baixa o leitor de modelos do GitHub oficial, confere o hash e instala na pasta de dados. */
    install(): Promise<ModelReaderStatus>
    load(weaponId: string): Promise<LoadedModel>
    /** Apaga o cache de modelos e texturas extraídos (é refeito sozinho quando preciso). */
    clearCache(): Promise<void>
    /** Texturas de composição da arma (cavidade, máscaras...) e as texturas de desgaste do jogo. */
    compositeInputs(weaponId: string): Promise<CompositeInputs>
    /** Textura padrão de um estilo (rampa de cor, desgaste próprio...), descompilada do jogo em PNG. */
    styleAsset(runtimePath: string): Promise<Uint8Array>
  }
  /** Idioma em uso agora (resposta imediata, antes de desenhar a tela). */
  lang(): Lang
  settings: {
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
    /** Guarda (ou apaga, com null) uma chave no cofre do Windows. A chave nunca volta para a interface. */
    setSecret(name: SecretName, value: string | null): Promise<Record<SecretName, boolean>>
    secrets(): Promise<Record<SecretName, boolean>>
    /** Escolhe outra pasta para os projetos e copia os existentes para lá (a pasta antiga não é apagada). */
    chooseProjectsDir(): Promise<AppSettings | null>
  }
  ai: {
    status(): Promise<AiStatus>
    /** Confere se o provedor responde (sem gerar imagem paga). */
    test(kind: 'text' | 'image'): Promise<{ ok: boolean; message: string }>
    /** Modelos disponíveis no serviço configurado. */
    models(kind: 'text' | 'image'): Promise<string[]>
    /** Procura serviços de IA instalados neste computador (Ollama, LM Studio, Automatic1111). */
    detectLocal(): Promise<{ preset: string; models: string[] }[]>
    estimate(kind: 'text' | 'image', count: number): Promise<CostEstimate>
    chat(messages: AiChatMessage[], json: boolean): Promise<string>
    /** Mesmo pedido para todas as IAs de texto disponíveis (configurada + grátis + locais). */
    chatTeam(messages: AiChatMessage[], json: boolean): Promise<TeamAnswer[]>
    /** Quem participa do time de IAs agora. */
    team(): Promise<{ label: string; local: boolean }[]>
    /** Gera uma imagem PNG (quadrada, no tamanho pedido). */
    /** `aspect` = altura/largura: menor que 1 é larga (arma de lado), maior que 1 é em pé (carregador). */
    /** `avoid`: palavras a mais para o gerador EVITAR (lista negativa), ex.: criaturas no guarda-mão. */
    image(prompt: string, size: number, aspect?: number, avoid?: string, sketch?: ImageSketch): Promise<Uint8Array>
    /** A IA de texto revisa uma arte (com visão quando o serviço aceita imagem). */
    review(png: Uint8Array, brief: string): Promise<{ content: string; vision: boolean }>
    /** Retoque por IA: refaz só a área branca da máscara. */
    inpaint(image: Uint8Array, mask: Uint8Array, prompt: string, size: number, maskAlpha?: Uint8Array, opts?: InpaintOptions): Promise<Uint8Array>
  }
  projectData: {
    get<T = unknown>(projectId: number, key: string): Promise<T | null>
    set(projectId: number, key: string, value: unknown): Promise<void>
  }
  collections: {
    list(): Promise<Collection[]>
    create(name: string, theme: string, identity: CollectionIdentity): Promise<Collection>
    update(id: number, identity: CollectionIdentity): Promise<Collection>
    remove(id: number): Promise<void>
    assign(projectId: number, collectionId: number | null): Promise<void>
  }
  knowledge: {
    list(): Promise<KnowledgeEntry[]>
    add(projectId: number | null, kind: string, text: string): Promise<void>
  }
  steam: {
    /** Pesquisa itens da Workshop do CS2 (precisa da chave da Steam Web API do usuário). */
    search(text: string, tags: string[], page: number): Promise<{ items: WorkshopItem[]; total: number }>
    /** Detalhes públicos de itens pelo id ou link (não precisa de chave). */
    details(ids: string[]): Promise<WorkshopItem[]>
    /** Imagem de prévia de um item (só dos servidores da Steam). */
    preview(url: string): Promise<Uint8Array>
    openUrl(url: string): Promise<void>
    /** Itens em alta na Workshop do CS2 nos últimos 7 dias (precisa da chave). */
    trending(page: number): Promise<{ items: WorkshopItem[]; total: number }>
    /** Novidades oficiais do CS2 (Steam News, pública). */
    news(): Promise<{ title: string; url: string; date: number; contents: string; feed: string }[]>
  }
  /** Serviços de IA no próprio PC (Ollama, LM Studio, Automatic1111/Forge): abrir/fechar com a Forja. */
  services: {
    list(): Promise<LocalServiceStatus[]>
    start(id: LocalServiceId): Promise<LocalServiceStatus[]>
    stop(id: LocalServiceId): Promise<LocalServiceStatus[]>
    /** Liga/desliga "abrir com a Forja, manter aberto e fechar ao sair" (e o caminho, no Automatic1111). */
    configure(id: LocalServiceId, cfg: { autoStart: boolean; path?: string }): Promise<LocalServiceStatus[]>
    /** Escolhe o webui-user.bat do Automatic1111/Forge. */
    pickPath(): Promise<string | null>
  }
  /** Memória de design da criação automática (só dados, no banco do app). */
  memory: {
    get(): Promise<unknown>
    set(mem: unknown): Promise<void>
  }
  sources: {
    /** Confere se as páginas oficiais das regras mudaram (baixa o texto e compara). */
    check(auto?: boolean): Promise<SourceWatch[]>
    /** Lista o último resultado guardado. */
    list(): Promise<SourceWatch[]>
    /** Marca as mudanças como revisadas. */
    acknowledge(): Promise<SourceWatch[]>
  }
  versions: {
    /** Guarda uma cópia completa do documento salvo, com um nome. */
    snapshot(projectId: number, label: string): Promise<DocVersion>
    list(projectId: number): Promise<DocVersion[]>
    /** Volta para uma versão (o estado atual vira uma versão antes). */
    restore(projectId: number, versionId: string): Promise<void>
  }
  publish: {
    /** Grava os arquivos de envio numa pasta escolhida pelo usuário. Devolve a pasta. */
    exportPackage(folderName: string, files: { name: string; bytes: Uint8Array }[]): Promise<string | null>
    /**
     * Grava as texturas direto na pasta do addon do Workshop Tools (onde o Item Editor consegue
     * carregá-las). Devolve a pasta e o caminho que se digita no editor (relativo ao addon).
     */
    installToCs2(
      files: { name: string; bytes: Uint8Array }[],
      item: { name: string; text: string } | null
    ): Promise<{ dir: string; editorDir: string; itemFile: string | null; cs2Running: boolean }>
    /**
     * Move as fotos tiradas no editor do CS2 (botão Screenshot) para Imagens\Forja Workshop\<pasta>,
     * numeradas na ordem em que foram tiradas.
     */
    /** Tira as fotos no próprio CS2 (skin no Inspect do editor): vistas da arma, em mãos e personagem. */
    shootInGame(folderName: string, item?: string): Promise<{ dir: string; files: string[]; removed: number; archived: number; taken: number; inspected: string | null }>
    collectShots(folderName: string): Promise<{ dir: string; files: string[]; removed: number }>
    /** Abre o formulário de envio no Workshop Manager do CS2 e preenche (não envia). */
    workshopPrepare(fill: WorkshopFill): Promise<{ form: WorkshopForm; cover: WorkshopCover }>
    /** Aperta Submit no formulário já preenchido (só depois da confirmação na Forja). */
    workshopSubmit(title: string): Promise<WorkshopSubmitResult>
    /** Cancela o formulário de envio aberto no CS2. */
    workshopCancel(): Promise<void>
    /** Envia as fotos da pasta da skin para a página de imagens do item na Steam (janela da Forja; a pessoa entra na conta). */
    uploadPreviews(itemId: string, folderName: string, skip: string[]): Promise<{ uploaded: string[]; failed: { file: string; reason: string }[]; ordered: boolean }>
    /** Fotos da skin com miniatura (para escolher quais ficam). */
    listShots(folderName: string): Promise<{ name: string; thumb: string }[]>
    deleteShot(folderName: string, name: string): Promise<void>
    /** Abre no Explorador a pasta de fotos da skin. */
    openShots(folderName: string): Promise<void>
  }
  updates: {
    check(): Promise<UpdatesInfo>
    /** Baixa o instalador da versão escolhida, confere o SHA-256 e abre o instalador. */
    install(version: string): Promise<{ ok: boolean; message: string }>
  }
  rulesUpdate: {
    /** Importa um arquivo de regras mais novo (validado) sem precisar de nova versão do app. */
    importFile(): Promise<RulesFile | null>
  }
  app: {
    info(): Promise<{ version: string; dataDir: string; logFile: string }>
    /** Registra uma tarefa (ex.: salvar) que roda antes de a janela fechar. Devolve a função para cancelar. */
    onBeforeClose(task: () => Promise<void>): () => void
  }
}

// ======================= Etapas 5–9 =======================

/** Provedores de IA. Chaves ficam no cofre do Windows (nunca no código nem na interface). */
export type TextProviderKind = 'none' | 'openai-compat'
export type ImageProviderKind = 'none' | 'openai-images' | 'a1111' | 'pollinations' | 'huggingface'

export interface AiSettings {
  text: {
    provider: TextProviderKind
    /** Ex.: https://api.openai.com/v1 (pago) ou http://127.0.0.1:11434/v1 (Ollama, local e grátis). */
    baseUrl: string
    model: string
    /** Preço informado pelo usuário (US$ por 1000 tokens) — usado na estimativa antes de chamadas pagas. */
    pricePer1kTokensUsd: number | null
    /** Serviço pronto escolhido (ver shared/aiPresets.ts). */
    preset?: string
  }
  image: {
    provider: ImageProviderKind
    /** Ex.: https://api.openai.com/v1 ou http://127.0.0.1:7860 (Automatic1111/Forge, local). */
    baseUrl: string
    model: string
    /** Preço informado pelo usuário (US$ por imagem). */
    pricePerImageUsd: number | null
    preset?: string
  }
  /** IAs trabalhando juntas: o mesmo pedido vai para todas as IAs de texto grátis disponíveis e fica a melhor resposta. */
  team?: boolean
}

export type LocalServiceId = 'ollama' | 'lmstudio' | 'a1111'
export interface LocalServiceStatus {
  id: LocalServiceId
  label: string
  installed: boolean
  running: boolean
  autoStart: boolean
  managed: boolean
  path: string | null
  note: string
  restarts: number
}

export interface TeamAnswer {
  label: string
  content: string | null
  error: string | null
  ms: number
}

export interface AppSettings {
  /** Idioma da interface; 'auto' segue o instalador ou o Windows. */
  language?: 'auto' | Lang
  ai: AiSettings
  /** Repositório do GitHub com as versões publicadas do app ("dono/repositorio"). */
  updatesRepo: string
  /** Pasta dos projetos; null = pasta padrão de dados do app. */
  projectsDir: string | null
}

export type SecretName = 'ai.text' | 'ai.image' | 'steam.webapi'

export interface AiStatus {
  text: { ready: boolean; paid: boolean; label: string; reason?: string }
  image: { ready: boolean; paid: boolean; inpaint: boolean; label: string; reason?: string }
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CostEstimate {
  paid: boolean
  /** null quando o preço não foi informado nas Configurações. */
  usd: number | null
  note: string
}

export interface WorkshopItem {
  id: string
  title: string
  description: string
  previewUrl: string
  url: string
  creator: string
  tags: string[]
  /** Votos positivos/negativos e inscrições, quando a API informa. */
  votesUp: number | null
  votesDown: number | null
  subscriptions: number | null
  timeCreated: number | null
  /** Quantidade de comentários públicos (o texto dos comentários não é oferecido pela API oficial). */
  comments?: number | null
}

export interface SourceWatch {
  url: string
  title: string
  checkedAt: string
  changedAt: string | null
  /** A página mudou desde a última verificação aceita. */
  changed: boolean
  error?: string
}

export interface CollectionIdentity {
  palette: string[]
  symbols: string
  notes: string
}

export interface Collection {
  id: number
  name: string
  theme: string
  identity: CollectionIdentity
  createdAt: string
}

export interface KnowledgeEntry {
  id: number
  projectId: number | null
  projectName: string | null
  kind: string
  text: string
  at: string
}

export interface ReleaseInfo {
  version: string
  name: string
  date: string
  notes: string
  /** Instalador .exe da versão. */
  assetName: string | null
  assetUrl: string | null
  assetSize: number | null
  /** SHA-256 informado pelo GitHub para o arquivo. */
  sha256: string | null
}

export interface UpdatesInfo {
  current: string
  repo: string
  releases: ReleaseInfo[]
}

export interface DocVersion {
  id: string
  label: string
  at: string
}

/** Retoque no gerador do PC: tamanho fora do quadrado e quanto refazer (1 = desenhar do zero na área, para
 *  CONTINUAR a imagem — ex.: a arte da coronha descendo pelo punho). */
export interface InpaintOptions {
  width: number
  height: number
  denoise?: number
  /** 0 = borrão da imagem, 1 = original, 2 = ruído (desenho novo) */
  fill?: number
  avoid?: string
}

/** Esboço com as coisas no lugar certo: o gerador do PC termina a pintura a partir dele (img2img), com o
 *  guia de profundidade (ControlNet) quando houver. Outros serviços ignoram e desenham do zero. */
export interface ImageSketch {
  image: Uint8Array
  depth?: Uint8Array
  /** quanto redesenhar (0–1): 0.85 mantém as posições e troca todo o acabamento */
  denoise: number
}

// ---- envio pela janela oficial do CS2 (Workshop Manager) ----
export interface WorkshopForm {
  /** Arquivo .econitem aberto no editor (o que vai ser enviado). */
  doc: string | null
  title: string
  description: string
  visibility: 'Public' | 'Friends-Only' | 'Hidden' | null
  weapon: string
  callToArms: string
  callToArmsOptions: string[]
  files: string[]
  size: string
}

export interface WorkshopFill {
  item: string
  title: string
  description: string
  visibility: 'Public' | 'Friends-Only' | 'Hidden'
  weapon: string
  callToArms?: string
  /** Pasta das fotos da skin: a foto de lado vira a miniatura na Steam. */
  folderName?: string
}

/** De onde saiu a miniatura: a foto de lado, a tela do Inspect ou nada (fica o que estava na tela do jogo). */
export type WorkshopCover = 'foto' | 'inspect' | null

export interface WorkshopSubmitResult {
  ok: boolean
  /** Textos das janelas que o editor mostrou depois do Submit. */
  messages: string[]
  /** Número do item na Workshop, lido da lista do Workshop Manager. */
  id: string | null
}
