import { decodeFunctionData, keccak256, type Hex, type PublicClient, type WalletClient } from 'viem';
import { hardhat } from 'viem/chains';
import { ACCOUNT, abi, deploySystem, publicClientFor, revertError, testAccount, walletFor, type Deployment } from '@pwe/contracts';
import { createProofSystem, UnprovableStatementError, type BuyWitness, type MintWitness, type ProofSystem } from '@pwe/circuits';
import {
  ACTIONS,
  BANK,
  CLIENTS,
  DAY_LABEL,
  FUNDS,
  HARBOUR_RULES,
  HARBOUR_RULES_DOC,
  LEDGER_DEPTH,
  MerkleTree,
  OPENING_AT,
  OUTCOME_LABEL,
  REGISTER_DEPTH,
  RULES_DEPTH,
  clientTypeLabel,
  countryLabel,
  debitLeaf,
  debitNullifier,
  fieldHex,
  formatMinorUnits,
  fundId,
  idField,
  labelledSalt,
  passLeaf,
  passSalt,
  ruleLeaf,
  rulesDocHash,
  walletId,
  type ActionId,
  type ActionSpec,
  type ClientKey,
  type ClientPass,
  type DebitRecord,
  type FundKey,
  type Outcome,
} from '@pwe/shared';

// ── What the UI shows ────────────────────────────────────────────────────

export type Actor = 'Kestrel' | 'Fenwick' | 'Ashby' | 'Marlow' | 'Harbour' | 'Ledger' | 'Auditor';

export interface TimelineEvent {
  at: number;
  actor: Actor;
  title: string;
  detail: string;
  status: 'ok' | 'fail' | 'info';
  tx?: Hex;
}

export interface KV {
  label: string;
  value: string;
}

export interface ActionResult {
  id: ActionId;
  kind: 'mint' | 'buy';
  title: string;
  summary: string;
  client: string;
  amount: string;
  outcome: Outcome;
  outcomeLabel: string;
  reason?: string;
  events: TimelineEvent[];
  /** What the wallet ledger received and checked. */
  ledgerSaw?: KV[];
  /** What stayed with the client and the bank. */
  keptPrivate: KV[];
  proof?: { bytes: number; provingMs: number; hash: Hex; system: string };
}

export interface AuditCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface AuditResult {
  kind: 'mint' | 'buy' | 'supply';
  title: string;
  at: number;
  checks: AuditCheck[];
  ok: boolean;
  notVisible: string[];
}

export interface DemoState {
  proofSystem: 'ultrahonk' | 'dev';
  deployment: Deployment;
  day: string;
  bank: {
    name: string;
    role: string;
    ledgerVersion: number;
    ledgerRoot: Hex;
    registerVersion: number;
    registerRoot: Hex;
  };
  clients: {
    key: ClientKey;
    name: string;
    wallet: Hex;
    account: string;
    balance: string;
    tokens: string;
    units: string;
    pass: string;
  }[];
  fund: { name: string; manager: string; id: Hex; rulesVersion: number; rulesRoot: Hex; docHash: Hex; rules: string; received: string };
  ledger: { mints: number; buys: number; totalMinted: string; inIssue: string };
  actions: ActionResult[];
  next: ActionId | null;
  chainTime: number;
}

// ── Formatting ───────────────────────────────────────────────────────────

const fmt = (pence: bigint) => `£${formatMinorUnits(pence).replace(/\.00$/, '')}`;
const fmtUnits = (hundredths: bigint) => formatMinorUnits(hundredths).replace(/\.00$/, '');
const short = (h: Hex) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const day = (t: bigint) => new Date(Number(t) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const when = (t: bigint) =>
  new Date(Number(t) * 1000).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }) + ' UTC';

const CLIENT_ACCOUNT: Record<ClientKey, number> = { FENWICK: ACCOUNT.fenwick, ASHBY: ACCOUNT.ashby, MARLOW: ACCOUNT.marlow };

type WriteResult = { ok: true; tx: Hex } | { ok: false; error: string; args: readonly unknown[] };

export class Demo {
  readonly actions: ActionResult[] = [];
  /** The bank's core ledger: ordinary account balances (off chain). */
  private balances = new Map<ClientKey, bigint>();
  /** The bank's ledger of wallet-funding debits, and the record each wallet holds. */
  private ledgerTree!: MerkleTree;
  private debits = new Map<string, { record: DebitRecord; index: number }>();
  private debitOf = new Map<ActionId, string>();
  /** The bank's register of client passes. */
  private registerTree!: MerkleTree;
  private passes = new Map<ClientKey, { pass: ClientPass; index: number }>();
  /** The fund manager's rules. */
  private rulesTree!: MerkleTree;

  private constructor(
    readonly deployment: Deployment,
    readonly proofSystem: ProofSystem,
    private readonly pc: PublicClient,
  ) {}

  static async start(opts: { rpcUrl: string; proofSystem: 'ultrahonk' | 'dev' }): Promise<Demo> {
    const proofs = await createProofSystem(opts.proofSystem);
    const deployment = await deploySystem(opts.rpcUrl, { verifier: opts.proofSystem === 'dev' ? 'mock' : 'honk' });
    const demo = new Demo(deployment, proofs, publicClientFor(opts.rpcUrl));
    await demo.setUp();
    return demo;
  }

  async stop(): Promise<void> {
    await this.proofSystem.destroy();
  }

  // ── Chain access ───────────────────────────────────────────────────────

  private wallet(index: number): WalletClient {
    return walletFor(this.deployment.rpcUrl, testAccount(index));
  }

  private async write(index: number, functionName: string, args: unknown[]): Promise<WriteResult> {
    const account = testAccount(index);
    try {
      const { request } = await this.pc.simulateContract({
        address: this.deployment.contracts.ledger,
        abi: abi('WalletLedger'),
        functionName,
        args,
        account,
        chain: hardhat,
      } as never);
      const tx = await this.wallet(index).writeContract(request as never);
      const receipt = await this.pc.waitForTransactionReceipt({ hash: tx });
      if (receipt.status !== 'success') return { ok: false, error: 'reverted', args: [] };
      return { ok: true, tx };
    } catch (err) {
      const e = revertError(err);
      if (!e) throw err;
      return { ok: false, error: e.name, args: e.args };
    }
  }

  private async must(index: number, fn: string, args: unknown[]): Promise<Hex> {
    const r = await this.write(index, fn, args);
    if (!r.ok) throw new Error(`${fn} failed: ${r.error}`);
    return r.tx;
  }

  private read<T>(functionName: string, args: unknown[] = []): Promise<T> {
    return this.pc.readContract({ address: this.deployment.contracts.ledger, abi: abi('WalletLedger'), functionName, args } as never) as Promise<T>;
  }

  private async rpc(method: string, params: unknown[]) {
    await fetch(this.deployment.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  }

  /** Moves the chain clock forward to `t` (never back). */
  private async setTime(t: bigint): Promise<void> {
    const block = await this.pc.getBlock();
    if (t <= block.timestamp) return;
    await this.rpc('evm_setNextBlockTimestamp', [Number(t)]);
    await this.rpc('evm_mine', []);
  }

  // ── Set-up: wallets, the fund and its rules, the pass register ─────────

  private async setUp(): Promise<void> {
    const hash = this.proofSystem.poseidon2;
    await this.setTime(OPENING_AT);
    this.ledgerTree = await MerkleTree.create(hash, LEDGER_DEPTH);
    this.registerTree = await MerkleTree.create(hash, REGISTER_DEPTH);
    this.rulesTree = await MerkleTree.create(hash, RULES_DEPTH);

    const keys = Object.keys(CLIENTS) as ClientKey[];
    for (const key of keys) {
      this.balances.set(key, CLIENTS[key].balance);
      await this.must(ACCOUNT.bank, 'registerWallet', [walletId(key), testAccount(CLIENT_ACCOUNT[key]).address]);
    }

    // Kestrel's register of client passes: the result of onboarding, one leaf per client.
    for (const [i, key] of keys.entries()) {
      const c = CLIENTS[key];
      const pass: ClientPass = { salt: passSalt(key), wallet: walletId(key), clientType: c.clientType, country: c.country, expiry: c.passExpiry };
      this.passes.set(key, { pass, index: i });
      await this.registerTree.set(i, await passLeaf(hash, pass));
    }
    await this.must(ACCOUNT.bank, 'publishRegisterRoot', [fieldHex(this.registerTree.root)]);

    // Harbour's rules: one leaf per accepted (client type, country) pair.
    const fund = fundId('HARBOUR');
    await this.must(ACCOUNT.bank, 'registerFund', [fund, testAccount(ACCOUNT.fundManager).address, FUNDS.HARBOUR.unitPrice]);
    for (const [i, r] of HARBOUR_RULES.entries()) await this.rulesTree.set(i, await ruleLeaf(hash, fund, r.clientType, r.country));
    await this.must(ACCOUNT.fundManager, 'publishFundRules', [fund, fieldHex(this.rulesTree.root), rulesDocHash(HARBOUR_RULES_DOC)]);
  }

  // ── The actions ────────────────────────────────────────────────────────

  get nextAction(): ActionSpec | undefined {
    return ACTIONS[this.actions.length];
  }

  async runNext(): Promise<ActionResult> {
    const spec = this.nextAction;
    if (!spec) throw new RangeError('All five actions have run');
    await this.setTime(spec.at);
    const result = spec.kind === 'mint' ? await this.runMint(spec) : await this.runBuy(spec);
    this.actions.push(result);
    return result;
  }

  async runAll(): Promise<ActionResult[]> {
    while (this.nextAction) await this.runNext();
    return this.actions;
  }

  private base(spec: ActionSpec, events: TimelineEvent[]) {
    return {
      id: spec.id,
      kind: spec.kind,
      title: spec.title,
      summary: spec.summary,
      client: CLIENTS[spec.client].name,
      amount: fmt(spec.amount),
      events,
    };
  }

  // ── Proof 1, backed: a mint ────────────────────────────────────────────

  private async runMint(spec: ActionSpec): Promise<ActionResult> {
    const events: TimelineEvent[] = [];
    const hash = this.proofSystem.poseidon2;
    const key = spec.client;
    const c = CLIENTS[key];
    const who = c.short as Actor;
    const wallet = walletId(key);
    const at = Number(spec.at);

    // 1. Kestrel's core ledger takes the debit (or, for a reuse, nothing new happens).
    let debitRef: string;
    if (spec.reuseDebitOf) {
      debitRef = this.debitOf.get(spec.reuseDebitOf)!;
      events.push({
        at,
        actor: who,
        title: `Sends a second ${fmt(spec.amount)} mint on debit ${debitRef}`,
        detail: `No new debit was taken from ${c.short}’s account. The wallet reuses the record of the debit that already backed the first mint, as a duplicated instruction would.`,
        status: 'info',
      });
    } else {
      debitRef = spec.debitRef!;
      const before = this.balances.get(key)!;
      const record: DebitRecord = { salt: labelledSalt(`debit:${debitRef}`), account: c.account, wallet, amount: spec.amount, ref: debitRef };
      const index = this.ledgerTree.nextFree;
      await this.ledgerTree.set(index, await debitLeaf(hash, record));
      this.debits.set(debitRef, { record, index });
      this.balances.set(key, before - spec.amount);
      const tx = await this.must(ACCOUNT.bank, 'publishLedgerRoot', [fieldHex(this.ledgerTree.root)]);
      events.push({
        at,
        actor: 'Kestrel',
        title: `Debits ${fmt(spec.amount)} from ${c.short}’s ordinary account`,
        detail: `Core ledger entry ${debitRef}, earmarked for ${c.short}’s wallet. Kestrel adds it to its ledger of wallet-funding debits and publishes only the new root on chain: ${short(fieldHex(this.ledgerTree.root))}. The debit record goes to ${c.short}’s wallet.`,
        status: 'ok',
        tx,
      });
    }
    this.debitOf.set(spec.id, debitRef);
    const { record, index } = this.debits.get(debitRef)!;
    const nullifier = await debitNullifier(hash, record);
    const witness: MintWitness = { debit: record, debitWitness: this.ledgerTree.witness(index) };
    const pub = { ledgerRoot: this.ledgerTree.root, amount: spec.amount, wallet: idField(wallet), nullifier };

    const keptPrivate: KV[] = [
      { label: 'Client', value: c.name },
      { label: 'Ordinary account', value: c.account },
      { label: 'Account balance now', value: fmt(this.balances.get(key)!) },
      { label: 'Debit reference', value: debitRef },
    ];

    // 2. The wallet checks the statement locally, then proves it.
    if (!spec.reuseDebitOf) {
      await this.proofSystem.checkMint(witness, pub);
      events.push({
        at,
        actor: who,
        title: 'Wallet checks the debit before sending',
        detail: 'Runs the circuit on the debit record against the root Kestrel just published.',
        status: 'ok',
      });
    }
    const generated = await this.proofSystem.proveMint(witness, pub);
    const proofMeta = {
      bytes: (generated.proof.length - 2) / 2,
      provingMs: generated.provingMs,
      hash: keccak256(generated.proof),
      system: this.proofSystem.kind,
    };
    const kindLabel = this.proofSystem.kind === 'ultrahonk' ? 'UltraHonk' : 'Development';
    events.push(
      spec.reuseDebitOf
        ? {
            at,
            actor: who,
            title: 'Proves against the same debit',
            detail: `A genuine ${kindLabel} proof: the debit is still in Kestrel’s ledger root. But it carries the same one-time marker as the first mint: ${short(fieldHex(nullifier))}.`,
            status: 'info',
          }
        : {
            at,
            actor: who,
            title: 'Proves the mint is backed',
            detail: `${kindLabel} proof, ${proofMeta.bytes.toLocaleString('en-GB')} bytes, ${(generated.provingMs / 1000).toFixed(1)}s. The account, its balance and the debit reference stay with ${c.short} and Kestrel.`,
            status: 'ok',
          },
    );

    // 3. Submit to the wallet ledger.
    const submit = await this.write(CLIENT_ACCOUNT[key], 'mint', [spec.amount, fieldHex(nullifier), generated.proof]);
    const ledgerVersion = Number(await this.read<number>('ledgerVersion'));
    const ledgerSaw: KV[] = [
      { label: 'Wallet', value: short(wallet) },
      { label: 'Amount', value: fmt(spec.amount) },
      { label: 'Ledger root (Kestrel)', value: `v${ledgerVersion} · ${short(fieldHex(this.ledgerTree.root))}` },
      {
        label: 'One-time marker',
        value: `${short(fieldHex(nullifier))}${!submit.ok && submit.error === 'DebitAlreadyUsed' ? ' · already recorded' : ''}`,
      },
      {
        label: 'Proof',
        value: `${proofMeta.bytes.toLocaleString('en-GB')} bytes, ${submit.ok ? 'verified on chain' : 'not verified: refused before the verifier ran'}`,
      },
    ];

    const done = (outcome: Outcome, extra: Partial<ActionResult> = {}): ActionResult => ({
      ...this.base(spec, events),
      outcome,
      outcomeLabel: OUTCOME_LABEL[outcome],
      keptPrivate,
      ledgerSaw,
      ...extra,
    });

    if (!submit.ok) {
      events.push({
        at,
        actor: 'Ledger',
        title: `Refuses the mint: ${submit.error}`,
        detail:
          submit.error === 'DebitAlreadyUsed' ? 'That one-time marker was recorded by the first mint. One debit, one mint. Nothing is minted.' : submit.error,
        status: 'fail',
      });
      return done('refused-by-ledger', { reason: submit.error });
    }
    events.push({
      at,
      actor: 'Ledger',
      title: `Verifies and mints ${fmt(spec.amount)} of tokenised deposits`,
      detail: `Checks the proof against the ledger root Kestrel published, records the debit’s one-time marker and credits ${c.short}’s wallet.`,
      status: 'ok',
      tx: submit.tx,
    });
    return done('settled', { proof: proofMeta });
  }

  // ── Proof 2, allowed: a purchase ───────────────────────────────────────

  private async runBuy(spec: ActionSpec): Promise<ActionResult> {
    const events: TimelineEvent[] = [];
    const key = spec.client;
    const c = CLIENTS[key];
    const who = c.short as Actor;
    const fundKey = spec.fund as FundKey;
    const fund = FUNDS[fundKey];
    const fid = fundId(fundKey);
    const wallet = walletId(key);
    const at = Number(spec.at);
    const { pass, index } = this.passes.get(key)!;

    const match = HARBOUR_RULES.findIndex((r) => r.clientType === pass.clientType && r.country === pass.country);
    const ruleIndex = Math.max(0, match);
    const witness: BuyWitness = { pass, passWitness: this.registerTree.witness(index), ruleIndex, rulePath: this.rulesTree.witness(ruleIndex).path };
    const pub = { registerRoot: this.registerTree.root, rulesRoot: this.rulesTree.root, fund: idField(fid), wallet: idField(wallet), now: spec.at };

    const expired = spec.at > pass.expiry;
    const keptPrivate: KV[] = [
      { label: 'Client', value: c.name },
      { label: 'Client type', value: clientTypeLabel(pass.clientType) },
      { label: 'Country', value: countryLabel(pass.country) },
      { label: 'Pass expiry', value: `${day(pass.expiry)}${expired ? ' (expired)' : ''}` },
    ];
    const done = (outcome: Outcome, extra: Partial<ActionResult> = {}): ActionResult => ({
      ...this.base(spec, events),
      outcome,
      outcomeLabel: OUTCOME_LABEL[outcome],
      keptPrivate,
      ...extra,
    });

    // 1. The wallet runs the eligibility circuit on its own pass before sending anything.
    try {
      await this.proofSystem.checkBuy(witness, pub);
    } catch (err) {
      if (!(err instanceof UnprovableStatementError)) throw err;
      events.push({
        at,
        actor: who,
        title: `Asks to buy ${fmt(spec.amount)} of ${fund.short} units`,
        detail: 'Before anything goes on chain, the wallet runs the eligibility circuit on its own pass and the fund’s published rules.',
        status: 'info',
      });
      const why: Record<string, string> = {
        'pass expired': `${c.short}’s pass ran out on ${day(pass.expiry)} and Kestrel has not renewed it.`,
        'not allowed by fund rules': `${c.short}’s pass is in date, but it records a ${clientTypeLabel(pass.clientType).toLowerCase()}. ${fund.short}’s rules take professional clients and eligible counterparties.`,
      };
      events.push({
        at,
        actor: who,
        title: 'The check fails: no proof can exist',
        detail: `The circuit stops at “${err.reason}”. ${why[err.reason] ?? 'The statement does not hold.'} Nothing is sent and nothing moves.`,
        status: 'fail',
      });
      return done('held-at-wallet', { reason: err.reason });
    }
    events.push({
      at,
      actor: who,
      title: `Wallet checks its pass against ${fund.short}’s rules`,
      detail: `Runs the circuit on its pass from Kestrel and the rules ${fund.manager} published, before sending anything.`,
      status: 'ok',
    });

    // 2. Prove.
    const generated = await this.proofSystem.proveBuy(witness, pub);
    const proofMeta = {
      bytes: (generated.proof.length - 2) / 2,
      provingMs: generated.provingMs,
      hash: keccak256(generated.proof),
      system: this.proofSystem.kind,
    };
    events.push({
      at,
      actor: who,
      title: 'Proves it is allowed to buy',
      detail: `${this.proofSystem.kind === 'ultrahonk' ? 'UltraHonk' : 'Development'} proof, ${proofMeta.bytes.toLocaleString('en-GB')} bytes, ${(generated.provingMs / 1000).toFixed(1)}s. Who ${c.short} is, its client type and its country stay in the wallet.`,
      status: 'ok',
    });

    // 3. Submit: the ledger verifies, then moves tokens and units together.
    const submit = await this.write(CLIENT_ACCOUNT[key], 'buy', [fid, spec.amount, spec.at, generated.proof]);
    const f = await this.read<{ rulesVersion: number }>('fundOf', [fid]);
    const registerVersion = Number(await this.read<number>('registerVersion'));
    const units = (spec.amount * 100n) / fund.unitPrice;
    const ledgerSaw: KV[] = [
      { label: 'Wallet', value: short(wallet) },
      { label: 'Fund', value: `${fund.short} · ${short(fid)}` },
      { label: 'Amount', value: fmt(spec.amount) },
      { label: 'Pass register root (Kestrel)', value: `v${registerVersion} · ${short(fieldHex(this.registerTree.root))}` },
      { label: `Rules root (${fund.short})`, value: `v${f.rulesVersion} · ${short(fieldHex(this.rulesTree.root))}` },
      { label: 'Proof time', value: when(spec.at) },
      { label: 'Proof', value: `${proofMeta.bytes.toLocaleString('en-GB')} bytes, ${submit.ok ? 'verified on chain' : 'rejected'}` },
    ];
    if (!submit.ok) {
      events.push({ at, actor: 'Ledger', title: `Refuses the purchase: ${submit.error}`, detail: submit.error, status: 'fail' });
      return done('refused-by-ledger', { reason: submit.error, ledgerSaw });
    }
    events.push({
      at,
      actor: 'Ledger',
      title: `Verifies and settles: ${fmt(spec.amount)} of tokens for ${fmtUnits(units)} units`,
      detail: `Checks the proof against Kestrel’s live pass register and ${fund.short}’s rules, then moves ${fmt(spec.amount)} of tokens to ${fund.short} and ${fmtUnits(units)} units to ${c.short} in one transaction.`,
      status: 'ok',
      tx: submit.tx,
    });
    return done('settled', { ledgerSaw, proof: proofMeta });
  }

  // ── Anyone with ledger access can replay every proof ───────────────────

  private async verifyOnChain(which: 'mint' | 'buy', proof: Hex, inputs: Hex[]): Promise<boolean> {
    const honk = this.deployment.verifierKind === 'honk';
    return (await this.pc.readContract({
      address: which === 'mint' ? this.deployment.contracts.mintVerifier : this.deployment.contracts.buyVerifier,
      abi: abi(honk ? (which === 'mint' ? 'MintHonkVerifier' : 'BuyHonkVerifier') : 'MockVerifier'),
      functionName: 'verify',
      args: [proof, inputs],
    })) as boolean;
  }

  private async proofFromTx(txHash: Hex, argIndex: number): Promise<Hex> {
    const tx = await this.pc.getTransaction({ hash: txHash });
    const decoded = decodeFunctionData({ abi: abi('WalletLedger'), data: tx.input });
    return (decoded.args as unknown[])[argIndex] as Hex;
  }

  async audit(): Promise<AuditResult[]> {
    const address = this.deployment.contracts.ledger;
    const events = async (eventName: string) =>
      (await this.pc.getContractEvents({ address, abi: abi('WalletLedger'), eventName, fromBlock: 0n } as never)) as unknown as {
        args: Record<string, unknown>;
        transactionHash: Hex;
      }[];
    const minted = await events('Minted');
    const bought = await events('Bought');
    const ledgerRoots = await events('LedgerRootPublished');
    const registerRoots = await events('RegisterRootPublished');
    const ruleRoots = await events('FundRulesPublished');
    const out: AuditResult[] = [];
    const walletLabel = (w: Hex) => `wallet ${short(w)}`;

    // Every token in issue is backed by a recorded mint.
    const totalMinted = await this.read<bigint>('totalMinted');
    let inIssue = 0n;
    for (const key of Object.keys(CLIENTS) as ClientKey[]) inIssue += await this.read<bigint>('tokensOf', [walletId(key)]);
    for (const k of Object.keys(FUNDS) as FundKey[]) inIssue += await this.read<bigint>('fundTokens', [fundId(k)]);
    let sumOfMints = 0n;
    for (const m of minted) sumOfMints += m.args.amount as bigint;
    const chainTime = Number((await this.pc.getBlock()).timestamp);

    const mintCount = Number(await this.read<bigint>('mintCount'));
    for (let i = 0; i < mintCount; i++) {
      const m = await this.read<{ wallet: Hex; amount: bigint; nullifier: Hex; ledgerRoot: Hex; ledgerVersion: number; at: bigint; proofHash: Hex }>('mintAt', [
        BigInt(i),
      ]);
      const log = minted.find((e) => Number(e.args.index) === i)!;
      const proof = await this.proofFromTx(log.transactionHash, 2);
      const inputs = await this.read<Hex[]>('mintInputsOf', [BigInt(i)]);
      const published = ledgerRoots.find((e) => Number(e.args.version) === m.ledgerVersion);
      const checks: AuditCheck[] = [
        { label: 'Proof in the transaction matches the recorded hash', ok: keccak256(proof) === m.proofHash, detail: short(m.proofHash) },
        {
          label: 'Proof re-verifies against the recorded public inputs',
          ok: await this.verifyOnChain('mint', proof, inputs),
          detail: `${inputs.length} public inputs, mint verifier ${short(this.deployment.contracts.mintVerifier)}`,
        },
        { label: `Ledger root was Kestrel’s published version ${m.ledgerVersion}`, ok: published?.args.root === m.ledgerRoot, detail: short(m.ledgerRoot) },
        {
          label: 'Its one-time marker is recorded, so the debit cannot back another mint',
          ok: await this.read<boolean>('spent', [m.nullifier]),
          detail: short(m.nullifier),
        },
      ];
      out.push({
        kind: 'mint',
        title: `Mint ${i + 1} · ${fmt(m.amount)} · ${walletLabel(m.wallet)}`,
        at: Number(m.at),
        checks,
        ok: checks.every((c) => c.ok),
        notVisible: ['Which account was debited', 'Its balance', 'The debit reference', 'Who the client is'],
      });
    }

    const buyCount = Number(await this.read<bigint>('buyCount'));
    for (let i = 0; i < buyCount; i++) {
      const b = await this.read<{
        wallet: Hex;
        fund: Hex;
        amount: bigint;
        units: bigint;
        registerRoot: Hex;
        registerVersion: number;
        rulesRoot: Hex;
        rulesVersion: number;
        at: bigint;
        proofHash: Hex;
      }>('buyAt', [BigInt(i)]);
      const log = bought.find((e) => Number(e.args.index) === i)!;
      const proof = await this.proofFromTx(log.transactionHash, 3);
      const inputs = await this.read<Hex[]>('buyInputsOf', [BigInt(i)]);
      const reg = registerRoots.find((e) => Number(e.args.version) === b.registerVersion);
      const rules = ruleRoots.find((e) => e.args.fund === b.fund && Number(e.args.version) === b.rulesVersion);
      const fundKey = (Object.keys(FUNDS) as FundKey[]).find((k) => fundId(k) === b.fund)!;
      const checks: AuditCheck[] = [
        { label: 'Proof in the transaction matches the recorded hash', ok: keccak256(proof) === b.proofHash, detail: short(b.proofHash) },
        {
          label: 'Proof re-verifies against the recorded public inputs',
          ok: await this.verifyOnChain('buy', proof, inputs),
          detail: `${inputs.length} public inputs, buy verifier ${short(this.deployment.contracts.buyVerifier)}`,
        },
        { label: `Pass register root was Kestrel’s version ${b.registerVersion}`, ok: reg?.args.root === b.registerRoot, detail: short(b.registerRoot) },
        {
          label: `Rules root was ${FUNDS[fundKey].short}’s version ${b.rulesVersion}, and matches its rules document`,
          ok: rules?.args.root === b.rulesRoot && rules?.args.docHash === rulesDocHash(HARBOUR_RULES_DOC) && fieldHex(this.rulesTree.root) === b.rulesRoot,
          detail: `document hash ${short(rulesDocHash(HARBOUR_RULES_DOC))}`,
        },
      ];
      out.push({
        kind: 'buy',
        title: `Purchase ${i + 1} · ${fmt(b.amount)} for ${fmtUnits(b.units)} ${FUNDS[fundKey].short} units · ${walletLabel(b.wallet)}`,
        at: Number(b.at),
        checks,
        ok: checks.every((c) => c.ok),
        notVisible: ['Who the client is', 'Its client type', 'Its country', 'When its pass expires'],
      });
    }

    const supplyChecks: AuditCheck[] = [
      {
        label: 'Tokens in issue equal the sum of the proved mints',
        ok: inIssue === totalMinted && sumOfMints === totalMinted,
        detail: `${fmt(inIssue)} in wallets and funds · ${fmt(sumOfMints)} minted with a proof`,
      },
    ];
    out.unshift({
      kind: 'supply',
      title: 'Every token in issue is backed',
      at: chainTime,
      checks: supplyChecks,
      ok: supplyChecks.every((c) => c.ok),
      notVisible: ['Which accounts funded the wallets'],
    });
    return out;
  }

  // ── State for the UI ───────────────────────────────────────────────────

  async state(): Promise<DemoState> {
    const fid = fundId('HARBOUR');
    const clients = [];
    for (const key of Object.keys(CLIENTS) as ClientKey[]) {
      const c = CLIENTS[key];
      const w = walletId(key);
      const tokens = await this.read<bigint>('tokensOf', [w]);
      const units = await this.read<bigint>('unitsOf', [fid, w]);
      clients.push({
        key,
        name: c.name,
        wallet: w,
        account: c.account,
        balance: fmt(this.balances.get(key)!),
        tokens: fmt(tokens),
        units: fmtUnits(units),
        pass: `${clientTypeLabel(c.clientType)}, ${countryLabel(c.country)}, valid to ${day(c.passExpiry)}`,
      });
    }
    const f = await this.read<{ rulesRoot: Hex; docHash: Hex; rulesVersion: number }>('fundOf', [fid]);
    const totalMinted = await this.read<bigint>('totalMinted');
    let inIssue = await this.read<bigint>('fundTokens', [fid]);
    for (const key of Object.keys(CLIENTS) as ClientKey[]) inIssue += await this.read<bigint>('tokensOf', [walletId(key)]);
    return {
      proofSystem: this.proofSystem.kind,
      deployment: this.deployment,
      day: DAY_LABEL,
      bank: {
        name: BANK.name,
        role: BANK.role,
        ledgerVersion: Number(await this.read<number>('ledgerVersion')),
        ledgerRoot: await this.read<Hex>('ledgerRoot'),
        registerVersion: Number(await this.read<number>('registerVersion')),
        registerRoot: await this.read<Hex>('registerRoot'),
      },
      clients,
      fund: {
        name: FUNDS.HARBOUR.name,
        manager: FUNDS.HARBOUR.manager,
        id: fid,
        rulesVersion: Number(f.rulesVersion),
        rulesRoot: f.rulesRoot,
        docHash: f.docHash,
        rules: 'Professional clients and eligible counterparties, in the United Kingdom and Ireland',
        received: fmt(await this.read<bigint>('fundTokens', [fid])),
      },
      ledger: {
        mints: Number(await this.read<bigint>('mintCount')),
        buys: Number(await this.read<bigint>('buyCount')),
        totalMinted: fmt(totalMinted),
        inIssue: fmt(inIssue),
      },
      actions: this.actions,
      next: this.nextAction?.id ?? null,
      chainTime: Number((await this.pc.getBlock()).timestamp),
    };
  }
}
