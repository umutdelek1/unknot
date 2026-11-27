// One transaction per action key at a time. A second request for the same key while the first is
// still running (a double click on "Open round" or "Settle") joins the first one and gets its
// result instead of sending a second transaction. Once the first has confirmed, the next request
// reads the new chain state and is refused by name (RoundAlreadyActive, WrongPhase). Process-local:
// the sandbox runs the API in one Node process.

const inFlight = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}
