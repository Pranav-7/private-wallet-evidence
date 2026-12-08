import { readFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  http,
  type Abi,
  type Account,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { hardhat } from 'viem/chains';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Mnemonic of the local chain's pre-funded test accounts (Hardhat default). Never use outside a local chain. */
export const TEST_MNEMONIC = 'test test test test test test test test test test test junk';

export type ContractName =
  | 'WalletLedger'
  | 'MintHonkVerifier'
  | 'BuyHonkVerifier'
  | 'MockVerifier'
  | 'MintRelationsLib'
  | 'MintZKTranscriptLib'
  | 'BuyRelationsLib'
  | 'BuyZKTranscriptLib';

interface Artifact {
  contractName: string;
  abi: Abi;
  bytecode: Hex;
  linkReferences: { library: string; sourceName: string; offsets: number[] }[];
}

export interface Deployment {
  chainId: number;
  rpcUrl: string;
  /** The bank: registers wallets and funds, publishes the ledger and register roots. */
  bank: Address;
  fundManager: Address;
  verifierKind: 'honk' | 'mock';
  contracts: { ledger: Address; mintVerifier: Address; buyVerifier: Address };
  deployedAt: number;
}

const cache = new Map<ContractName, Artifact>();

export function artifact(name: ContractName): Artifact {
  let a = cache.get(name);
  if (!a) {
    a = JSON.parse(readFileSync(join(pkgRoot, 'artifacts', `${name}.json`), 'utf8')) as Artifact;
    cache.set(name, a);
  }
  return a;
}

const SYSTEM: ContractName[] = ['WalletLedger'];
let systemErrors: Abi | null = null;

/**
 * ABI of a contract, extended with every custom error of the system, so callers
 * can decode a revert whichever contract raised it.
 */
export function abi(name: ContractName): Abi {
  systemErrors ??= (() => {
    const seen = new Set<string>();
    return SYSTEM.flatMap((n) => artifact(n).abi).filter((item) => {
      if (item.type !== 'error') return false;
      const key = `${item.name}(${item.inputs.map((i) => i.type).join(',')})`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();
  const own = artifact(name).abi;
  const ownErrors = new Set(own.filter((i) => i.type === 'error').map((i) => (i as { name: string }).name));
  return [...own, ...systemErrors.filter((e) => !ownErrors.has((e as { name: string }).name))];
}

/** Replaces solc library placeholders with deployed library addresses. */
export function linkBytecode(a: Artifact, libraries: Record<string, Address>): Hex {
  let code = a.bytecode.slice(2);
  for (const ref of a.linkReferences) {
    const address = libraries[ref.library];
    if (!address) throw new Error(`${a.contractName} needs library ${ref.library}`);
    for (const offset of ref.offsets) {
      const at = offset * 2;
      code = code.slice(0, at) + address.slice(2).toLowerCase() + code.slice(at + 40);
    }
  }
  return `0x${code}`;
}

/** A pre-funded account of the local chain. */
export function testAccount(index: number): Account {
  return mnemonicToAccount(TEST_MNEMONIC, { addressIndex: index });
}

export function publicClientFor(rpcUrl: string): PublicClient {
  return createPublicClient({ chain: hardhat, transport: http(rpcUrl, { retryCount: 0 }) });
}

export function walletFor(rpcUrl: string, account: Account): WalletClient {
  return createWalletClient({ chain: hardhat, transport: http(rpcUrl, { retryCount: 0 }), account });
}

async function deploy(
  publicClient: PublicClient,
  wallet: WalletClient,
  name: ContractName,
  args: unknown[] = [],
  libraries: Record<string, Address> = {},
): Promise<Address> {
  const a = artifact(name);
  const hash = await wallet.deployContract({ abi: a.abi, bytecode: linkBytecode(a, libraries), args, account: wallet.account!, chain: hardhat });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`Deployment of ${name} failed`);
  return receipt.contractAddress;
}

/** Account indexes of the local chain's pre-funded test accounts, by role. */
export const ACCOUNT = {
  bank: 0,
  fundManager: 1,
  fenwick: 2,
  ashby: 3,
  marlow: 4,
} as const;

/**
 * Deploys the two verifiers and the wallet ledger. `verifier: 'honk'` uses the
 * verifiers generated from the circuits; `'mock'` accepts the dev proofs of
 * --dev-proofs and fast tests.
 */
export async function deploySystem(rpcUrl: string, opts: { verifier: 'honk' | 'mock' }): Promise<Deployment> {
  const publicClient = publicClientFor(rpcUrl);
  const bank = walletFor(rpcUrl, testAccount(ACCOUNT.bank));

  const deployVerifier = async (name: 'MintHonkVerifier' | 'BuyHonkVerifier'): Promise<Address> => {
    const libs: Record<string, Address> = {};
    for (const ref of artifact(name).linkReferences) {
      libs[ref.library] ??= await deploy(publicClient, bank, ref.library as ContractName);
    }
    return deploy(publicClient, bank, name, [], libs);
  };

  let mintVerifier: Address;
  let buyVerifier: Address;
  if (opts.verifier === 'honk') {
    mintVerifier = await deployVerifier('MintHonkVerifier');
    buyVerifier = await deployVerifier('BuyHonkVerifier');
  } else {
    mintVerifier = await deploy(publicClient, bank, 'MockVerifier');
    buyVerifier = mintVerifier;
  }
  const ledger = await deploy(publicClient, bank, 'WalletLedger', [bank.account!.address, mintVerifier, buyVerifier]);

  return {
    chainId: hardhat.id,
    rpcUrl,
    bank: bank.account!.address,
    fundManager: testAccount(ACCOUNT.fundManager).address,
    verifierKind: opts.verifier,
    contracts: { ledger, mintVerifier, buyVerifier },
    deployedAt: Date.now(),
  };
}

/** Starts a local Hardhat JSON-RPC node and resolves once it answers requests. */
export async function startLocalChain(port: number, opts: { silent?: boolean } = {}): Promise<{ url: string; process: ChildProcess }> {
  const require = createRequire(import.meta.url);
  const hardhatBin = join(dirname(require.resolve('hardhat/package.json')), 'internal', 'cli', 'bootstrap.js');
  const child = spawn(
    process.execPath,
    [hardhatBin, '--config', join(pkgRoot, 'hardhat.config.cjs'), 'node', '--hostname', '127.0.0.1', '--port', String(port)],
    { cwd: pkgRoot, env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true' }, stdio: opts.silent === false ? 'inherit' : 'ignore' },
  );
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Local chain exited early (code ${child.exitCode}). Is port ${port} already in use?`);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      });
      if (res.ok) return { url, process: child };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error('Local chain did not start within 60s');
}

/** The custom error (name and decoded arguments) carried by a failed call, however the node packaged it. */
export function revertError(err: unknown): { name: string; args: readonly unknown[] } | undefined {
  const isHex = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(v);
  let data: Hex | undefined;
  const visit = (e: unknown) => {
    if (!e || typeof e !== 'object' || data) return;
    const d = (e as { data?: unknown }).data;
    if (isHex(d)) data = d;
    else if (d && typeof d === 'object' && isHex((d as { data?: unknown }).data)) data = (d as { data: Hex }).data;
    // viem's ContractFunctionRevertedError already decoded it.
    const decoded = (e as { data?: { errorName?: string; args?: readonly unknown[] } }).data;
    if (!data && decoded && typeof decoded === 'object' && typeof decoded.errorName === 'string') {
      found = { name: decoded.errorName, args: decoded.args ?? [] };
    }
  };
  let found: { name: string; args: readonly unknown[] } | undefined;
  if (err instanceof BaseError) err.walk((e) => (visit(e), false));
  else visit(err);
  if (data) {
    try {
      const r = decodeErrorResult({ abi: abi('WalletLedger'), data });
      return { name: r.errorName, args: r.args ?? [] };
    } catch {
      return found;
    }
  }
  return found;
}

export function revertErrorName(err: unknown): string | undefined {
  return revertError(err)?.name;
}
