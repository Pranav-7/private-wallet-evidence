# Private wallet evidence

A working prototype of a private digital asset wallet where every mint proves it is
backed and every fund purchase proves the buyer is allowed, without client data going
on chain. Built on a local chain with real zero-knowledge proofs.

A bank's business clients move money from their ordinary accounts into a wallet as
tokenised deposits, and use those tokens to buy units of a tokenised money market fund,
payment and units moving together. Two questions sit over every action, even when
holdings are private: is every token matched by money that really left a client's
account, and is this client allowed to buy this fund?

This prototype adds two proofs:

1. **Backed (every mint).** The client's wallet proves in zero knowledge that a debit
   in the ledger root the bank published took exactly this amount from one of the
   client's ordinary accounts and earmarked it for this wallet. The proof carries the
   debit's one-time marker; the wallet ledger records it and refuses it a second time.
   One debit, one mint.
2. **Allowed (every purchase).** The wallet proves that it holds a pass in the bank's
   live register of client passes, that the pass is in date, and that the client type
   and country on it are a pair the fund's published rules accept.
3. **Nothing private on chain.** The ledger holds only Merkle roots (the bank's debits,
   its passes, the fund's rules), a hash of the fund's rules document, wallet
   pseudonyms, amounts and proofs. It never learns the account, the balance, the
   client's identity, type or country.
4. **A record anyone can replay.** An auditor with ledger access pulls each proof from
   its transaction, rebuilds the public inputs from the ledger, re-runs the verifier,
   and checks that the tokens in issue equal the sum of the proved mints.

The bank, clients, fund, accounts, amounts and dates are fictional. This is an
independent proof of concept, not any firm's product and not affiliated with any firm.

## Demo

[![Watch the 3-minute demo](https://www.loom.com/v1/videos/54520fad3977453a861126df3419cbbe/thumbnail.gif)](https://www.loom.com/share/54520fad3977453a861126df3419cbbe)

**[▶ Watch the 3-minute narrated walkthrough on Loom](https://www.loom.com/share/54520fad3977453a861126df3419cbbe)**

## Run it

```bash
npm start
```

Then open the address it prints (normally http://127.0.0.1:3000). See
[HOW_TO_RUN.md](HOW_TO_RUN.md) for options and recording. **Short walkthrough (3 min)**
in the sidebar plays the story with captions; [NARRATION_SHORT.md](NARRATION_SHORT.md)
has the same lines as a voice-over script.

## One morning, five actions

Kestrel Bank runs the wallet. Fenwick Foods (professional client, UK), Ashby Haulage
(professional client, UK, pass expired 31 March) and Marlow Crafts (retail client, UK)
are its clients. Harbour Sterling Liquidity Fund takes professional clients and
eligible counterparties in the UK and Ireland. The chain clock is moved to each
action's time.

| #   | When (UTC) | Action                              | What happens                                                                                   | Where it ends         |
| --- | ---------- | ----------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------- |
| 1   | Tue 09:00  | Fenwick moves £5m into its wallet   | Kestrel debits the account and publishes its ledger root; the wallet proves the mint is backed | Settled               |
| 2   | Tue 09:30  | Fenwick buys £2m of Harbour units   | The wallet proves its pass fits Harbour's rules; tokens and units move in one transaction      | Settled               |
| 3   | Tue 10:00  | A second £5m mint on the same debit | A genuine proof, but its one-time marker is already recorded (`DebitAlreadyUsed`)              | Refused on chain      |
| 4   | Tue 10:30  | Ashby tries to buy £1m of units     | Its pass expired: no proof can exist, nothing is sent                                          | Stopped in the wallet |
| 5   | Tue 11:00  | Marlow tries to buy £500k of units  | A retail client; Harbour's rules do not accept it: no proof can exist, nothing is sent         | Stopped in the wallet |

Then an auditor replays the mint and the purchase from the ledger alone.

## How it works

**Before any action**, the bank registers each client's wallet (a pseudonymous id),
issues each client a pass at onboarding (salt, wallet, client type, country, expiry) and
publishes the Poseidon2 Merkle root of the live passes. A revoked pass is simply left
out of the next root. The fund manager publishes the Merkle root of the (client type,
country) pairs its fund accepts and the keccak hash of its rules document (RFC 8785
canonical JSON).

**A mint.** The bank's core ledger takes the debit from the client's ordinary account,
adds a leaf (salt, account, wallet, amount, debit reference) to its ledger of
wallet-funding debits, publishes the new root and gives the record to the wallet. The
wallet runs the `mint_backing` circuit locally, then proves. `WalletLedger.mint` refuses
a one-time marker it has seen, then verifies the UltraHonk proof with the generated
verifier, against four public inputs it assembles itself: the bank's current ledger
root, the amount, the sender's wallet and the marker. It then records the marker and
credits the tokens.

**A purchase.** The wallet runs the `buy_eligibility` circuit locally first. If the
statement is false (expired pass, a client type or country the fund does not accept),
it stops: nothing is sent. Otherwise it proves. `WalletLedger.buy` checks the proof is
no older than 15 minutes and the wallet holds enough tokens, verifies the proof against
five public inputs it assembles itself (the bank's register root, the fund's rules root,
the fund, the sender's wallet, the proof time), then moves the tokens to the fund and
the units to the wallet in one transaction.

**The circuits** (`packages/circuits`, Noir):

- `mint_backing`: debit leaf in the ledger root, earmarked for this wallet; the debit
  amount equals the mint; the marker is `Poseidon2(salt, debit reference, 1)`.
- `buy_eligibility`: pass leaf in the register root, issued to this wallet; proof time
  no later than the pass expiry; rule leaf (fund, client type, country) in the fund's
  rules root.

**What goes on the ledger:** wallet ids, token and unit balances, the three roots and
their versions, the rules document hash, one-time markers, and for each mint and
purchase its amount, the roots used, the proof time and the proof hash. **What does
not:** the account, its balance, the debit reference, the client's name, type, country
or pass expiry, and the rest of the bank's ledger and register.

## Repository

```
packages/
  shared/     domain model: debits, one-time markers, client passes, fund rules,
              Merkle trees, the fictional scenario
  circuits/   mint_backing and buy_eligibility Noir circuits, build script (ACIR and
              two Solidity verifiers), provers, UltraHonk and dev proof systems
  contracts/  WalletLedger (wallets, roots, tokenised deposits, fund units,
              verification, payment and units together); solc-js build and deployment
apps/
  demo/       the bank, the clients, the fund manager, the five actions, the audit
              replay; HTTP API
  web/        the walkthrough (React, framer-motion)
start.js      one-command launcher
```

## Tests

```bash
npm test           # everything, with real UltraHonk proofs
npm run test:fast  # without the trusted setup
npm run typecheck
```

The circuit suites check each failing rule (unpublished debit, debit earmarked for
another wallet, mint larger than the debit, made-up marker, expired pass, client type
not accepted, altered pass, rules of another fund) and a real proof round trip for each
circuit. The contract suite checks the ledger's guards (who may publish, unregistered
wallets, a reused marker, an old ledger root, proof age, insufficient tokens, a proof
for another fund). The end-to-end suite runs all five actions with real proofs verified
on chain, checks every outcome and reason, the balances afterwards, that nothing kept
private appears in what the chain saw, that the audit replay is consistent, and that
every walkthrough caption matches what happened and appears word for word in
NARRATION_SHORT.md.

## Stack

Noir 1.0, Barretenberg `bb.js` 5.3 (UltraHonk, EVM target), Solidity 0.8.28 via solc-js,
Hardhat 2.29 (local node only), viem 2, Fastify 5, React 19, Vite 6, framer-motion.

## Limits of this demo

- Everything runs on one plain local chain. Hiding amounts and balances from other
  users would be the job of a privacy-enabled network; this prototype does not model it.
- Only minting and buying are modelled. Redemption (burning tokens back into a credit on
  the ordinary account) is the same pattern in reverse and is not built.
- The bank and the fund manager are trusted to publish honest roots. The proofs show
  that actions match what they published, not that what they published is right.
- Onboarding, KYC and the bank's other checks are unchanged; the pass only carries
  their result.
- In practice a fund's register may still need the holder's identity through its usual
  channels. The privacy here is from the chain and everyone else on it.
- It says nothing about how any real bank, wallet or fund works today.
- Keys and salts are derived from fixed labels for reproducibility.

## Licence

MIT
