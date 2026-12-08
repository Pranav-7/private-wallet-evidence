import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, encodePacked } from 'viem';
import {
  ACTIONS,
  CLIENTS,
  HARBOUR_RULES,
  HARBOUR_RULES_DOC,
  MerkleTree,
  eligibilityProblem,
  formatMinorUnits,
  fundId,
  passSalt,
  rulesDocHash,
  toMinorUnits,
  walletId,
  type ClientKey,
  type Poseidon2,
} from '../src/index';

// A stand-in hash for tree mechanics only (the circuit tests use real Poseidon2).
const fakeHash: Poseidon2 = async (xs) => BigInt(keccak256(encodePacked(['uint256[]'], [xs]))) % 2n ** 250n;

describe('Merkle tree', () => {
  it('a witness recomputes the root, and a changed leaf changes it', async () => {
    const t = await MerkleTree.create(fakeHash, 4);
    await t.set(3, 42n);
    await t.set(9, 7n);
    const w = t.witness(9);
    assert.equal(await MerkleTree.computeRoot(fakeHash, 7n, 9, w.path), t.root);
    const before = t.root;
    await t.set(9, 8n);
    assert.notEqual(t.root, before);
  });

  it('clone is independent', async () => {
    const t = await MerkleTree.create(fakeHash, 3);
    await t.set(0, 1n);
    const c = await t.clone();
    await c.set(1, 2n);
    assert.notEqual(c.root, t.root);
    assert.equal(t.leafAt(1), 0n);
  });

  it('refuses a witness for an empty slot', async () => {
    const t = await MerkleTree.create(fakeHash, 3);
    assert.throws(() => t.witness(2));
  });
});

describe('identifiers and amounts', () => {
  it('wallet and fund ids are distinct pseudonyms', () => {
    assert.notEqual(walletId('FENWICK'), walletId('ASHBY'));
    assert.notEqual(walletId('HARBOUR'), fundId('HARBOUR'));
  });

  it('amounts round-trip through pence', () => {
    assert.equal(toMinorUnits('5000000'), 5_000_000_00n);
    assert.equal(formatMinorUnits(5_000_000_00n), '5,000,000.00');
    assert.throws(() => toMinorUnits('1.234'));
  });

  it('the fund rules document hash is stable and changes with the rules', () => {
    const h = rulesDocHash(HARBOUR_RULES_DOC);
    assert.equal(h, rulesDocHash({ ...HARBOUR_RULES_DOC }));
    assert.notEqual(h, rulesDocHash({ ...HARBOUR_RULES_DOC, version: 2 }));
  });

  it('pass salts differ per client', () => {
    assert.notEqual(passSalt('FENWICK'), passSalt('ASHBY'));
  });
});

describe('the scenario', () => {
  const passOf = (key: ClientKey) => ({
    salt: passSalt(key),
    wallet: walletId(key),
    clientType: CLIENTS[key].clientType,
    country: CLIENTS[key].country,
    expiry: CLIENTS[key].passExpiry,
  });

  it('each buy gets the outcome the plain-language check predicts', () => {
    for (const a of ACTIONS.filter((x) => x.kind === 'buy')) {
      const problem = eligibilityProblem({ pass: passOf(a.client), allowed: HARBOUR_RULES, now: a.at });
      assert.equal(problem, a.expected === 'settled' ? null : a.expectedReason, a.title);
    }
  });

  it('only the first mint has a debit of its own; the third reuses it', () => {
    const mints = ACTIONS.filter((a) => a.kind === 'mint');
    assert.equal(mints.length, 2);
    assert.ok(mints[0].debitRef);
    assert.equal(mints[1].reuseDebitOf, mints[0].id);
    assert.equal(mints[1].amount, mints[0].amount);
  });

  it('actions run in time order and every client can afford its own mint', () => {
    for (let i = 1; i < ACTIONS.length; i++) assert.ok(ACTIONS[i].at > ACTIONS[i - 1].at);
    for (const a of ACTIONS.filter((x) => x.kind === 'mint')) assert.ok(CLIENTS[a.client].balance >= a.amount);
  });

  it('the fund rules list covers exactly the document’s client types and countries', () => {
    const { clientTypes, countries } = HARBOUR_RULES_DOC.allowed;
    assert.equal(HARBOUR_RULES.length, clientTypes.length * countries.length);
  });
});
