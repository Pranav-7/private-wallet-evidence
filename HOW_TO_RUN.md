# How to run

## Prerequisites

- Node.js 20.10 or newer (tested on 22 and 26)
- About 600 MB of disk for dependencies
- Ports 8545, 4100 and 3000 are preferred. If one is taken, the launcher uses the
  next free one and says so.

The first build of the two circuit verifiers uses Aztec's public trusted setup (CRS).
bb.js downloads it once to `~/.bb-crs` and reuses it. If that download is not possible
on your machine, start with `--dev-proofs` (below).

## Start

```bash
npm start
```

This installs dependencies on first run, builds the two circuits, their Solidity
verifiers, the contracts and the UI (only when sources changed), then starts (default
ports shown):

| Service     | Port | What it is                                                                             |
| ----------- | ---- | -------------------------------------------------------------------------------------- |
| local chain | 8545 | Hardhat JSON-RPC node; the wallet ledger runs on it; its clock is moved to each action |
| demo        | 4100 | the bank, the three clients' wallets, the fund manager; the five actions; the replay   |
| web UI      | 3000 | the walkthrough                                                                        |

When it prints **Ready**, open the address it shows (normally http://127.0.0.1:3000).
Logs are in `.runtime/logs/`. Press Ctrl+C to stop everything.

Options:

- `npm start -- --no-open` does not open the browser.
- `npm start -- --dev-proofs` runs both circuits for every action (so every constraint
  is still enforced) but replaces the succinct proof with a stand-in that the test
  verifier accepts. The sidebar then reads "Development proofs".

## Recording the walkthrough

1. Start the demo and open the address the launcher prints. Use a window of at least
   1440 × 860 at 100% zoom, and pick **Paper** or **Slate** in the sidebar.
2. Leave **Manual pacing** on and press **Short walkthrough (3 min)**. It resets the demo
   to Tuesday morning by itself, so you can press it as often as you like.
3. Follow [NARRATION_SHORT.md](NARRATION_SHORT.md): read the caption at the bottom, then
   press → (or Enter, or a presentation clicker) once. 21 lines, about 3 minutes.
4. When a line needs an action to run, the next caption takes a second or two (a spinner
   shows top right). `Esc` stops the walkthrough.

With **Manual pacing** off, the walkthrough plays by itself (space pauses). Outside the
walkthrough, **Run action** runs the actions one by one and you can click any finished
action to show it again.

## Tests

```bash
npm test           # everything, with real UltraHonk proofs
npm run test:fast  # without the trusted setup
npm run typecheck
```

## Troubleshooting

- **"Port 8545 is busy … will use 8546"**: something else holds that port, often a
  chain left by another demo. This is fine; the demo runs on the next free port. To see
  what holds it on macOS: `lsof -nP -iTCP:8545 -sTCP:LISTEN`, then `kill <PID>` if
  you want it gone.
- **"Stopped N service(s) left running by an earlier run"**: a previous run of this
  demo was closed without Ctrl+C. The launcher cleans that up itself.
- **A build step fails**: the launcher stops straight away and prints the last lines of
  the log. If it mentions a missing module, run `rm -rf node_modules && npm start`.
- **"Could not build the circuit verifiers"**: the trusted setup could not be fetched.
  Check the connection, or use `--dev-proofs`.
- **"Waiting for the demo service"**: look at `.runtime/logs/demo.log`.
- **Start from a clean state**: **Reset demo** resets the chain to its first block and
  redeploys everything. Deleting `.runtime/` and the build outputs
  (`packages/circuits/target`, `packages/contracts/artifacts`,
  `packages/contracts/src/generated`, `apps/web/dist`) forces a full rebuild.
