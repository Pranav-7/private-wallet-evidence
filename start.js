#!/usr/bin/env node
/**
 * One command to run the whole demo:
 *
 *   node start.js            (or: npm start)
 *
 * It installs dependencies on first run, builds the two circuits, their
 * Solidity verifiers, the contracts and the UI (only when sources changed),
 * then starts:
 *
 *   local chain     Hardhat JSON-RPC node; the wallet ledger runs on it      :8545
 *   demo            the parties (bank, clients, fund manager, auditor),      :4100
 *                   the five wallet actions and the replay
 *   web UI          the walkthrough                                          :3000
 *
 * If a port is taken (for example by another demo that is still running), the
 * next free port is used instead and the launcher prints the address. Services
 * left behind by an earlier run of THIS demo (say, a closed terminal) are
 * stopped first.
 *
 * Options:
 *   --no-open      do not open the browser
 *   --dev-proofs   skip real proving (for machines without Aztec's public
 *                  trusted setup); the circuit is still executed, and the UI
 *                  says so on screen
 *
 * Press Ctrl+C to stop everything. Service logs are written to .runtime/logs/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const LOGS = join(ROOT, '.runtime', 'logs');
const PREFERRED = { chain: 8545, demo: 4100, web: 3000 };
const PORTS = { ...PREFERRED };
const PIDS = join(ROOT, '.runtime', 'pids.json');
const args = new Set(process.argv.slice(2));
const DEV_PROOFS = args.has('--dev-proofs');
const OPEN = !args.has('--no-open');

const isTTY = process.stdout.isTTY;
const c = (code) => (s) => (isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c('1');
const dim = c('2');
const green = c('32');
const red = c('31');
const blue = c('34');

const children = [];
let shuttingDown = false;

function step(label) {
  process.stdout.write(`  ${label.padEnd(40)}`);
  const started = Date.now();
  return {
    ok: (note = '') => console.log(`${green('done')} ${dim(`${((Date.now() - started) / 1000).toFixed(1)}s${note ? `  ${note}` : ''}`)}`),
    skip: (note) => console.log(dim(note)),
    fail: (note) => console.log(red(note)),
  };
}

/** Prints the error, stops every service this run started, and exits. Never returns. */
function fatal(message, hint) {
  if (shuttingDown) return process.exit(1);
  console.error(`\n  ${red('✗')} ${bold(message)}`);
  if (hint) console.error(`    ${hint}`);
  console.error(`    ${dim(`Logs: ${LOGS}`)}\n`);
  stopChildren();
  process.exit(1);
}

// ── Preflight ──────────────────────────────────────────────────────────────

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 10)) {
    fatal(`Node.js ${process.versions.node} is too old.`, 'Install Node.js 20.10 or newer (22 LTS recommended) from https://nodejs.org and try again.');
  }
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

/** A port is free only if nothing listens on it on IPv4 or IPv6 loopback. */
async function portFreeEverywhere(port) {
  if (!(await portFree(port))) return false;
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (err) => resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT'));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '::1');
  });
}

async function choosePorts() {
  const taken = new Set();
  for (const [name, preferred] of Object.entries(PREFERRED)) {
    let port = preferred;
    while (taken.has(port) || !(await portFreeEverywhere(port))) {
      port += 1;
      if (port > preferred + 50) fatal(`No free port found near ${preferred} for the ${name}.`, 'Close other local servers and try again.');
    }
    taken.add(port);
    PORTS[name] = port;
    if (port !== preferred) console.log(`  ${dim(`Port ${preferred} is busy (another program or demo); the ${name} will use ${port}.`)}`);
  }
}

// ── Leftovers from an earlier run of this demo ─────────────────────────────

function isOurs(pid) {
  if (process.platform === 'win32') return false;
  const res = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  return res.status === 0 && res.stdout.includes(ROOT);
}

function stopLeftovers() {
  if (!existsSync(PIDS)) return;
  let pids = [];
  try {
    pids = JSON.parse(readFileSync(PIDS, 'utf8'));
  } catch {
    /* unreadable: ignore */
  }
  let stopped = 0;
  for (const pid of pids) {
    try {
      process.kill(pid, 0);
    } catch {
      continue; // not running
    }
    if (!isOurs(pid)) continue; // the pid now belongs to something else
    try {
      process.kill(pid, 'SIGTERM');
      stopped += 1;
    } catch {
      /* already gone */
    }
  }
  rmSync(PIDS, { force: true });
  if (stopped) {
    console.log(`  ${dim(`Stopped ${stopped} service(s) left running by an earlier run of this demo.`)}`);
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},1500)']); // give them a moment to release their ports
  }
}

function recordPids() {
  writeFileSync(PIDS, JSON.stringify(children.filter((c) => c.pid).map((c) => c.pid)));
}

// ── Build (incremental) ────────────────────────────────────────────────────

function newest(paths) {
  let t = 0;
  const walk = (p) => {
    if (!existsSync(p)) return;
    const s = statSync(p);
    if (s.isDirectory()) {
      for (const f of readdirSync(p)) if (!['node_modules', 'dist', 'artifacts', 'target'].includes(f)) walk(join(p, f));
    } else t = Math.max(t, s.mtimeMs);
  };
  paths.forEach(walk);
  return t;
}

const stale = (outputs, inputs) => outputs.some((o) => !existsSync(o)) || Math.min(...outputs.map((o) => statSync(o).mtimeMs)) < newest(inputs);

/** The last meaningful lines of a log, so the reason for a failure is on screen. */
function tailLog(logName, lines = 8) {
  try {
    const text = readFileSync(join(LOGS, `${logName}.log`), 'utf8');
    const keep = text
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() && !/^\s+at /.test(l) && !/^npm (warn|error) (Lifecycle|code|path|workspace|location|command)/.test(l));
    return keep
      .slice(-lines)
      .map((l) => `      ${dim(l.slice(0, 160))}`)
      .join('\n');
  } catch {
    return '';
  }
}

function run(cmd, cmdArgs, logName) {
  const res = spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  writeFileSync(join(LOGS, `${logName}.log`), `${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  return res;
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** Loads the build tools that ship platform-specific pieces. Returns the error text, or '' if all load. */
function toolchainProblem() {
  const probe = `
    const { createRequire } = require('node:module');
    const r = createRequire(${JSON.stringify(join(ROOT, 'apps/web/package.json'))});
    r('rollup');
    r('esbuild').transformSync('let a = 1');
    require(${JSON.stringify(join(ROOT, 'node_modules/hardhat/package.json'))});
  `;
  const res = spawnSync(process.execPath, ['-e', probe], { cwd: ROOT, encoding: 'utf8' });
  return res.status === 0 ? '' : `${res.stderr || res.stdout}`.trim();
}

function ensureInstalled() {
  const s = step('Installing dependencies');
  const marker = join(ROOT, 'node_modules', '.package-lock.json');
  const lock = join(ROOT, 'package-lock.json');
  if (existsSync(marker) && (!existsSync(lock) || statSync(marker).mtimeMs >= statSync(lock).mtimeMs) && !toolchainProblem()) return s.skip('up to date');
  let res = run(npm, ['install', '--no-audit', '--no-fund'], 'install');
  if (res.status === 0 && toolchainProblem()) {
    // npm can skip a platform-specific optional package (npm/cli#4828): reinstall cleanly once.
    rmSync(join(ROOT, 'node_modules'), { recursive: true, force: true });
    res = run(npm, ['install', '--no-audit', '--no-fund'], 'install');
    const problem = res.status === 0 ? toolchainProblem() : '';
    if (problem) {
      s.fail('failed');
      fatal('A build tool could not load after installing.', problem.split('\n').slice(0, 6).join('\n'));
    }
  }
  if (res.status !== 0) {
    s.fail('failed');
    fatal('npm install failed.', `Check your internet connection and run \`npm install\` to see the full error.\n${tailLog('install')}`);
  }
  s.ok();
}

function buildCircuit() {
  const s = step('Building ZK circuits and verifiers');
  const outputs = [join(ROOT, 'packages/circuits/target/mint_backing.json'), join(ROOT, 'packages/circuits/target/buy_eligibility.json')];
  if (!DEV_PROOFS) {
    outputs.push(join(ROOT, 'packages/contracts/src/generated/MintVerifier.sol'), join(ROOT, 'packages/contracts/src/generated/BuyVerifier.sol'));
  }
  if (!stale(outputs, [join(ROOT, 'packages/circuits/mint_backing'), join(ROOT, 'packages/circuits/buy_eligibility')])) return s.skip('up to date');
  const res = run('node', ['packages/circuits/scripts/build.mjs', ...(DEV_PROOFS ? ['--skip-verifier'] : [])], 'build-circuit');
  if (res.status !== 0) {
    s.fail('failed');
    fatal(
      'Could not build the circuit verifiers.',
      `The first build downloads Aztec’s public trusted setup (a few MB) into ~/.bb-crs. Check your connection, or run with --dev-proofs.\n${tailLog('build-circuit')}`,
    );
  }
  s.ok(DEV_PROOFS ? 'circuits only' : 'two UltraHonk verifiers generated');
}

function buildContracts() {
  const s = step('Compiling smart contracts');
  const outputs = [join(ROOT, 'packages/contracts/artifacts/WalletLedger.json')];
  if (!DEV_PROOFS)
    outputs.push(join(ROOT, 'packages/contracts/artifacts/MintHonkVerifier.json'), join(ROOT, 'packages/contracts/artifacts/BuyHonkVerifier.json'));
  if (!stale(outputs, [join(ROOT, 'packages/contracts/src')])) return s.skip('up to date');
  const res = run('node', ['packages/contracts/scripts/compile.mjs'], 'compile-contracts');
  if (res.status !== 0) {
    s.fail('failed');
    fatal('Contract compilation failed.', tailLog('compile-contracts'));
  }
  s.ok();
}

function buildWeb() {
  const s = step('Building the web UI');
  const outputs = [join(ROOT, 'apps/web/dist/index.html')];
  if (!stale(outputs, [join(ROOT, 'apps/web/src'), join(ROOT, 'apps/web/index.html')])) return s.skip('up to date');
  const res = run(npm, ['run', 'build', '-w', '@pwe/web'], 'build-web');
  if (res.status !== 0) {
    s.fail('failed');
    fatal('Building the UI failed.', tailLog('build-web'));
  }
  s.ok();
}

// ── Services ───────────────────────────────────────────────────────────────

function startService(name, cmdArgs, env = {}) {
  const out = createWriteStream(join(LOGS, `${name}.log`), { flags: 'w' });
  const child = spawn(process.execPath, cmdArgs, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  child.on('exit', (code) => {
    if (!shuttingDown) fatal(`The ${name} stopped unexpectedly (exit code ${code}).`, `See ${join(LOGS, `${name}.log`)}`);
  });
  children.push(child);
  recordPids();
}

async function waitFor(url, init, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, init)).ok) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  fatal(`${label} did not start in time.`);
}

async function startServices() {
  let s = step('Starting the local chain');
  startService(
    'chain',
    [
      join(ROOT, 'node_modules/hardhat/internal/cli/bootstrap.js'),
      '--config',
      'packages/contracts/hardhat.config.cjs',
      'node',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(PORTS.chain),
    ],
    {
      HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true',
    },
  );
  await waitFor(
    `http://127.0.0.1:${PORTS.chain}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) },
    60_000,
    'The local chain',
  );
  s.ok(`127.0.0.1:${PORTS.chain}`);

  s = step('Deploying and starting the parties');
  startService('demo', ['--import', 'tsx', join(ROOT, 'apps/demo/src/main.ts')], {
    RPC_URL: `http://127.0.0.1:${PORTS.chain}`,
    DEMO_PORT: String(PORTS.demo),
    PROOF_SYSTEM: DEV_PROOFS ? 'dev' : 'ultrahonk',
  });
  await waitFor(`http://127.0.0.1:${PORTS.demo}/api/health`, {}, 180_000, 'The demo service');
  s.ok(DEV_PROOFS ? 'MockVerifier' : 'two HonkVerifiers on chain');
}

// ── UI host: static bundle plus a same-origin proxy to the services ────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
};

function proxy(req, res, port, path) {
  const upstream = http.request({ host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Service unavailable' }));
  });
  req.pipe(upstream);
}

function startWeb() {
  const s = step('Serving the web UI');
  const dist = join(ROOT, 'apps/web/dist');
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/api/')) return proxy(req, res, PORTS.demo, url);
    const clean = normalize(decodeURIComponent(url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    let file = join(dist, clean);
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    createReadStream(file).pipe(res);
  });
  server.listen(PORTS.web, '127.0.0.1');
  children.push({ kill: () => server.close() });
  s.ok(`127.0.0.1:${PORTS.web}`);
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* the user can open it manually */
  }
}

function stopChildren() {
  shuttingDown = true;
  for (const child of children.reverse()) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  rmSync(PIDS, { force: true });
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  stopChildren();
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => {
  console.log(`\n  ${dim('Stopping all services…')}`);
  shutdown(0);
});
process.on('SIGTERM', () => shutdown(0));

async function main() {
  console.log(`\n  ${bold('Private wallet evidence')} ${dim('· proof of concept')}\n`);
  mkdirSync(LOGS, { recursive: true });
  checkNode();
  stopLeftovers();
  await choosePorts();
  ensureInstalled();
  buildCircuit();
  buildContracts();
  buildWeb();
  await startServices();
  startWeb();
  const url = `http://127.0.0.1:${PORTS.web}`;
  console.log(`\n  ${green('●')} ${bold('Ready.')} Open ${blue(url)}${DEV_PROOFS ? dim('  (development proofs)') : ''}`);
  console.log(`  ${dim('Press Ctrl+C to stop.')}\n`);
  if (OPEN) openBrowser(url);
}

main().catch((err) => fatal(err?.message ?? String(err)));
