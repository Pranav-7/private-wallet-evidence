/**
 * Local development chain only. Contracts are compiled with solc-js
 * (scripts/compile.mjs), so Hardhat is used purely as the JSON-RPC node.
 */
module.exports = {
  solidity: '0.8.28',
  networks: {
    hardhat: {
      chainId: 31337,
      // The generated UltraHonk verifier is large; it is split into linked
      // libraries, but a local node should never refuse it.
      allowUnlimitedContractSize: true,
      blockGasLimit: 60_000_000,
      mining: { auto: true },
      accounts: { mnemonic: 'test test test test test test test test test test test junk', count: 10 },
    },
  },
};
