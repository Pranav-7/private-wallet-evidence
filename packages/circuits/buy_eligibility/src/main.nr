// Proof 2, allowed: the proof a client's wallet attaches when it buys units of
// a tokenised fund.
//
// Statement proven (inputs not marked `pub` never leave the client's wallet):
//
//   "This wallet holds a pass in the bank's live register; the pass is in date
//    at the proof time; and the client type and country on it are a pair the
//    fund's published rules accept."
//
// Every public input is supplied by the WalletLedger contract from its own
// state: the register root the bank last published, the rules root the fund
// manager published for this fund, the fund, the wallet of the sender and the
// proof time (which the contract checks is recent). So the wallet cannot prove
// against a register, rules or a fund of its own choosing.
//
// What stays private: who the client is, its client type, its country, the
// pass expiry, and the rest of the register and of the fund's rules. The fund
// and the chain learn only that the fund's rules held.

mod poseidon2;

global REGISTER_DEPTH: u32 = 6; // up to 64 live client passes
global RULES_DEPTH: u32 = 4; // up to 16 accepted (client type, country) pairs

/// One client pass in the bank's register: the result of onboarding, not the client file.
pub fn pass_leaf(salt: Field, wallet: Field, client_type: Field, country: Field, expiry: Field) -> Field {
    poseidon2::hash([salt, wallet, client_type, country, expiry])
}

/// One (client type, country) pair a fund accepts.
pub fn rule_leaf(fund: Field, client_type: Field, country: Field) -> Field {
    poseidon2::hash([fund, client_type, country])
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
    // Private: the client's pass, as the bank issued it to the wallet.
    pass_salt: Field,
    client_type: Field,
    country: Field,
    expiry: u64,
    pass_index: Field,
    pass_path: [Field; REGISTER_DEPTH],
    // Private: where the matching pair sits in the fund's rules.
    rule_index: Field,
    rule_path: [Field; RULES_DEPTH],
    // Public: assembled by the WalletLedger contract.
    register_root: pub Field,
    rules_root: pub Field,
    fund: pub Field,
    wallet: pub Field,
    now: pub u64,
) {
    // 1. The pass is in the bank's live register, issued to this wallet.
    let p_leaf = pass_leaf(pass_salt, wallet, client_type, country, expiry as Field);
    assert(compute_root(p_leaf, pass_index, pass_path) == register_root, "pass not in live register");

    // 2. The pass is in date.
    assert(now <= expiry, "pass expired");

    // 3. The client type and country are a pair this fund accepts.
    let r_leaf = rule_leaf(fund, client_type, country);
    assert(compute_root(r_leaf, rule_index, rule_path) == rules_root, "not allowed by fund rules");

    // 4. A real purchase by a real wallet.
    assert((fund != 0) & (wallet != 0), "empty purchase");
}
