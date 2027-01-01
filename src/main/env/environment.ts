// Monta o relatório completo do Ambiente (tela "Ambiente" do app).

import type { EnvCheck, EnvironmentReport, ModelReaderStatus } from '@shared/types'
import { detectWorkshopEnvironment } from './steam'
import { cpuCheck, diskCheck, gpuCheck, memoryCheck, windowsCheck } from './system'
import { updateRegistry } from './registry'
import { join } from 'node:path'

/** Estilos que a documentação oficial lista. Usado para avisar se algum sumiu da ferramenta instalada. */
export const OFFICIAL_BASE_STYLES = [0, 1, 2, 3, 4, 5, 6, 7, 8]

export async function buildEnvironmentReport(dataDir: string, readerStatus: () => Promise<ModelReaderStatus>): Promise<EnvironmentReport> {
  const [gpu, workshop, reader] = await Promise.all([gpuCheck(), detectWorkshopEnvironment(), readerStatus()])
  const checks: EnvCheck[] = [windowsCheck(), memoryCheck(), cpuCheck(), gpu, diskCheck(dataDir)]

  checks.push(
    workshop.steamPath
      ? { id: 'steam', label: 'Steam', status: 'ok', detail: `Instalada em ${workshop.steamPath}` }
      : {
          id: 'steam',
          label: 'Steam',
          status: 'missing',
          detail: 'Steam não encontrada.',
          action: 'Instale a Steam pelo site oficial store.steampowered.com e entre na sua conta.'
        }
  )

  checks.push(
    workshop.cs2Path
      ? { id: 'cs2', label: 'Counter-Strike 2', status: 'ok', detail: `Instalado (build ${workshop.cs2BuildId ?? '?'}) em ${workshop.cs2Path}` }
      : {
          id: 'cs2',
          label: 'Counter-Strike 2',
          status: 'missing',
          detail: 'CS2 não encontrado em nenhuma biblioteca da Steam.',
          action: 'Instale o Counter-Strike 2 pela Steam (é gratuito).'
        }
  )

  if (!workshop.cs2Path) {
    checks.push({ id: 'tools', label: 'CS2 Workshop Tools', status: 'pending', detail: 'Depende do CS2 instalado.' })
  } else if (!workshop.workshopToolsInstalled) {
    checks.push({
      id: 'tools',
      label: 'CS2 Workshop Tools',
      status: 'missing',
      detail: 'O editor oficial de itens não foi encontrado.',
      action:
        'Na Steam: Biblioteca → clique com o botão direito em Counter-Strike 2 → Propriedades → DLC → marque "Counter-Strike 2 Workshop Tools". A Steam baixa sozinha.'
    })
  } else {
    checks.push({ id: 'tools', label: 'CS2 Workshop Tools', status: 'ok', detail: 'Editor oficial de itens (Workshop Item Editor) instalado.' })
  }

  if (workshop.workshopToolsInstalled) {
    const found = new Set(workshop.finishStyles.filter((s) => s.variant === 'base').map((s) => s.paintStyle))
    const missing = OFFICIAL_BASE_STYLES.filter((n) => !found.has(n))
    checks.push(
      workshop.finishStyles.length === 0
        ? {
            id: 'templates',
            label: 'Templates oficiais de acabamento',
            status: 'update',
            detail: 'Nenhum template de acabamento encontrado.',
            action: 'Na Steam, clique com o botão direito no CS2 → Propriedades → Arquivos instalados → Verificar integridade.'
          }
        : {
            id: 'templates',
            label: 'Templates oficiais de acabamento',
            status: missing.length ? 'warning' : 'ok',
            detail: `${workshop.finishStyles.length} variantes de estilo lidas da ferramenta instalada${missing.length ? `; faltam estilos nº ${missing.join(', ')}` : ''}.`
          }
    )
  }

  checks.push(
    !reader.installed
      ? {
          id: 'reader',
          label: 'Leitor de modelos 3D',
          status: 'missing',
          detail: 'Necessário para ver a arma em 3D e selecionar por ilha UV. É o Source2Viewer (gratuito, código aberto, licença MIT).',
          action: 'Clique em "Instalar leitor de modelos": a Forja baixa do GitHub oficial do projeto (cerca de 50 MB) e confere se o arquivo é o original.'
        }
      : reader.version !== reader.expectedVersion
        ? {
            id: 'reader',
            label: 'Leitor de modelos 3D',
            status: 'warning',
            detail: `Source2Viewer ${reader.version ?? '?'} instalado; a Forja foi testada com a versão ${reader.expectedVersion}.`
          }
        : { id: 'reader', label: 'Leitor de modelos 3D', status: 'ok', detail: `Source2Viewer ${reader.version} (somente leitura dos arquivos do jogo).` }
  )

  let registry: EnvironmentReport['registry'] = null
  try {
    registry = updateRegistry(join(dataDir, 'registry'), workshop.cs2BuildId, workshop.finishStyles)
  } catch {
    // registro é só informativo; falha ao gravar não impede o relatório
  }
  return { generatedAt: new Date().toISOString(), checks, workshop, registry }
}
