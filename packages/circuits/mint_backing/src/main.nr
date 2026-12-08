// Proof 1, backed: the proof a client's wallet attaches when it asks the wallet
// ledger to mint tokenised deposits.
//
// Statement proven (inputs not marked `pub` never leave the client's wallet):
//
//   "There is a debit, in the ledger root the bank published, that took exactly
//    this amount from one of the client's ordinary accounts and earmarked it for
//    this wallet; and this is that debit's one-time marker."
//
// The ledger root and the wallet are supplied by the WalletLedger contract from
// its own state (the root the bank last published, the wallet of the sender),
// and the amount and the marker are what the contract will record, so a proof
// cannot be made against a root or a wallet of the client's choosing. The
// contract refuses a marker it has already recorded: one debit, one mint.
//
// What stays private: which account was debited, its balance, the bank's debit
// reference, and the rest of the bank's ledger. The chain learns only that the
// tokens are backed.

mod poseidon2;

global LEDGER_DEPTH: u32 = 6; // up to 64 wallet-funding debits per published root
global NULLIFIER_TAG: Field = 1;

/// One wallet-funding debit in the bank's core ledger.
pub fn debit_leaf(salt: Field, account: Field, wallet: Field, amount: Field, debit_ref: Field) -> Field {
    poseidon2::hash([salt, account, wallet, amount, debit_ref])
}

/// The debit's one-time marker. Without the salt it cannot be linked to the debit.
pub fn nullifier_of(salt: Field, debit_ref: Field) -> Field {
    poseidon2::hash([salt, debit_ref, NULLIFIER_TAG])
}

/// Recomputes a Merkle root from a leaf, its index and its sibling path.
pub fn compute_root<let D: u32>(leaf: Field, index: Field, path: [Field; D]) -> Field {
    let bits: [bool; D] = index.to_le_bits();
    let mut node = leaf;
    for i in 0..D {
        node = if !bits[i] {
            poseidon2::hash([node, path[i]])
        } else {
            poseidon2::hash([path[i], node])
        };
    }
    node
}

fn main(
    // Private: the debit, as the bank recorded it and gave it to the client's wallet.
    salt: Field,
    account: Field,
    debit_ref: Field,
    debit_amount: u64,
    debit_index: Field,
    debit_path: [Field; LEDGER_DEPTH],
    // Public: assembled by the WalletLedger contract.
    ledger_root: pub Field,
    amount: pub u64,
    wallet: pub Field,
    nullifier: pub Field,
) {
    // 1. The debit is in the ledger root the bank published, earmarked for this wallet.
    let leaf = debit_leaf(salt, account, wallet, debit_amount as Field, debit_ref);
    assert(compute_root(leaf, debit_index, debit_path) == ledger_root, "debit not in ledger root");

    // 2. The mint is exactly the amount debited.
    assert(debit_amount == amount, "amount differs from debit");

    // 3. The marker is this debit's, so the contract can refuse a second mint on it.
    assert(nullifier == nullifier_of(salt, debit_ref), "wrong one-time marker");

    // 4. A real mint for a real wallet.
    assert((amount != 0) & (wallet != 0), "empty mint");
}
