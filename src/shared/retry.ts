/**
 * Repete uma tarefa que falha enquanto o outro programa ainda está abrindo (o CS2 trava as janelas por
 * uns segundos e o Windows responde "tempo limite"). Para na hora se o erro é definitivo ou se o
 * programa foi fechado; senão, no fim, devolve o último erro.
 */
export async function retryWhileOpening<T>(
  task: () => Promise<T>,
  o: { tries: number; wait: () => Promise<unknown>; fatal: (message: string) => boolean; alive: () => Promise<boolean>; closed: string }
): Promise<T> {
  let last: unknown
  for (let i = 0; i < o.tries; i++) {
    try {
      return await task()
    } catch (e) {
      last = e
      if (o.fatal(e instanceof Error ? e.message : String(e))) throw e
      if (!(await o.alive())) throw new Error(o.closed)
      if (i < o.tries - 1) await o.wait()
    }
  }
  throw last
}
