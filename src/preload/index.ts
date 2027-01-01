// Ponte segura entre a interface e o processo principal: só expõe funções específicas.

import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '@shared/ipc'
import type { ForjaApi } from '@shared/types'

// Indicador de progresso: as tarefas demoradas em andamento ficam num atributo da página
// (o DOM é compartilhado com a interface), que mostra uma barra com o nome da tarefa.
const active = new Map<number, string>()
let seq = 0
function busy<T>(label: string, channel: string, ...args: unknown[]): Promise<T> {
  const id = ++seq
  active.set(id, label)
  const show = () => {
    const labels = [...new Set(active.values())]
    if (labels.length) document.documentElement.setAttribute('data-forja-busy', labels.join(' · '))
    else document.documentElement.removeAttribute('data-forja-busy')
  }
  show()
  return (ipcRenderer.invoke(channel, ...args) as Promise<T>).finally(() => {
    active.delete(id)
    show()
  })
}

const api: ForjaApi = {
  env: {
    scan: () => busy('Verificando o computador', IPC.envScan),
    openWorkshopTools: () => ipcRenderer.invoke(IPC.envOpenWorkshopTools),
    launchItemEditor: () => ipcRenderer.invoke(IPC.envLaunchItemEditor)
  },
  projects: {
    list: () => ipcRenderer.invoke(IPC.projectsList),
    create: (input) => ipcRenderer.invoke(IPC.projectsCreate, input),
    rename: (id, name) => ipcRenderer.invoke(IPC.projectsRename, id, name),
    remove: (id) => ipcRenderer.invoke(IPC.projectsRemove, id),
    update: (id, info) => ipcRenderer.invoke(IPC.projectsUpdate, id, info),
    duplicate: (id) => ipcRenderer.invoke(IPC.projectsDuplicate, id),
    exportFile: (id) => busy('Exportando o projeto', IPC.projectsExport, id),
    importFile: () => busy('Importando o projeto', IPC.projectsImport)
  },
  templates: {
    list: () => ipcRenderer.invoke(IPC.templatesList),
    save: (projectId, name) => ipcRenderer.invoke(IPC.templatesSave, projectId, name),
    remove: (id) => ipcRenderer.invoke(IPC.templatesRemove, id)
  },
  rules: {
    get: () => ipcRenderer.invoke(IPC.rulesGet)
  },
  doc: {
    load: (projectId) => ipcRenderer.invoke(IPC.docLoad, projectId),
    save: (projectId, input) => ipcRenderer.invoke(IPC.docSave, projectId, input)
  },
  files: {
    importImage: () => ipcRenderer.invoke(IPC.filesImportImage),
    exportFile: (defaultName, bytes) => ipcRenderer.invoke(IPC.filesExport, defaultName, bytes)
  },
  models: {
    status: () => ipcRenderer.invoke(IPC.modelsStatus),
    install: () => busy('Instalando o leitor de modelos', IPC.modelsInstall),
    load: (weaponId) => busy('Extraindo o modelo 3D do CS2', IPC.modelsLoad, weaponId),
    clearCache: () => ipcRenderer.invoke(IPC.modelsClearCache),
    compositeInputs: (weaponId) => busy('Lendo as texturas de desgaste do CS2', IPC.modelsCompositeInputs, weaponId),
    styleAsset: (runtimePath) => busy('Lendo texturas do estilo', IPC.modelsStyleAsset, runtimePath)
  },
  lang: () => ipcRenderer.sendSync(IPC.langGet),
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
    setSecret: (name, value) => ipcRenderer.invoke(IPC.settingsSetSecret, name, value),
    secrets: () => ipcRenderer.invoke(IPC.settingsSecrets),
    chooseProjectsDir: () => busy('Copiando os projetos', IPC.settingsChooseProjectsDir)
  },
  ai: {
    status: () => ipcRenderer.invoke(IPC.aiStatus),
    test: (kind) => busy('Testando o serviço de IA', IPC.aiTest, kind),
    models: (kind) => busy('Buscando a lista de modelos', IPC.aiModels, kind),
    detectLocal: () => busy('Procurando IA instalada no computador', IPC.aiDetectLocal),
    estimate: (kind, count) => ipcRenderer.invoke(IPC.aiEstimate, kind, count),
    chat: (messages, json) => busy('A IA está escrevendo', IPC.aiChat, messages, json),
    chatTeam: (messages, json) => busy('As IAs estão trabalhando juntas', IPC.aiChatTeam, messages, json),
    team: () => ipcRenderer.invoke(IPC.aiTeam),
    image: (prompt, size, aspect, avoid, sketch) => busy('A IA está gerando a imagem', IPC.aiImage, prompt, size, aspect, avoid, sketch),
    review: (png, brief) => busy('A IA está revisando a arte', IPC.aiReview, png, brief),
    inpaint: (image, mask, prompt, size, maskAlpha, opts) => busy('A IA está retocando', IPC.aiInpaint, image, mask, prompt, size, maskAlpha, opts)
  },
  projectData: {
    get: (projectId, key) => ipcRenderer.invoke(IPC.projectDataGet, projectId, key),
    set: (projectId, key, value) => ipcRenderer.invoke(IPC.projectDataSet, projectId, key, value)
  },
  collections: {
    list: () => ipcRenderer.invoke(IPC.collectionsList),
    create: (name, theme, identity) => ipcRenderer.invoke(IPC.collectionsCreate, name, theme, identity),
    update: (id, identity) => ipcRenderer.invoke(IPC.collectionsUpdate, id, identity),
    remove: (id) => ipcRenderer.invoke(IPC.collectionsRemove, id),
    assign: (projectId, collectionId) => ipcRenderer.invoke(IPC.collectionsAssign, projectId, collectionId)
  },
  knowledge: {
    list: () => ipcRenderer.invoke(IPC.knowledgeList),
    add: (projectId, kind, text) => ipcRenderer.invoke(IPC.knowledgeAdd, projectId, kind, text)
  },
  steam: {
    search: (text, tags, page) => busy('Pesquisando na Workshop', IPC.steamSearch, text, tags, page),
    details: (ids) => busy('Consultando a Steam', IPC.steamDetails, ids),
    preview: (url) => ipcRenderer.invoke(IPC.steamPreview, url),
    openUrl: (url) => ipcRenderer.invoke(IPC.steamOpenUrl, url),
    trending: (page) => busy('Buscando tendências da Workshop', IPC.steamTrending, page),
    news: () => busy('Buscando novidades do CS2', IPC.steamNews)
  },
  services: {
    list: () => ipcRenderer.invoke(IPC.servicesList),
    start: (id) => busy('Abrindo o serviço', IPC.servicesStart, id),
    stop: (id) => ipcRenderer.invoke(IPC.servicesStop, id),
    configure: (id, cfg) => ipcRenderer.invoke(IPC.servicesConfig, id, cfg),
    pickPath: () => ipcRenderer.invoke(IPC.servicesPickPath)
  },
  memory: {
    get: () => ipcRenderer.invoke(IPC.memoryGet),
    set: (mem) => ipcRenderer.invoke(IPC.memorySet, mem)
  },
  sources: {
    check: (auto?: boolean) => busy('Conferindo as páginas oficiais da Valve', IPC.sourcesCheck, !!auto),
    list: () => ipcRenderer.invoke(IPC.sourcesList),
    acknowledge: () => ipcRenderer.invoke(IPC.sourcesAck)
  },
  versions: {
    snapshot: (projectId, label) => ipcRenderer.invoke(IPC.versionsSnapshot, projectId, label),
    list: (projectId) => ipcRenderer.invoke(IPC.versionsList, projectId),
    restore: (projectId, id) => ipcRenderer.invoke(IPC.versionsRestore, projectId, id)
  },
  publish: {
    exportPackage: (folderName, files) => busy('Gravando os arquivos de envio', IPC.publishExport, folderName, files),
    installToCs2: (files, item) => busy('Instalando a skin no editor do CS2', IPC.publishInstallCs2, files, item),
    collectShots: (folderName) => ipcRenderer.invoke(IPC.publishCollectShots, folderName),
    shootInGame: (folderName, item) => ipcRenderer.invoke(IPC.publishShootInGame, folderName, item),
    workshopPrepare: (fill) => busy('Preenchendo o envio no CS2', IPC.publishWorkshopPrepare, fill),
    workshopSubmit: (title) => busy('Enviando para a Workshop pelo CS2', IPC.publishWorkshopSubmit, title),
    workshopCancel: () => ipcRenderer.invoke(IPC.publishWorkshopCancel),
    uploadPreviews: (itemId, folderName, skip) => busy('Enviando as fotos para a Steam', IPC.publishUploadPreviews, itemId, folderName, skip),
    openShots: (folderName) => ipcRenderer.invoke(IPC.publishOpenShots, folderName),
    listShots: (folderName) => ipcRenderer.invoke(IPC.publishListShots, folderName),
    deleteShot: (folderName, name) => ipcRenderer.invoke(IPC.publishDeleteShot, folderName, name)
  },
  updates: {
    check: () => busy('Procurando versões', IPC.updatesCheck),
    install: (version) => busy('Baixando e conferindo o instalador', IPC.updatesInstall, version)
  },
  rulesUpdate: {
    importFile: () => ipcRenderer.invoke(IPC.rulesImport)
  },
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    onBeforeClose: (task) => {
      closeTasks.add(task)
      return () => closeTasks.delete(task)
    }
  }
}

const closeTasks = new Set<() => Promise<void>>()
ipcRenderer.on(IPC.appBeforeClose, async () => {
  await Promise.allSettled([...closeTasks].map((t) => t()))
  ipcRenderer.send(IPC.appCloseReady)
})

contextBridge.exposeInMainWorld('forja', api)
