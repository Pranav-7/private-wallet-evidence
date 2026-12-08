/** A Poseidon2 hash over BN254 field elements. Injected so the shared code stays runtime-agnostic. */
export type Poseidon2 = (inputs: bigint[]) => Promise<bigint>;
