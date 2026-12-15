import { setTimeout as delay } from 'node:timers/promises';

function availability(ready) {
  return Response.json({ status: ready ? 'ready' : 'unavailable' }, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export function createOperation({
  probe,
  poll,
  closeResources,
  telemetry,
  pollMs = 1_000,
  drainMs = 8_000,
  shutdownMs = 10_000,
  forceExit = () => process.exit(1),
}) {
  const stopping = new AbortController();
  let workerReady = false;
  let checking;
  let workerRun;
  let shutdownRun;

  function dependenciesReady() {
    checking ??= Promise.resolve().then(probe).catch(() => false).finally(() => {
      checking = undefined;
    });
    return checking;
  }

  async function fetch(request, dispatch) {
    const pathname = new URL(request.url).pathname;
    if (request.method === 'GET' && pathname === '/ready') {
      if (!workerReady || stopping.signal.aborted) return availability(false);
      const healthy = await dependenciesReady();
      return availability(healthy && workerReady && !stopping.signal.aborted);
    }
    if (stopping.signal.aborted && pathname !== '/health') return availability(false);
    return telemetry ? telemetry.request(request, dispatch) : dispatch(request);
  }

  function shutdown(server) {
    if (shutdownRun) return shutdownRun;
    stopping.abort();
    const disconnect = setTimeout(() => server.closeAllConnections(), drainMs);
    const deadline = setTimeout(forceExit, shutdownMs);
    shutdownRun = (async () => {
      try {
        await Promise.all([
          new Promise((resolve, reject) =>
            server.close((error) => error ? reject(error) : resolve())),
          workerRun,
        ]);
        await closeResources();
      } finally {
        clearTimeout(disconnect);
        clearTimeout(deadline);
      }
    })();
    return shutdownRun;
  }

  function start(onFailure) {
    workerRun = (async () => {
      while (!stopping.signal.aborted) {
        if (await dependenciesReady()) {
          if (stopping.signal.aborted) break;
          try {
            await poll({
              signal: stopping.signal,
              discovered: () => { workerReady = true; },
            });
          } catch (error) {
            workerReady = false;
            if (stopping.signal.aborted) break;
            if (await dependenciesReady()) throw error;
          }
        } else {
          workerReady = false;
        }
        await delay(pollMs, undefined, { signal: stopping.signal }).catch((error) => {
          if (!stopping.signal.aborted) throw error;
        });
      }
    })().catch((error) => {
      workerReady = false;
      // The failure handler starts shutdown. It must not await this worker.
      onFailure(error);
    });
  }

  return { fetch, start, shutdown };
}
