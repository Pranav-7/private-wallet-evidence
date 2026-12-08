// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IProofVerifier} from "./interfaces/IProofVerifier.sol";

/// @title WalletLedger
/// @notice A bank's digital asset wallet on a shared chain, reduced to what the
///         demo needs: tokenised deposits that clients mint from their ordinary
///         accounts, and units of tokenised funds they buy with those tokens,
///         payment and units moving together.
///
///         Two proofs guard it:
///
///         Proof 1, backed. A wallet mints only by proving that a debit in the
///         ledger root the bank last published took exactly that amount from
///         one of the client's ordinary accounts and earmarked it for that
///         wallet. The proof carries the debit's one-time marker; the ledger
///         records it and refuses it a second time. One debit, one mint.
///
///         Proof 2, allowed. A wallet buys fund units only by proving that it
///         holds a pass in the bank's live register, in date, whose client type
///         and country fit the rules the fund manager published for that fund.
///
///         The contract assembles every public input from its own state (the
///         published roots, the sender's wallet, the fund, the amount), so a
///         wallet cannot prove against inputs of its own choosing. The chain
///         never learns the account, the balance, the client's identity, type
///         or country. It learns that the rules held.
contract WalletLedger {
    uint256 internal constant FIELD_MODULUS =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 public constant MINT_INPUTS = 4;
    uint256 public constant BUY_INPUTS = 5;
    uint256 public constant MAX_PROOF_AGE = 15 minutes;

    struct Fund {
        address manager;
        bytes32 rulesRoot;
        bytes32 docHash;
        uint32 rulesVersion;
        uint256 unitPrice; // pence per unit
        bool active;
    }

    struct MintRecord {
        bytes32 wallet;
        uint256 amount;
        bytes32 nullifier;
        bytes32 ledgerRoot;
        uint32 ledgerVersion;
        uint64 at;
        bytes32 proofHash;
    }

    struct BuyRecord {
        bytes32 wallet;
        bytes32 fund;
        uint256 amount;
        uint256 units; // hundredths of a unit
        bytes32 registerRoot;
        uint32 registerVersion;
        bytes32 rulesRoot;
        uint32 rulesVersion;
        uint64 provedAt;
        uint64 at;
        bytes32 proofHash;
    }

    address public immutable bank;
    IProofVerifier public immutable mintVerifier;
    IProofVerifier public immutable buyVerifier;

    mapping(bytes32 wallet => address) public accountOf;
    mapping(address account => bytes32) public walletOf;
    mapping(bytes32 wallet => uint256) public tokensOf;
    mapping(bytes32 fund => mapping(bytes32 wallet => uint256)) public unitsOf;
    mapping(bytes32 fund => uint256) public fundTokens;
    mapping(bytes32 fund => Fund) private _funds;
    mapping(bytes32 nullifier => bool) public spent;
    uint256 public totalMinted;

    bytes32 public ledgerRoot;
    uint32 public ledgerVersion;
    bytes32 public registerRoot;
    uint32 public registerVersion;

    MintRecord[] private _mints;
    BuyRecord[] private _buys;

    event WalletRegistered(bytes32 indexed wallet, address account);
    event LedgerRootPublished(uint32 indexed version, bytes32 root);
    event RegisterRootPublished(uint32 indexed version, bytes32 root);
    event FundRegistered(bytes32 indexed fund, address manager, uint256 unitPrice);
    event FundRulesPublished(bytes32 indexed fund, uint32 indexed version, bytes32 root, bytes32 docHash);
    event Minted(uint256 indexed index, bytes32 indexed wallet, uint256 amount, bytes32 nullifier, bytes32 proofHash);
    event Bought(uint256 indexed index, bytes32 indexed wallet, bytes32 indexed fund, uint256 amount, uint256 units, bytes32 proofHash);

    error NotBank();
    error NotFundManager(bytes32 fund);
    error UnknownWallet(address account);
    error UnknownFund(bytes32 fund);
    error NoLedgerRoot();
    error NoRegister();
    error NoFundRules(bytes32 fund);
    error ZeroAmount();
    error DebitAlreadyUsed(bytes32 nullifier);
    error InsufficientTokens(uint256 available, uint256 needed);
    error ProofFromFuture(uint64 provedAt);
    error ProofTooOld(uint256 age, uint256 maxAge);
    error InvalidProof();

    modifier onlyBank() {
        if (msg.sender != bank) revert NotBank();
        _;
    }

    constructor(address bank_, IProofVerifier mintVerifier_, IProofVerifier buyVerifier_) {
        bank = bank_;
        mintVerifier = mintVerifier_;
        buyVerifier = buyVerifier_;
    }

    // ── The bank ─────────────────────────────────────────────────────────

    function registerWallet(bytes32 wallet, address account) external onlyBank {
        accountOf[wallet] = account;
        walletOf[account] = wallet;
        emit WalletRegistered(wallet, account);
    }

    /// @notice Root of the core ledger's wallet-funding debits. The debits themselves stay at the bank.
    function publishLedgerRoot(bytes32 root) external onlyBank {
        ledgerRoot = root;
        ledgerVersion += 1;
        emit LedgerRootPublished(ledgerVersion, root);
    }

    /// @notice Root of the live client passes. A revoked pass is left out of the next root.
    function publishRegisterRoot(bytes32 root) external onlyBank {
        registerRoot = root;
        registerVersion += 1;
        emit RegisterRootPublished(registerVersion, root);
    }

    function registerFund(bytes32 fund, address manager, uint256 unitPrice) external onlyBank {
        Fund storage f = _funds[fund];
        f.manager = manager;
        f.unitPrice = unitPrice;
        f.active = true;
        emit FundRegistered(fund, manager, unitPrice);
    }

    // ── Fund managers ────────────────────────────────────────────────────

    /// @notice A fund manager publishes who may buy the fund: only a root and a document hash.
    function publishFundRules(bytes32 fund, bytes32 root, bytes32 docHash) external {
        Fund storage f = _funds[fund];
        if (!f.active) revert UnknownFund(fund);
        if (msg.sender != f.manager) revert NotFundManager(fund);
        f.rulesRoot = root;
        f.docHash = docHash;
        f.rulesVersion += 1;
        emit FundRulesPublished(fund, f.rulesVersion, root, docHash);
    }

    // ── Wallets ──────────────────────────────────────────────────────────

    /// @notice Proof 1, backed: mints tokenised deposits against a published debit, once.
    function mint(uint256 amount, bytes32 nullifier, bytes calldata proof) external {
        bytes32 wallet = _walletOf(msg.sender);
        if (amount == 0) revert ZeroAmount();
        if (ledgerRoot == bytes32(0)) revert NoLedgerRoot();
        if (spent[nullifier]) revert DebitAlreadyUsed(nullifier);
        _verify(mintVerifier, proof, mintInputs(ledgerRoot, amount, wallet, nullifier));

        spent[nullifier] = true;
        tokensOf[wallet] += amount;
        totalMinted += amount;
        _mints.push(MintRecord(wallet, amount, nullifier, ledgerRoot, ledgerVersion, uint64(block.timestamp), keccak256(proof)));
        emit Minted(_mints.length - 1, wallet, amount, nullifier, keccak256(proof));
    }

    /// @notice Proof 2, allowed: buys fund units with tokens. Payment and units move together, or neither.
    function buy(bytes32 fund, uint256 amount, uint64 provedAt, bytes calldata proof) external {
        bytes32 wallet = _walletOf(msg.sender);
        Fund memory f = _funds[fund];
        if (!f.active) revert UnknownFund(fund);
        if (f.rulesRoot == bytes32(0)) revert NoFundRules(fund);
        if (registerRoot == bytes32(0)) revert NoRegister();
        if (amount == 0) revert ZeroAmount();
        if (provedAt > block.timestamp) revert ProofFromFuture(provedAt);
        if (block.timestamp - provedAt > MAX_PROOF_AGE) revert ProofTooOld(block.timestamp - provedAt, MAX_PROOF_AGE);
        if (tokensOf[wallet] < amount) revert InsufficientTokens(tokensOf[wallet], amount);
        _verify(buyVerifier, proof, buyInputs(registerRoot, f.rulesRoot, fund, wallet, provedAt));

        uint256 units = (amount * 100) / f.unitPrice;
        tokensOf[wallet] -= amount;
        fundTokens[fund] += amount;
        unitsOf[fund][wallet] += units;
        _buys.push(
            BuyRecord(wallet, fund, amount, units, registerRoot, registerVersion, f.rulesRoot, f.rulesVersion, provedAt, uint64(block.timestamp), keccak256(proof))
        );
        emit Bought(_buys.length - 1, wallet, fund, amount, units, keccak256(proof));
    }

    // ── Views ────────────────────────────────────────────────────────────

    /// @notice mint_backing's public inputs, in circuit order, as this contract assembles them.
    function mintInputs(bytes32 root, uint256 amount, bytes32 wallet, bytes32 nullifier) public pure returns (bytes32[] memory inputs) {
        inputs = new bytes32[](MINT_INPUTS);
        inputs[0] = root;
        inputs[1] = bytes32(amount);
        inputs[2] = _field(wallet);
        inputs[3] = nullifier;
    }

    /// @notice buy_eligibility's public inputs, in circuit order, as this contract assembles them.
    function buyInputs(bytes32 register, bytes32 rules, bytes32 fund, bytes32 wallet, uint64 provedAt)
        public
        pure
        returns (bytes32[] memory inputs)
    {
        inputs = new bytes32[](BUY_INPUTS);
        inputs[0] = register;
        inputs[1] = rules;
        inputs[2] = _field(fund);
        inputs[3] = _field(wallet);
        inputs[4] = bytes32(uint256(provedAt));
    }

    /// @notice Re-assembles the public inputs of a recorded mint, for anyone replaying it.
    function mintInputsOf(uint256 index) external view returns (bytes32[] memory) {
        MintRecord memory m = _mints[index];
        return mintInputs(m.ledgerRoot, m.amount, m.wallet, m.nullifier);
    }

    /// @notice Re-assembles the public inputs of a recorded purchase, for anyone replaying it.
    function buyInputsOf(uint256 index) external view returns (bytes32[] memory) {
        BuyRecord memory b = _buys[index];
        return buyInputs(b.registerRoot, b.rulesRoot, b.fund, b.wallet, b.provedAt);
    }

    function mintCount() external view returns (uint256) {
        return _mints.length;
    }

    function buyCount() external view returns (uint256) {
        return _buys.length;
    }

    function mintAt(uint256 index) external view returns (MintRecord memory) {
        return _mints[index];
    }

    function buyAt(uint256 index) external view returns (BuyRecord memory) {
        return _buys[index];
    }

    function fundOf(bytes32 fund) external view returns (Fund memory) {
        return _funds[fund];
    }

    // ── Internals ────────────────────────────────────────────────────────

    function _verify(IProofVerifier verifier, bytes calldata proof, bytes32[] memory inputs) private view {
        try verifier.verify(proof, inputs) returns (bool ok) {
            if (!ok) revert InvalidProof();
        } catch {
            revert InvalidProof();
        }
    }

    function _field(bytes32 v) private pure returns (bytes32) {
        return bytes32(uint256(v) % FIELD_MODULUS);
    }

    function _walletOf(address account) private view returns (bytes32 w) {
        w = walletOf[account];
        if (w == bytes32(0)) revert UnknownWallet(account);
    }
}
