import Fastify, { type FastifyInstance } from 'fastify';
import type { Demo } from './demo';

/** HTTP API of the demo, consumed by the walkthrough UI. */
export function buildApp(getDemo: () => Demo, reset: () => Promise<void>, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  let busy = false;

  app.setErrorHandler((err, _req, reply) => {
    const status = err instanceof RangeError ? 409 : ((err as { statusCode?: number }).statusCode ?? 500);
    reply.status(status).send({ error: err.message });
  });

  const exclusive = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (busy) throw Object.assign(new Error('A step is already running'), { statusCode: 409 });
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  };

  app.get('/api/health', async () => ({ ok: true, proofSystem: getDemo().proofSystem.kind }));
  app.get('/api/state', () => getDemo().state());
  app.post('/api/next', () => exclusive(() => getDemo().runNext()));
  app.get('/api/audit', () => getDemo().audit());
  app.post('/api/reset', () =>
    exclusive(async () => {
      await reset();
      return { ok: true };
    }),
  );
  return app;
}
