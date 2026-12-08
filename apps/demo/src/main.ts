import { Demo } from './demo';
import { buildApp } from './app';

const rpcUrl = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const port = Number(process.env.DEMO_PORT ?? 4100);
const proofSystem = process.env.PROOF_SYSTEM === 'dev' ? 'dev' : 'ultrahonk';

let demo = await Demo.start({ rpcUrl, proofSystem });
const reset = async () => {
  // Back to genesis (the story's clock starts again), then a fresh deployment.
  const old = demo;
  await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hardhat_reset', params: [] }),
  });
  demo = await Demo.start({ rpcUrl, proofSystem });
  await old.stop();
};
const app = buildApp(() => demo, reset);
await app.listen({ host: '127.0.0.1', port });
console.log(`  demo ready                http://127.0.0.1:${port} (${proofSystem} proofs)`);

const shutdown = async () => {
  await app.close();
  await demo.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
