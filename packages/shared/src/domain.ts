import canonicalize from 'canonicalize';
import { keccak256, toBytes, type Hex } from 'viem';
import { CLIENT_TYPE_LABEL, COUNTRY_LABEL } from './constants';
import { textField, toField } from './fields';
import type { Poseidon2 } from './hash';

// ── Identifiers ──────────────────────────────────────────────────────────

/** On-chain identifier of a client's wallet (bytes32). A pseudonym: no name or account number in it. */
export function walletId(key: string): Hex {
  return keccak256(toBytes(`wallet:${key}`));
}

/** On-chain identifier of a tokenised fund (bytes32). */
export function fundId(key: string): Hex {
  return keccak256(toBytes(`fund:${key}`));
}

/** bytes32 -> field element, as the contract reduces it. */
export function idField(id: Hex): bigint {
  return toField(id);
}

// ── Proof 1, backed: the bank's ledger of wallet-funding debits ──────────

/**
 * One debit the bank's core ledger takes from a client's ordinary account to
 * fund its wallet. The bank keeps the record and gives it to the client's
 * wallet; only a Merkle root of all such debits is published on chain.
 */
export interface DebitRecord {
  salt: bigint;
  /** The ordinary account debited. Never leaves the bank and the client. */
  account: string;
  /** The wallet the money is earmarked for. */
  wallet: Hex;
  /** Pence. */
  amount: bigint;
  /** The bank's own reference for the debit. */
  ref: string;
}

/** Must match `debit_leaf` in the mint_backing circuit. */
export function debitLeaf(hash: Poseidon2, d: DebitRecord): Promise<bigint> {
  return hash([d.salt, textField(d.account), idField(d.wallet), d.amount, textField(d.ref)]);
}

/** Domain tag of the one-time marker. Must match the circuit. */
export const NULLIFIER_TAG = 1n;

/**
 * The debit's one-time marker. Public on chain, but without the salt it cannot
 * be linked to the debit, the account or the client. The contract records it,
 * so one debit can back one mint only. Must match `nullifier_of` in the circuit.
 */
export function debitNullifier(hash: Poseidon2, d: DebitRecord): Promise<bigint> {
  return hash([d.salt, textField(d.ref), NULLIFIER_TAG]);
}

// ── Proof 2, allowed: the bank's register of client passes ───────────────

/**
 * A client pass, issued by the bank when it onboards a client: the result of
 * its checks, not the client file. The bank publishes the Merkle root of the
 * live passes; a revoked pass is simply left out of the next root.
 */
export interface ClientPass {
  salt: bigint;
  wallet: Hex;
  clientType: number;
  /** ISO 3166-1 numeric. */
  country: number;
  /** Unix seconds. */
  expiry: bigint;
}

/** Must match `pass_leaf` in the buy_eligibility circuit. */
export function passLeaf(hash: Poseidon2, p: ClientPass): Promise<bigint> {
  return hash([p.salt, idField(p.wallet), BigInt(p.clientType), BigInt(p.country), p.expiry]);
}

// ── Proof 2, allowed: a fund's published rules ───────────────────────────

/** One (client type, country) pair a fund accepts. Must match `rule_leaf` in the circuit. */
export function ruleLeaf(hash: Poseidon2, fund: Hex, clientType: number, country: number): Promise<bigint> {
  return hash([idField(fund), BigInt(clientType), BigInt(country)]);
}

export interface FundRulesDocument {
  schema: 'pwe/fund-rules/v1';
  status: 'illustrative';
  fund: string;
  version: number;
  effectiveFrom: string;
  /** Who may buy units. Every (client type, country) pair becomes one leaf. */
  allowed: { clientTypes: string[]; countries: string[] };
}

/** RFC 8785 canonical form, hashed. Only this hash and the rules root go on chain. */
export function rulesDocHash(doc: FundRulesDocument): Hex {
  const out = canonicalize(doc);
  if (out === undefined) throw new Error('Fund rules could not be canonicalised');
  return keccak256(toBytes(out));
}

// ── Plain-language checks (mirror the circuits, for explanations) ────────

export type EligibilityProblem = 'pass expired' | 'not allowed by fund rules';

/** The first rule a purchase breaks, in the circuit's order, or null if allowed. */
export function eligibilityProblem(args: { pass: ClientPass; allowed: { clientType: number; country: number }[]; now: bigint }): EligibilityProblem | null {
  const { pass, allowed, now } = args;
  if (now > pass.expiry) return 'pass expired';
  if (!allowed.some((a) => a.clientType === pass.clientType && a.country === pass.country)) return 'not allowed by fund rules';
  return null;
}

export function clientTypeLabel(t: number): string {
  return CLIENT_TYPE_LABEL[t] ?? `type ${t}`;
}

export function countryLabel(c: number): string {
  return COUNTRY_LABEL[c] ?? `country ${c}`;
}
