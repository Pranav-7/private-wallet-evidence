import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import type { Hex } from 'viem';
import { hardhat } from 'viem/chains';
import { fieldHex, fundId, walletId } from '@pwe/shared';
import { devProof } from '@pwe/circuits';
import { ACCOUNT, abi, deploySystem, publicClientFor, revertErrorName, startLocalChain, testAccount, walletFor, type Deployment } from '../lib/index';

/**
 * Wallet ledger guards, with MockVerifier (the proof is a commitment to the
 * public inputs, so the wiring of every input is still checked). The real
 * UltraHonk path is exercised by the demo's end-to-end test.
 */
describe('WalletLedger', () => {
  let chain: ChildProcess;
  let d: Deployment;
  const FEN = walletId('FENWICK');
  const FUND = fundId('HARBOUR');
  const LEDGER_ROOT = fieldHex(111n);
  const REGISTER_ROOT = fieldHex(222n);
  const RULES_ROOT = fieldHex(333n);
  const MARKER = fieldHex(444n);

  const call = async (index: number, fn: string, args: unknown[]) => {
    const pc = publicClientFor(d.rpcUrl);
    try {
      const { request } = await pc.simulateContract({
        address: d.contracts.ledger,
        abi: abi('WalletLedger'),
        functionName: fn,
        args,
        account: testAccount(index),
        chain: hardhat,
      } as never);
      const tx = await walletFor(d.rpcUrl, testAccount(index)).writeContract(request as never);
      await pc.waitForTransactionReceipt({ hash: tx });
      return 'ok';
    } catch (err) {
      return revertErrorName(err) ?? String(err);
    }
  };
  const read = (fn: string, args: unknown[] = []) =>
    publicClientFor(d.rpcUrl).readContract({ address: d.contracts.ledger, abi: abi('WalletLedger'), functionName: fn, args } as never);
  const now = async () => (await publicClientFor(d.rpcUrl).getBlock()).timestamp;

  const mintProof = async (amount: bigint, marker: Hex, root: Hex = LEDGER_ROOT) => devProof((await read('mintInputs', [root, amount, FEN, marker])) as Hex[]);
  const buyProof = async (provedAt: bigint, fund: Hex = FUND) => devProof((await read('buyInputs', [REGISTER_ROOT, RULES_ROOT, fund, FEN, provedAt])) as Hex[]);

  before(async () => {
    const c = await startLocalChain(8612);
    chain = c.process;
    d = await deploySystem(c.url, { verifier: 'mock' });
    assert.equal(await call(ACCOUNT.bank, 'registerWallet', [FEN, testAccount(ACCOUNT.fenwick).address]), 'ok');
    assert.equal(await call(ACCOUNT.bank, 'registerFund', [FUND, testAccount(ACCOUNT.fundManager).address, 100n]), 'ok');
  });

  after(() => chain?.kill());

  it('only the bank registers wallets and publishes roots', async () => {
    assert.equal(await call(ACCOUNT.fenwick, 'publishLedgerRoot', [LEDGER_ROOT]), 'NotBank');
    assert.equal(await call(ACCOUNT.fenwick, 'publishRegisterRoot', [REGISTER_ROOT]), 'NotBank');
    assert.equal(await call(ACCOUNT.fenwick, 'registerWallet', [FEN, testAccount(ACCOUNT.marlow).address]), 'NotBank');
  });

  it('only the fund’s manager publishes its rules', async () => {
    assert.equal(await call(ACCOUNT.bank, 'publishFundRules', [FUND, RULES_ROOT, fieldHex(9n)]), 'NotFundManager');
    assert.equal(await call(ACCOUNT.fundManager, 'publishFundRules', [fundId('NONE'), RULES_ROOT, fieldHex(9n)]), 'UnknownFund');
  });

  it('refuses a mint before the bank has published a ledger root', async () => {
    assert.equal(await call(ACCOUNT.fenwick, 'mint', [500n, MARKER, await mintProof(500n, MARKER)]), 'NoLedgerRoot');
  });

  it('refuses a wallet the bank has not registered', async () => {
    assert.equal(await call(ACCOUNT.marlow, 'mint', [500n, MARKER, '0x00']), 'UnknownWallet');
  });

  it('mints against a proof for exactly these inputs, then refuses the same marker', async () => {
    assert.equal(await call(ACCOUNT.bank, 'publishLedgerRoot', [LEDGER_ROOT]), 'ok');
    assert.equal(await call(ACCOUNT.fenwick, 'mint', [600n, MARKER, await mintProof(500n, MARKER)]), 'InvalidProof');
    assert.equal(await call(ACCOUNT.fenwick, 'mint', [500n, MARKER, await mintProof(500n, MARKER)]), 'ok');
    assert.equal(await read('tokensOf', [FEN]), 500n);
    assert.equal(await call(ACCOUNT.fenwick, 'mint', [500n, MARKER, await mintProof(500n, MARKER)]), 'DebitAlreadyUsed');
    assert.equal(await read('totalMinted'), 500n);
  });

  it('refuses a proof made against an older ledger root', async () => {
    const old = await mintProof(100n, fieldHex(445n));
    assert.equal(await call(ACCOUNT.bank, 'publishLedgerRoot', [fieldHex(112n)]), 'ok');
    assert.equal(await call(ACCOUNT.fenwick, 'mint', [100n, fieldHex(445n), old]), 'InvalidProof');
  });

  it('refuses a purchase without rules, a register, a fresh proof or enough tokens', async () => {
    const t = await now();
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t, await buyProof(t)]), 'NoFundRules');
    assert.equal(await call(ACCOUNT.fundManager, 'publishFundRules', [FUND, RULES_ROOT, fieldHex(9n)]), 'ok');
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t, await buyProof(t)]), 'NoRegister');
    assert.equal(await call(ACCOUNT.bank, 'publishRegisterRoot', [REGISTER_ROOT]), 'ok');
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t + 3600n, await buyProof(t + 3600n)]), 'ProofFromFuture');
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t - 3600n, await buyProof(t - 3600n)]), 'ProofTooOld');
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 9_999n, t, await buyProof(t)]), 'InsufficientTokens');
  });

  it('buys units with a proof for this fund and wallet only, payment and units together', async () => {
    const t = await now();
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t, await buyProof(t, fundId('ELSEWHERE'))]), 'InvalidProof');
    assert.equal(await call(ACCOUNT.fenwick, 'buy', [FUND, 200n, t, await buyProof(t)]), 'ok');
    assert.equal(await read('tokensOf', [FEN]), 300n);
    assert.equal(await read('fundTokens', [FUND]), 200n);
    assert.equal(await read('unitsOf', [FUND, FEN]), 200n);
    assert.equal(await read('buyCount'), 1n);
  });

  it('re-assembles recorded inputs for anyone replaying them', async () => {
    const m = (await read('mintInputsOf', [0n])) as Hex[];
    assert.deepEqual(m, await read('mintInputs', [LEDGER_ROOT, 500n, FEN, MARKER]));
    const b = (await read('buyInputsOf', [0n])) as Hex[];
    assert.equal(b[0], REGISTER_ROOT);
    assert.equal(b[1], RULES_ROOT);
  });
});
