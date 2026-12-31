/** A request that hangs this long no longer holds back later refreshes. */
const STALL_MS = 30_000;

async function withinLimit(work: void | Promise<void>, limitMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `task` one call at a time, so an older answer can never land after a
 * newer one. Calls made during a run share a single follow-up run.
 */
export function serialRefresh(
  task: () => void | Promise<void>,
  onError?: (cause: unknown) => void,
  stallMs = STALL_MS,
): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;

  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      // Lets `running` be assigned before a synchronous task finishes.
      await Promise.resolve();
      try {
        do {
          again = false;
          try {
            await withinLimit(task(), stallMs);
          } catch (cause) {
            if (!onError) {
              throw cause;
            }
            onError(cause);
          }
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  };
}
