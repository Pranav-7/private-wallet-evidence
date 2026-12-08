import type { Poseidon2 } from './hash';

export interface MembershipWitness {
  leafIndex: number;
  path: bigint[];
  root: bigint;
}

/**
 * Fixed-depth Merkle tree hashed with Poseidon2, the same way the circuit
 * recomputes roots. Empty slots hold 0. Used for the bank's ledger of
 * wallet-funding debits, its register of client passes and each fund's rules.
 */
export class MerkleTree {
  private readonly leaves: bigint[];
  private levels: bigint[][] = [];
  private zeros: bigint[] = [];

  private constructor(
    private readonly hash: Poseidon2,
    readonly depth: number,
  ) {
    this.leaves = new Array<bigint>(2 ** depth).fill(0n);
  }

  static async create(hash: Poseidon2, depth: number): Promise<MerkleTree> {
    const tree = new MerkleTree(hash, depth);
    tree.zeros = [0n];
    for (let i = 0; i < depth; i++) tree.zeros.push(await hash([tree.zeros[i], tree.zeros[i]]));
    await tree.rebuild();
    return tree;
  }

  /** A copy with the same leaves, for "what if" checks that must not touch the original. */
  async clone(): Promise<MerkleTree> {
    const copy = await MerkleTree.create(this.hash, this.depth);
    this.leaves.forEach((l, i) => (copy.leaves[i] = l));
    await copy.rebuild();
    return copy;
  }

  get capacity(): number {
    return this.leaves.length;
  }

  get root(): bigint {
    return this.levels[this.depth][0];
  }

  /** Index of the first empty slot. */
  get nextFree(): number {
    const i = this.leaves.findIndex((l) => l === 0n);
    if (i < 0) throw new Error('Tree is full');
    return i;
  }

  leafAt(index: number): bigint {
    return this.leaves[index];
  }

  async set(index: number, leaf: bigint): Promise<void> {
    if (!Number.isInteger(index) || index < 0 || index >= this.capacity) throw new RangeError(`Leaf index ${index} out of range`);
    this.leaves[index] = leaf;
    await this.rebuild();
  }

  witness(index: number): MembershipWitness {
    if (!this.leaves[index]) throw new Error(`No leaf at index ${index}`);
    const path: bigint[] = [];
    let i = index;
    for (let level = 0; level < this.depth; level++) {
      path.push(this.levels[level][i ^ 1]);
      i >>= 1;
    }
    return { leafIndex: index, path, root: this.root };
  }

  /** Recomputes a root from a leaf and its witness, exactly as the circuit does. */
  static async computeRoot(hash: Poseidon2, leaf: bigint, leafIndex: number, path: bigint[]): Promise<bigint> {
    let node = leaf;
    for (let level = 0; level < path.length; level++) {
      node = ((leafIndex >> level) & 1) === 0 ? await hash([node, path[level]]) : await hash([path[level], node]);
    }
    return node;
  }

  private async rebuild(): Promise<void> {
    const levels: bigint[][] = [this.leaves.slice()];
    for (let level = 0; level < this.depth; level++) {
      const below = levels[level];
      const next: bigint[] = [];
      for (let i = 0; i < below.length; i += 2) {
        const [l, r] = [below[i], below[i + 1]];
        next.push(l === this.zeros[level] && r === this.zeros[level] ? this.zeros[level + 1] : await this.hash([l, r]));
      }
      levels.push(next);
    }
    this.levels = levels;
  }
}
