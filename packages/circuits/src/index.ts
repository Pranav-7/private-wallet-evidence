import { Barretenberg, UltraHonkBackend } from '@aztec/bb.js';
import { Noir, type CompiledCircuit, type InputMap } from '@noir-lang/noir_js';
import { readFileSync } from 'node:fs';
import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, type Hex } from 'viem';
import { bytesToField, fieldHex, fieldToBytes, textField, type ClientPass, type DebitRecord, type MembershipWitness, type Poseidon2 } from '@pwe/shared';

export type CircuitName = 'mint_backing' | 'buy_eligibility';

// ── Proof 1, backed ──────────────────────────────────────────────────────

/** Public inputs of mint_backing, in the order the circuit (and WalletLedger.mintInputs) declare them. */
export interface MintPublicInputs {
  ledgerRoot: bigint;
  /** Pence. */
  amount: bigint;
  /** Field form of the wallet id. */
  wallet: bigint;
  nullifier: bigint;
}

/** What only the bank and the client's wallet know. */
export interface MintWitness {
  debit: DebitRecord;
  debitWitness: MembershipWitness;
}

export function mintPublicInputsOf(pub: MintPublicInputs): Hex[] {
  return [pub.ledgerRoot, pub.amount, pub.wallet, pub.nullifier].map(fieldHex);
}

export function mintInputMap(w: MintWitness, pub: MintPublicInputs): InputMap {
  return {
    salt: fieldHex(w.debit.salt),
    account: fieldHex(textField(w.debit.account)),
    debit_ref: fieldHex(textField(w.debit.ref)),
    debit_amount: w.debit.amount.toString(),
    debit_index: fieldHex(BigInt(w.debitWitness.leafIndex)),
    debit_path: w.debitWitness.path.map(fieldHex),
    ledger_root: fieldHex(pub.ledgerRoot),
    amount: pub.amount.toString(),
    wallet: fieldHex(pub.wallet),
    nullifier: fieldHex(pub.nullifier),
  };
}

// ── Proof 2, allowed ─────────────────────────────────────────────────────

/** Public inputs of buy_eligibility, in the order the circuit (and WalletLedger.buyInputs) declare them. */
export interface BuyPublicInputs {
  registerRoot: bigint;
  rulesRoot: bigint;
  /** Field forms of the fund id and the wallet id. */
  fund: bigint;
  wallet: bigint;
  /** The proof time (WalletLedger checks it is recent). */
  now: bigint;
}

/** What only the client's wallet knows. */
export interface BuyWitness {
  pass: ClientPass;
  passWitness: MembershipWitness;
  /** Where the client's (type, country) pair sits in the fund's rules. When there is no such pair, any slot: the circuit then fails. */
  ruleIndex: number;
  rulePath: bigint[];
}

export function buyPublicInputsOf(pub: BuyPublicInputs): Hex[] {
  return [pub.registerRoot, pub.rulesRoot, pub.fund, pub.wallet, pub.now].map(fieldHex);
}

export function buyInputMap(w: BuyWitness, pub: BuyPublicInputs): InputMap {
  return {
    pass_salt: fieldHex(w.pass.salt),
    client_type: fieldHex(BigInt(w.pass.clientType)),
    country: fieldHex(BigInt(w.pass.country)),
    expiry: w.pass.expiry.toString(),
    pass_index: fieldHex(BigInt(w.passWitness.leafIndex)),
    pass_path: w.passWitness.path.map(fieldHex),
    rule_index: fieldHex(BigInt(w.ruleIndex)),
    rule_path: w.rulePath.map(fieldHex),
    register_root: fieldHex(pub.registerRoot),
    rules_root: fieldHex(pub.rulesRoot),
    fund: fieldHex(pub.fund),
    wallet: fieldHex(pub.wallet),
    now: pub.now.toString(),
  };
}

// ── Shared machinery ─────────────────────────────────────────────────────

export interface GeneratedProof {
  proof: Hex;
  publicInputs: Hex[];
  provingMs: number;
}

/** The statement is false for these inputs, so no proof can exist. `reason` is the failing assertion. */
export class UnprovableStatementError extends Error {
  constructor(readonly reason: string) {
    super(`Cannot construct proof: ${reason}`);
    this.name = 'UnprovableStatementError';
  }
}

export const CIRCUIT_ASSERTIONS = [
  'debit not in ledger root',
  'amount differs from debit',
  'wrong one-time marker',
  'empty mint',
  'pass not in live register',
  'pass expired',
  'not allowed by fund rules',
  'empty purchase',
] as const;

export function loadCircuit(name: CircuitName): CompiledCircuit {
  return JSON.parse(readFileSync(new URL(`../target/${name}.json`, import.meta.url), 'utf8')) as CompiledCircuit;
}

export function poseidon2From(bb: Barretenberg): Poseidon2 {
  return async (inputs) => {
    const { hash } = await bb.poseidon2Hash({ inputs: inputs.map(fieldToBytes) });
    return bytesToField(hash);
  };
}

function extractAssertion(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return CIRCUIT_ASSERTIONS.find((k) => text.includes(k)) ?? text.split('\n')[0];
}

/** Executes one circuit and produces UltraHonk proofs for its EVM verifier (keccak transcript). */
export class CircuitProver {
  private constructor(
    readonly name: CircuitName,
    private readonly noir: Noir,
    private readonly backend: UltraHonkBackend,
  ) {}

  static create(name: CircuitName, bb: Barretenberg): CircuitProver {
    const circuit = loadCircuit(name);
    return new CircuitProver(name, new Noir(circuit), new UltraHonkBackend(circuit.bytecode, bb));
  }

  /** Runs every constraint. Throws UnprovableStatementError if any fails. */
  async witness(inputs: InputMap): Promise<Uint8Array> {
    try {
      const { witness } = await this.noir.execute(inputs);
      return witness;
    } catch (err) {
      throw new UnprovableStatementError(extractAssertion(err));
    }
  }

  async prove(inputs: InputMap): Promise<GeneratedProof> {
    const witness = await this.witness(inputs);
    const started = performance.now();
    const { proof, publicInputs } = await this.backend.generateProof(witness, { verifierTarget: 'evm' });
    return { proof: bytesToHex(proof), publicInputs: publicInputs as Hex[], provingMs: Math.round(performance.now() - started) };
  }

  verify(p: { proof: Hex; publicInputs: Hex[] }): Promise<boolean> {
    return this.backend.verifyProof({ proof: hexToBytes(p.proof), publicInputs: p.publicInputs }, { verifierTarget: 'evm' });
  }
}

/** How a client's wallet produces the proofs it attaches to a mint or a purchase. */
export interface ProofSystem {
  readonly kind: 'ultrahonk' | 'dev';
  readonly poseidon2: Poseidon2;
  /** Executes the circuit only (no proof). Used for the wallet's own check before it sends anything. */
  checkMint(w: MintWitness, pub: MintPublicInputs): Promise<void>;
  proveMint(w: MintWitness, pub: MintPublicInputs): Promise<GeneratedProof>;
  checkBuy(w: BuyWitness, pub: BuyPublicInputs): Promise<void>;
  proveBuy(w: BuyWitness, pub: BuyPublicInputs): Promise<GeneratedProof>;
  verify(circuit: CircuitName, p: { proof: Hex; publicInputs: Hex[] }): Promise<boolean>;
  destroy(): Promise<void>;
}

/** The stand-in proof MockVerifier accepts: abi.encode(keccak256(abi.encode(publicInputs))). */
export function devProof(publicInputs: Hex[]): Hex {
  return encodeAbiParameters([{ type: 'bytes32' }], [keccak256(encodeAbiParameters([{ type: 'bytes32[]' }], [publicInputs]))]);
}

class Provers {
  readonly mint: CircuitProver;
  readonly buy: CircuitProver;
  readonly poseidon2: Poseidon2;
  constructor(readonly bb: Barretenberg) {
    this.mint = CircuitProver.create('mint_backing', bb);
    this.buy = CircuitProver.create('buy_eligibility', bb);
    this.poseidon2 = poseidon2From(bb);
  }
}

/** Real zero-knowledge proofs (UltraHonk over BN254), verified on chain by the generated verifiers. */
export class UltraHonkProofSystem implements ProofSystem {
  readonly kind = 'ultrahonk' as const;
  readonly poseidon2: Poseidon2;
  private constructor(private readonly p: Provers) {
    this.poseidon2 = p.poseidon2;
  }

  static async create(): Promise<UltraHonkProofSystem> {
    return new UltraHonkProofSystem(new Provers(await Barretenberg.new()));
  }

  async checkMint(w: MintWitness, pub: MintPublicInputs) {
    await this.p.mint.witness(mintInputMap(w, pub));
  }
  proveMint(w: MintWitness, pub: MintPublicInputs) {
    return this.p.mint.prove(mintInputMap(w, pub));
  }
  async checkBuy(w: BuyWitness, pub: BuyPublicInputs) {
    await this.p.buy.witness(buyInputMap(w, pub));
  }
  proveBuy(w: BuyWitness, pub: BuyPublicInputs) {
    return this.p.buy.prove(buyInputMap(w, pub));
  }
  verify(circuit: CircuitName, proof: { proof: Hex; publicInputs: Hex[] }) {
    return (circuit === 'mint_backing' ? this.p.mint : this.p.buy).verify(proof);
  }
  destroy() {
    return this.p.bb.destroy();
  }
}

/**
 * Development proof system for machines without the public trusted setup, and
 * for fast test runs. It still executes the circuits, so every constraint is
 * enforced exactly as with real proofs; only the succinct proof is replaced by
 * a commitment that MockVerifier accepts. Selected explicitly with
 * --dev-proofs; the UI labels it on screen.
 */
export class DevProofSystem implements ProofSystem {
  readonly kind = 'dev' as const;
  readonly poseidon2: Poseidon2;
  private constructor(private readonly p: Provers) {
    this.poseidon2 = p.poseidon2;
  }

  static async create(): Promise<DevProofSystem> {
    return new DevProofSystem(new Provers(await Barretenberg.new({ skipSrsInit: true })));
  }

  private async fake(run: () => Promise<unknown>, publicInputs: Hex[]): Promise<GeneratedProof> {
    const started = performance.now();
    await run();
    return { proof: devProof(publicInputs), publicInputs, provingMs: Math.round(performance.now() - started) };
  }

  async checkMint(w: MintWitness, pub: MintPublicInputs) {
    await this.p.mint.witness(mintInputMap(w, pub));
  }
  proveMint(w: MintWitness, pub: MintPublicInputs) {
    return this.fake(() => this.checkMint(w, pub), mintPublicInputsOf(pub));
  }
  async checkBuy(w: BuyWitness, pub: BuyPublicInputs) {
    await this.p.buy.witness(buyInputMap(w, pub));
  }
  proveBuy(w: BuyWitness, pub: BuyPublicInputs) {
    return this.fake(() => this.checkBuy(w, pub), buyPublicInputsOf(pub));
  }
  async verify(_circuit: CircuitName, p: { proof: Hex; publicInputs: Hex[] }): Promise<boolean> {
    return p.proof.toLowerCase() === devProof(p.publicInputs).toLowerCase();
  }
  destroy() {
    return this.p.bb.destroy();
  }
}

export async function createProofSystem(kind: 'ultrahonk' | 'dev'): Promise<ProofSystem> {
  return kind === 'dev' ? DevProofSystem.create() : UltraHonkProofSystem.create();
}
