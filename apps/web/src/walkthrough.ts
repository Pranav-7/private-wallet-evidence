/**
 * The short walkthrough (about 3 minutes). Every line of on-screen narration lives
 * here, so each claim the demo makes can be reviewed in one place. NARRATION_SHORT.md
 * repeats these lines word for word; apps/demo/test/e2e.test.ts keeps the two in step
 * and checks each line against what the actions actually did on the chain.
 *
 * Each beat is one press of → in manual pacing. A beat says which screen to show,
 * which action (0-4) and how many of its timeline steps, whether to show the two
 * "what the chain saw / what stayed private" panels, and what to spotlight.
 * Actions run on the local chain the first time a beat needs them.
 */

export type Tone = 'ok' | 'fail' | 'info';
export type Spot = 'bank' | 'clients' | 'fund' | 'statement' | 'tally' | 'changes';

export interface Beat {
  text: string;
  tone?: Tone;
  screen: 0 | 1 | 2 | 3;
  /** Action index 0-4 to select (and run, if it has not run yet). */
  action?: number;
  /** How many of the action's timeline steps are visible. */
  reveal?: number;
  panels?: boolean;
  /** Run the audit replay before showing this beat. */
  audit?: boolean;
  spot?: Spot;
}

export const SECTIONS: { from: number; title: string }[] = [
  { from: 0, title: 'The setting' },
  { from: 4, title: 'Action 1: money into the wallet' },
  { from: 9, title: 'Action 2: fund units bought' },
  { from: 12, title: 'Action 3: the same debit twice' },
  { from: 14, title: 'Actions 4 and 5: not allowed' },
  { from: 16, title: 'Replay' },
  { from: 18, title: 'Recap' },
];

export const SHORT: Beat[] = [
  // The setting
  {
    screen: 0,
    spot: 'bank',
    text: 'Kestrel Bank runs a digital asset wallet for its business clients. Money moves from an ordinary account into the wallet as tokenised deposits.',
  },
  { screen: 0, spot: 'clients', text: 'Three fictional clients: Fenwick, Ashby and Marlow. Each has an ordinary account at Kestrel and a wallet on chain.' },
  {
    screen: 0,
    spot: 'fund',
    text: 'Harbour, a money market fund, sells tokenised units through the wallet. Its rules say who may buy. Only a fingerprint of them goes on chain.',
  },
  {
    screen: 0,
    spot: 'statement',
    tone: 'info',
    text: 'The addition: two proofs. Every mint proves it is backed by a real debit. Every purchase proves the client is allowed to buy.',
  },

  // Action 1
  {
    screen: 1,
    action: 0,
    reveal: 1,
    tone: 'ok',
    text: 'Action 1. Kestrel debits £5m from Fenwick’s ordinary account and publishes a new fingerprint of its ledger. The debit itself stays at the bank.',
  },
  { screen: 1, action: 0, reveal: 2, tone: 'ok', text: 'Fenwick’s wallet checks the debit against that fingerprint before sending anything.' },
  {
    screen: 1,
    action: 0,
    reveal: 3,
    tone: 'ok',
    text: 'It proves the mint is backed. The account, its balance and the debit reference stay with Fenwick and Kestrel.',
  },
  {
    screen: 1,
    action: 0,
    reveal: 4,
    tone: 'ok',
    text: 'The wallet ledger verifies the proof on chain, records the debit’s one-time marker and mints £5m of tokens.',
  },
  {
    screen: 1,
    action: 0,
    reveal: 4,
    panels: true,
    text: 'Left, what the chain saw: a wallet pseudonym, the amount, a fingerprint, a marker and a proof. Right, what stayed private.',
  },

  // Action 2
  {
    screen: 1,
    action: 1,
    reveal: 1,
    tone: 'ok',
    text: 'Action 2. Fenwick buys £2m of Harbour units. Its wallet checks its pass from Kestrel against Harbour’s rules.',
  },
  { screen: 1, action: 1, reveal: 2, tone: 'ok', text: 'It proves it is allowed to buy. Who Fenwick is, its client type and its country stay in the wallet.' },
  {
    screen: 1,
    action: 1,
    reveal: 3,
    panels: true,
    tone: 'ok',
    text: 'The ledger verifies the proof, then moves £2m of tokens to Harbour and the units to Fenwick in one transaction.',
  },

  // Action 3
  {
    screen: 1,
    action: 2,
    reveal: 2,
    text: 'Action 3. A second £5m mint arrives on the same debit, as a duplicated instruction would. The proof itself is genuine.',
  },
  {
    screen: 1,
    action: 2,
    reveal: 3,
    panels: true,
    tone: 'fail',
    text: 'But its one-time marker was recorded by the first mint, so the ledger refuses it. One debit, one mint.',
  },

  // Actions 4 and 5
  {
    screen: 1,
    action: 3,
    reveal: 2,
    panels: true,
    tone: 'fail',
    text: 'Action 4. Ashby tries to buy £1m of units, but its pass expired on 31 March. The check fails in the wallet, so no proof can exist and nothing is sent.',
  },
  {
    screen: 1,
    action: 4,
    reveal: 2,
    panels: true,
    tone: 'fail',
    text: 'Action 5. Marlow’s pass is in date, but it is a retail client, and Harbour takes professional clients and eligible counterparties. Stopped in the wallet.',
  },

  // Replay
  {
    screen: 2,
    text: 'Anyone with ledger access can replay every proof: take it from the transaction, rebuild its inputs from the ledger and run the verifier again.',
  },
  {
    screen: 2,
    audit: true,
    tone: 'ok',
    text: 'Every token in issue is matched by a proved mint, and both proofs check out. The replay still does not show the account, the client or its type.',
  },

  // Recap
  { screen: 3, spot: 'tally', text: 'Two actions settled. One was refused on chain, and two never left the wallet.' },
  {
    screen: 3,
    spot: 'changes',
    text: 'What changes: Kestrel publishes two fingerprints, the fund publishes one, and each mint and purchase carries one proof.',
  },
  {
    screen: 3,
    tone: 'info',
    text: 'So every token is backed and every buyer is allowed, and the chain can check both without seeing a client file.',
  },
];

/** Reading time for automatic pacing: a pause plus about three words a second. */
export const dwellMs = (b: Beat) => 1800 + b.text.split(/\s+/).length * 330;
