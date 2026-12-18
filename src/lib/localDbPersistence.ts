/** Очередь сохранения локальной SQLite-базы: коалесит частые мутации в последнее состояние. */
export function createLocalDbPersistence(
  save: (bytes: Uint8Array) => Promise<void>,
  onError: (err: unknown) => void
) {
  let pending: Uint8Array | null = null;
  let running: Promise<void> | null = null;
  async function drain(): Promise<void> {
    try {
      while (pending) {
        const next = pending;
        pending = null;
        try { await save(next); } catch (err) { onError(err); }
      }
    } finally {
      running = null;
    }
  }
  return {
    schedule(bytes: Uint8Array): Promise<void> {
      pending = bytes;
      if (!running) running = drain();
      return running;
    },
  };
}
