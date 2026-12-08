# Narration script, short version (about 3 minutes)

Press **Short walkthrough (3 min)** with **Manual pacing** on. It resets the demo first.

**One rule: every time new text appears at the bottom, read it, then press → once.**
Nothing moves on until you press. When a line needs an action to run on the chain, the
next caption takes a second or two to appear (a spinner shows top right). Just wait for it.

There are 21 presses, plus one at the end to close. The lines below are exactly what
appears on screen. `Esc` stops the walkthrough at any point.

## Before you press the button (optional, about 15 seconds)

> Hi, I'm Pranav. This is a short prototype of a private digital asset wallet where every
> mint proves it is backed and every fund purchase proves the buyer is allowed. It runs live
> on my laptop: a local chain and real zero-knowledge proofs. The bank, clients and fund are
> fictional.

## The setting

1. Kestrel Bank runs a digital asset wallet for its business clients. Money moves from an ordinary account into the wallet as tokenised deposits.
2. Three fictional clients: Fenwick, Ashby and Marlow. Each has an ordinary account at Kestrel and a wallet on chain.
3. Harbour, a money market fund, sells tokenised units through the wallet. Its rules say who may buy. Only a fingerprint of them goes on chain.
4. The addition: two proofs. Every mint proves it is backed by a real debit. Every purchase proves the client is allowed to buy.

## Action 1: money into the wallet

5. Action 1. Kestrel debits £5m from Fenwick’s ordinary account and publishes a new fingerprint of its ledger. The debit itself stays at the bank.
6. Fenwick’s wallet checks the debit against that fingerprint before sending anything.
7. It proves the mint is backed. The account, its balance and the debit reference stay with Fenwick and Kestrel.
8. The wallet ledger verifies the proof on chain, records the debit’s one-time marker and mints £5m of tokens.
9. Left, what the chain saw: a wallet pseudonym, the amount, a fingerprint, a marker and a proof. Right, what stayed private.

## Action 2: fund units bought

10. Action 2. Fenwick buys £2m of Harbour units. Its wallet checks its pass from Kestrel against Harbour’s rules.
11. It proves it is allowed to buy. Who Fenwick is, its client type and its country stay in the wallet.
12. The ledger verifies the proof, then moves £2m of tokens to Harbour and the units to Fenwick in one transaction.

## Action 3: the same debit twice

13. Action 3. A second £5m mint arrives on the same debit, as a duplicated instruction would. The proof itself is genuine.
14. But its one-time marker was recorded by the first mint, so the ledger refuses it. One debit, one mint.

## Actions 4 and 5: not allowed

15. Action 4. Ashby tries to buy £1m of units, but its pass expired on 31 March. The check fails in the wallet, so no proof can exist and nothing is sent.
16. Action 5. Marlow’s pass is in date, but it is a retail client, and Harbour takes professional clients and eligible counterparties. Stopped in the wallet.

## Replay

17. Anyone with ledger access can replay every proof: take it from the transaction, rebuild its inputs from the ledger and run the verifier again.
18. Every token in issue is matched by a proved mint, and both proofs check out. The replay still does not show the account, the client or its type.

## Recap

19. Two actions settled. One was refused on chain, and two never left the wallet.
20. What changes: Kestrel publishes two fingerprints, the fund publishes one, and each mint and purchase carries one proof.
21. So every token is backed and every buyer is allowed, and the chain can check both without seeing a client file.

The next press ends the walkthrough. You can add one closing sentence before stopping
Loom, for example: "Each action can also be opened on its own, with every step and what
the chain saw. Happy to walk through it. Thanks."

## Recording tips

- Window at least 1440 × 860, browser zoom 100%. Pick **Paper** or **Slate** first.
- Press the button once before recording to warm up the prover, then press it again
  for the take. It resets every time.
- If you stumble on a line, keep going: the next press shows the next line.
