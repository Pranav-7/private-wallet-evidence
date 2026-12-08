// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Interface of the UltraHonk verifiers generated from the mint_backing and buy_eligibility circuits.
interface IProofVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}
