import { CLIENT_TYPE, COUNTRY } from './constants';
import { labelledSalt } from './fields';
import type { FundRulesDocument } from './domain';

/**
 * Everything in this file is fictional: the bank, the clients, the fund, the
 * accounts, the amounts and the dates. Nothing here describes any real firm's
 * systems or arrangements.
 */

const utc = (y: number, mo: number, d: number, h: number, mi = 0) => BigInt(Date.UTC(y, mo - 1, d, h, mi) / 1000);

// ── The bank and its clients ─────────────────────────────────────────────

export const BANK = {
  name: 'Kestrel Bank',
  role: 'Issues the tokenised deposits and runs the wallet. Keeps the core ledger and onboards clients.',
} as const;

export type ClientKey = 'FENWICK' | 'ASHBY' | 'MARLOW';

export interface ClientSpec {
  name: string;
  short: string;
  /** The ordinary account at the bank (off chain). */
  account: string;
  /** Opening balance of that account, in pence (off chain). */
  balance: bigint;
  /** What the bank's onboarding recorded. */
  clientType: number;
  country: number;
  passExpiry: bigint;
}

export const CLIENTS: Record<ClientKey, ClientSpec> = {
  FENWICK: {
    name: 'Fenwick Foods Ltd',
    short: 'Fenwick',
    account: 'KB-OPS-40417',
    balance: 12_000_000_00n,
    clientType: CLIENT_TYPE.PROFESSIONAL,
    country: COUNTRY.GB,
    passExpiry: utc(2028, 1, 31, 23, 59),
  },
  ASHBY: {
    name: 'Ashby Haulage Ltd',
    short: 'Ashby',
    account: 'KB-OPS-52230',
    balance: 3_000_000_00n,
    clientType: CLIENT_TYPE.PROFESSIONAL,
    country: COUNTRY.GB,
    passExpiry: utc(2027, 3, 31, 23, 59),
  },
  MARLOW: {
    name: 'Marlow Crafts Ltd',
    short: 'Marlow',
    account: 'KB-OPS-61108',
    balance: 900_000_00n,
    clientType: CLIENT_TYPE.RETAIL,
    country: COUNTRY.GB,
    passExpiry: utc(2028, 6, 30, 23, 59),
  },
};

export const passSalt = (key: ClientKey) => labelledSalt(`pass:${key}`);

// ── The fund ─────────────────────────────────────────────────────────────

export type FundKey = 'HARBOUR';

export const FUNDS: Record<FundKey, { name: string; short: string; manager: string; unitPrice: bigint }> = {
  HARBOUR: {
    name: 'Harbour Sterling Liquidity Fund',
    short: 'Harbour',
    manager: 'Harbour Fund Managers',
    /** Pence per unit (a constant-price money market fund). */
    unitPrice: 100n,
  },
};

/** The fund's published rules. Only their root and this document's hash go on chain. */
export const HARBOUR_RULES_DOC: FundRulesDocument = {
  schema: 'pwe/fund-rules/v1',
  status: 'illustrative',
  fund: 'Harbour Sterling Liquidity Fund (fictional)',
  version: 1,
  effectiveFrom: '2027-04-01',
  allowed: { clientTypes: ['Professional client', 'Eligible counterparty'], countries: ['United Kingdom', 'Ireland'] },
};

export const HARBOUR_RULES: { clientType: number; country: number }[] = [
  { clientType: CLIENT_TYPE.PROFESSIONAL, country: COUNTRY.GB },
  { clientType: CLIENT_TYPE.PROFESSIONAL, country: COUNTRY.IE },
  { clientType: CLIENT_TYPE.ELIGIBLE_COUNTERPARTY, country: COUNTRY.GB },
  { clientType: CLIENT_TYPE.ELIGIBLE_COUNTERPARTY, country: COUNTRY.IE },
];

// ── The five wallet actions ──────────────────────────────────────────────

export type ActionId = 'a1' | 'a2' | 'a3' | 'a4' | 'a5';

export type Outcome = 'settled' | 'held-at-wallet' | 'refused-by-ledger';

export interface ActionSpec {
  id: ActionId;
  kind: 'mint' | 'buy';
  /** Shown as the step title. */
  title: string;
  /** Short line for the list. */
  summary: string;
  client: ClientKey;
  /** Pence. */
  amount: bigint;
  /** Chain time of the action. */
  at: bigint;
  /** Mint: the bank's reference for the funding debit. */
  debitRef?: string;
  /** Mint: use the debit of an earlier mint again instead of a new one. */
  reuseDebitOf?: ActionId;
  /** Buy: which fund. */
  fund?: FundKey;
  expected: Outcome;
  expectedReason?: string;
}

export const DAY_LABEL = 'Tuesday 4 May 2027';

export const ACTIONS: ActionSpec[] = [
  {
    id: 'a1',
    kind: 'mint',
    title: 'Money moves into the wallet',
    summary: 'Fenwick moves £5m from its ordinary account into its wallet as tokenised deposits',
    client: 'FENWICK',
    amount: 5_000_000_00n,
    at: utc(2027, 5, 4, 9, 0),
    debitRef: 'KB-DEB-0001',
    expected: 'settled',
  },
  {
    id: 'a2',
    kind: 'buy',
    title: 'Fund units bought',
    summary: 'Fenwick buys £2m of Harbour Sterling Liquidity Fund units with its tokens',
    client: 'FENWICK',
    amount: 2_000_000_00n,
    at: utc(2027, 5, 4, 9, 30),
    fund: 'HARBOUR',
    expected: 'settled',
  },
  {
    id: 'a3',
    kind: 'mint',
    title: 'The same debit used twice',
    summary: 'A second £5m mint is sent on the debit that already backed the first',
    client: 'FENWICK',
    amount: 5_000_000_00n,
    at: utc(2027, 5, 4, 10, 0),
    reuseDebitOf: 'a1',
    expected: 'refused-by-ledger',
    expectedReason: 'DebitAlreadyUsed',
  },
  {
    id: 'a4',
    kind: 'buy',
    title: 'A pass out of date',
    summary: 'Ashby tries to buy £1m of fund units; its pass expired on 31 March',
    client: 'ASHBY',
    amount: 1_000_000_00n,
    at: utc(2027, 5, 4, 10, 30),
    fund: 'HARBOUR',
    expected: 'held-at-wallet',
    expectedReason: 'pass expired',
  },
  {
    id: 'a5',
    kind: 'buy',
    title: 'A client type the fund does not take',
    summary: 'Marlow, a retail client, tries to buy £500k of fund units; the fund takes professional clients and eligible counterparties',
    client: 'MARLOW',
    amount: 500_000_00n,
    at: utc(2027, 5, 4, 11, 0),
    fund: 'HARBOUR',
    expected: 'held-at-wallet',
    expectedReason: 'not allowed by fund rules',
  },
];

export const OUTCOME_LABEL: Record<Outcome, string> = {
  settled: 'Settled',
  'held-at-wallet': 'Stopped in the wallet',
  'refused-by-ledger': 'Refused on chain',
};

/** When the bank publishes the opening pass register and the fund its rules. */
export const OPENING_AT = utc(2027, 5, 4, 8, 0);
