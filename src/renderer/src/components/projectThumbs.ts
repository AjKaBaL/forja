import { useEffect, useState } from 'react'
import type { Project } from '@shared/types'

/** Miniaturas (vista de lado no 3D) gravadas pelo Ateliê, por id do projeto. */
export function useProjectThumbs(projects: Project[]): Record<number, string> {
  const [thumbs, setThumbs] = useState<Record<number, string>>({})
  const key = projects.map((p) => `${p.id}:${p.updatedAt}`).join(',')
  useEffect(() => {
    let alive = true
    Promise.all(
      projects.map((p) =>
        window.forja.projectData
          .get<{ url: string }>(p.id, 'thumb')
          .then((t) => [p.id, t?.url ?? ''] as const)
          .catch(() => [p.id, ''] as const)
      )
    ).then((all) => {
      if (alive) setThumbs(Object.fromEntries(all.filter(([, u]) => u.startsWith('data:image/'))))
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return thumbs
}
