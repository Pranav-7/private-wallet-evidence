import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { startLocalChain } from '@pwe/contracts';
import { ACTIONS } from '@pwe/shared';
import { Demo, type ActionResult, type AuditResult } from '../src/demo';
import { SECTIONS, SHORT } from '../../web/src/walkthrough';

const proofSystem = process.env.PROOF_SYSTEM === 'dev' ? 'dev' : 'ultrahonk';

describe(`the five wallet actions, end to end (${proofSystem} proofs)`, () => {
  let chain: ChildProcess;
  let demo: Demo;
  let results: ActionResult[];
  let audit: AuditResult[];

  before(async () => {
    const started = await startLocalChain(8611);
    chain = started.process;
    demo = await Demo.start({ rpcUrl: started.url, proofSystem });
    results = await demo.runAll();
    audit = await demo.audit();
  });

  after(async () => {
    await demo?.stop();
    chain?.kill();
  });

  for (const spec of ACTIONS) {
    it(`${spec.id}: ${spec.title} -> ${spec.expected}${spec.expectedReason ? ` (${spec.expectedReason})` : ''}`, () => {
      const r = results.find((x) => x.id === spec.id)!;
      assert.equal(r.outcome, spec.expected, JSON.stringify(r.events, null, 1));
      if (spec.expectedReason) assert.equal(r.reason, spec.expectedReason);
    });
  }

  it('settled actions carry a real proof (or a labelled dev proof)', () => {
    for (const r of results.filter((x) => x.outcome === 'settled')) {
      assert.ok(r.proof, `${r.title} has no proof metadata`);
      assert.equal(r.proof!.system, proofSystem);
      if (proofSystem === 'ultrahonk') assert.ok(r.proof!.bytes > 1000);
    }
  });

  it('moves money, tokens and units only for the two settled actions', async () => {
    const s = await demo.state();
    const by = (k: string) => s.clients.find((c) => c.key === k)!;
    assert.equal(by('FENWICK').balance, '£7,000,000');
    assert.equal(by('FENWICK').tokens, '£3,000,000');
    assert.equal(by('FENWICK').units, '2,000,000');
    for (const k of ['ASHBY', 'MARLOW']) {
      assert.equal(by(k).tokens, '£0');
      assert.equal(by(k).units, '0');
    }
    assert.equal(s.fund.received, '£2,000,000');
    assert.equal(s.ledger.totalMinted, '£5,000,000');
    assert.equal(s.ledger.inIssue, '£5,000,000');
    assert.equal(s.ledger.mints, 1);
    assert.equal(s.ledger.buys, 1);
  });

  it('an auditor can replay every proof from the ledger alone', () => {
    assert.deepEqual(
      audit.map((a) => a.kind),
      ['supply', 'mint', 'buy'],
    );
    for (const a of audit) assert.ok(a.ok, JSON.stringify(a.checks, null, 1));
    assert.ok(audit.find((a) => a.kind === 'mint')!.notVisible.includes('Which account was debited'));
    assert.ok(audit.find((a) => a.kind === 'buy')!.notVisible.includes('Its client type'));
  });

  it('nothing private reaches what the chain saw', () => {
    for (const r of results) {
      const saw = JSON.stringify(r.ledgerSaw ?? []);
      for (const kv of r.keptPrivate) assert.ok(!saw.includes(kv.value), `${r.title}: "${kv.value}" appears in what the chain saw`);
    }
  });

  it('the short walkthrough matches what the actions actually did', () => {
    const text = (r: ActionResult) => r.events.map((e) => `${e.title} ${e.detail}`).join(' ');
    results.forEach((r, i) => {
      const beats = SHORT.filter((b) => b.action === i);
      assert.ok(beats.length > 0, `action ${i + 1} is not in the walkthrough`);
      for (const b of beats) assert.ok((b.reveal ?? 0) <= r.events.length, `"${b.text}" reveals more steps than action ${i + 1} has`);
      assert.equal(beats[beats.length - 1].reveal, r.events.length, `action ${i + 1}: the walkthrough must reach its last step`);
      const outcomeLine = beats.find((b) => b.reveal === r.events.length)!;
      assert.equal(outcomeLine.tone, r.outcome === 'settled' ? 'ok' : 'fail', `action ${i + 1}: tone of "${outcomeLine.text}"`);
      // Every £ amount a line names is this action's amount.
      for (const b of beats) {
        for (const [m] of b.text.matchAll(/£\d+(?:m|k)/g)) {
          const want = m.endsWith('m') ? `£${m.slice(1, -1)},000,000` : `£${m.slice(1, -1)},000`;
          assert.equal(r.amount, want, `"${b.text}" vs ${r.amount}`);
        }
        assert.ok(b.text.startsWith(`Action ${i + 1}.`) || beats.indexOf(b) > 0, `first line of action ${i + 1} names it`);
      }
    });
    // Specific facts the lines state.
    assert.ok(text(results[0]).includes('Debits £5,000,000 from Fenwick’s ordinary account'));
    assert.ok(text(results[0]).includes('records the debit’s one-time marker'));
    assert.ok(text(results[1]).includes('£2,000,000 of tokens to Harbour') && text(results[1]).includes('in one transaction'));
    assert.ok(text(results[2]).includes('same one-time marker') && results[2].reason === 'DebitAlreadyUsed');
    assert.ok(text(results[3]).includes('31 Mar 2027') && results[3].reason === 'pass expired');
    assert.ok(text(results[4]).includes('retail client') && text(results[4]).includes('professional clients and eligible counterparties'));
    const tally = SHORT.find((b) => b.spot === 'tally')!.text;
    assert.equal(results.filter((r) => r.outcome === 'settled').length, 2, tally);
    assert.equal(results.filter((r) => r.outcome === 'refused-by-ledger').length, 1, tally);
    assert.equal(results.filter((r) => r.outcome === 'held-at-wallet').length, 2, tally);
    assert.equal(audit.filter((a) => a.kind !== 'supply').length, 2, 'the replay line says both proofs check out');
  });

  it('walkthrough sections start where they say', () => {
    for (const s of SECTIONS.filter((x) => x.title.startsWith('Action '))) {
      const n = /Actions? (\d)/.exec(s.title)![1];
      assert.ok(SHORT[s.from].text.startsWith(`Action ${n}.`), `${s.title} starts at "${SHORT[s.from].text}"`);
    }
  });

  it('NARRATION_SHORT.md has every caption, word for word and in order', () => {
    const script = readFileSync(new URL('../../../NARRATION_SHORT.md', import.meta.url), 'utf8');
    let last = -1;
    SHORT.forEach((b, i) => {
      const line = `${i + 1}. ${b.text}\n`;
      const at = script.indexOf(line);
      assert.ok(at > last, `line ${i + 1} is missing or out of order: ${b.text}`);
      last = at;
    });
    assert.ok(script.includes(`There are ${SHORT.length} presses`));
    assert.equal((script.match(/^\d+\. /gm) ?? []).length, SHORT.length, 'no extra numbered lines in the script');
  });
});
