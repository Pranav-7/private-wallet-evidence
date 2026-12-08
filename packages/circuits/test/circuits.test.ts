import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Barretenberg } from '@aztec/bb.js';
import {
  CLIENTS,
  HARBOUR_RULES,
  LEDGER_DEPTH,
  MerkleTree,
  REGISTER_DEPTH,
  RULES_DEPTH,
  debitLeaf,
  debitNullifier,
  fieldHex,
  fundId,
  idField,
  labelledSalt,
  passLeaf,
  passSalt,
  ruleLeaf,
  walletId,
  type ClientKey,
  type ClientPass,
  type DebitRecord,
} from '@pwe/shared';
import {
  CircuitProver,
  UnprovableStatementError,
  buyInputMap,
  buyPublicInputsOf,
  mintInputMap,
  mintPublicInputsOf,
  poseidon2From,
  type BuyPublicInputs,
  type BuyWitness,
  type MintPublicInputs,
  type MintWitness,
} from '../src/index';

const SKIP_PROVING = process.env.SKIP_PROVING === '1';
const TUE_0900 = BigInt(Date.UTC(2027, 4, 4, 9, 0) / 1000);
const FUND = fundId('HARBOUR');

async function expectUnprovable(p: Promise<unknown>, reason: string) {
  await assert.rejects(p, (err: unknown) => err instanceof UnprovableStatementError && err.reason === reason);
}

describe('mint_backing circuit (proof 1, backed)', () => {
  let bb: Barretenberg;
  let prover: CircuitProver;

  const wallet = walletId('FENWICK');
  const debit: DebitRecord = { salt: labelledSalt('debit:test'), account: 'KB-OPS-40417', wallet, amount: 5_000_000_00n, ref: 'KB-DEB-0001' };

  async function build(over: { debit?: Partial<DebitRecord>; amount?: bigint; wallet?: `0x${string}`; nullifier?: bigint } = {}) {
    const hash = poseidon2From(bb);
    const tree = await MerkleTree.create(hash, LEDGER_DEPTH);
    await tree.set(0, await debitLeaf(hash, { ...debit, salt: labelledSalt('other'), ref: 'KB-DEB-0000', wallet: walletId('ASHBY') }));
    await tree.set(1, await debitLeaf(hash, debit));
    const w: MintWitness = { debit: { ...debit, ...over.debit }, debitWitness: tree.witness(1) };
    const pub: MintPublicInputs = {
      ledgerRoot: tree.root,
      amount: over.amount ?? debit.amount,
      wallet: idField(over.wallet ?? wallet),
      nullifier: over.nullifier ?? (await debitNullifier(hash, debit)),
    };
    return { w, pub };
  }

  before(async () => {
    bb = await Barretenberg.new(SKIP_PROVING ? { skipSrsInit: true } : {});
    prover = CircuitProver.create('mint_backing', bb);
  });
  after(async () => bb?.destroy());

  it('accepts a mint that matches its debit', async () => {
    const { w, pub } = await build();
    await prover.witness(mintInputMap(w, pub));
  });

  it('refuses a debit the bank never published', async () => {
    const { w, pub } = await build({ debit: { account: 'KB-OPS-99999' } });
    await expectUnprovable(prover.witness(mintInputMap(w, pub)), 'debit not in ledger root');
  });

  it('refuses a debit earmarked for another wallet', async () => {
    const { w, pub } = await build({ wallet: walletId('MARLOW') });
    await expectUnprovable(prover.witness(mintInputMap(w, pub)), 'debit not in ledger root');
  });

  it('refuses a mint larger than the debit', async () => {
    const { w, pub } = await build({ amount: 6_000_000_00n });
    await expectUnprovable(prover.witness(mintInputMap(w, pub)), 'amount differs from debit');
  });

  it('refuses a made-up one-time marker', async () => {
    const { w, pub } = await build({ nullifier: 12345n });
    await expectUnprovable(prover.witness(mintInputMap(w, pub)), 'wrong one-time marker');
  });

  it('produces a real proof that verifies, and fails for other public inputs', { skip: SKIP_PROVING }, async () => {
    const { w, pub } = await build();
    const p = await prover.prove(mintInputMap(w, pub));
    assert.deepEqual(
      p.publicInputs.map((x) => x.toLowerCase()),
      mintPublicInputsOf(pub).map((x) => x.toLowerCase()),
    );
    assert.ok(await prover.verify(p));
    const other = mintPublicInputsOf({ ...pub, amount: pub.amount + 1n });
    assert.equal(await prover.verify({ proof: p.proof, publicInputs: other }).catch(() => false), false);
  });
});

describe('buy_eligibility circuit (proof 2, allowed)', () => {
  let bb: Barretenberg;
  let prover: CircuitProver;

  const passOf = (key: ClientKey): ClientPass => ({
    salt: passSalt(key),
    wallet: walletId(key),
    clientType: CLIENTS[key].clientType,
    country: CLIENTS[key].country,
    expiry: CLIENTS[key].passExpiry,
  });

  async function build(key: ClientKey, over: { now?: bigint; pass?: Partial<ClientPass>; fund?: `0x${string}` } = {}) {
    const hash = poseidon2From(bb);
    const register = await MerkleTree.create(hash, REGISTER_DEPTH);
    const keys: ClientKey[] = ['FENWICK', 'ASHBY', 'MARLOW'];
    for (const [i, k] of keys.entries()) await register.set(i, await passLeaf(hash, passOf(k)));
    const rules = await MerkleTree.create(hash, RULES_DEPTH);
    for (const [i, r] of HARBOUR_RULES.entries()) await rules.set(i, await ruleLeaf(hash, FUND, r.clientType, r.country));
    const pass = { ...passOf(key), ...over.pass };
    const match = HARBOUR_RULES.findIndex((r) => r.clientType === pass.clientType && r.country === pass.country);
    const ruleIndex = Math.max(0, match);
    const w: BuyWitness = { pass, passWitness: register.witness(keys.indexOf(key)), ruleIndex, rulePath: rules.witness(ruleIndex).path };
    const pub: BuyPublicInputs = {
      registerRoot: register.root,
      rulesRoot: rules.root,
      fund: idField(over.fund ?? FUND),
      wallet: idField(walletId(key)),
      now: over.now ?? TUE_0900,
    };
    return { w, pub };
  }

  before(async () => {
    bb = await Barretenberg.new(SKIP_PROVING ? { skipSrsInit: true } : {});
    prover = CircuitProver.create('buy_eligibility', bb);
  });
  after(async () => bb?.destroy());

  it('accepts a professional client in the UK with a pass in date', async () => {
    const { w, pub } = await build('FENWICK');
    await prover.witness(buyInputMap(w, pub));
  });

  it('refuses an expired pass', async () => {
    const { w, pub } = await build('ASHBY');
    await expectUnprovable(prover.witness(buyInputMap(w, pub)), 'pass expired');
  });

  it('refuses a client type the fund does not accept', async () => {
    const { w, pub } = await build('MARLOW');
    await expectUnprovable(prover.witness(buyInputMap(w, pub)), 'not allowed by fund rules');
  });

  it('refuses a pass whose details were changed (it is no longer in the register)', async () => {
    const { w, pub } = await build('MARLOW', { pass: { clientType: 1 } });
    await expectUnprovable(prover.witness(buyInputMap(w, pub)), 'pass not in live register');
  });

  it('refuses rules proved for another fund', async () => {
    const { w, pub } = await build('FENWICK', { fund: fundId('ELSEWHERE') });
    await expectUnprovable(prover.witness(buyInputMap(w, pub)), 'not allowed by fund rules');
  });

  it('produces a real proof that verifies, and fails for another wallet', { skip: SKIP_PROVING }, async () => {
    const { w, pub } = await build('FENWICK');
    const p = await prover.prove(buyInputMap(w, pub));
    assert.deepEqual(
      p.publicInputs.map((x) => x.toLowerCase()),
      buyPublicInputsOf(pub).map((x) => x.toLowerCase()),
    );
    assert.ok(await prover.verify(p));
    const other = buyPublicInputsOf({ ...pub, wallet: idField(walletId('MARLOW')) });
    assert.equal(await prover.verify({ proof: p.proof, publicInputs: other }).catch(() => false), false);
    assert.equal(fieldHex(pub.fund), buyPublicInputsOf(pub)[2]);
  });
});
