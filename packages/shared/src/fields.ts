import { keccak256, pad, toBytes, toHex, type Hex } from 'viem';
import { FIELD_MODULUS } from './constants';

/** Reduces any non-negative integer into the BN254 scalar field. */
export function toField(value: bigint | number | Hex): bigint {
  const v = BigInt(value);
  if (v < 0n) throw new RangeError('Field elements must be non-negative');
  return v % FIELD_MODULUS;
}

/** 32-byte, 0x-prefixed big-endian form (accepted by both Noir and Solidity). */
export function fieldHex(value: bigint): Hex {
  return pad(toHex(value), { size: 32 });
}

export function fieldToBytes(value: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = value;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function bytesToField(bytes: Uint8Array): bigint {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

/** Deterministic pseudo-random field element from a label (demo salts are reproducible). */
export function labelledSalt(label: string): bigint {
  return toField(keccak256(toBytes(`salt:${label}`)));
}

/** Maps an identifier (account number, debit reference) into the field. Never 0. */
export function textField(value: string): bigint {
  const normalised = value.normalize('NFC').trim().toUpperCase();
  if (normalised === '') throw new Error('Empty identifier');
  const h = toField(keccak256(toBytes(normalised)));
  return h === 0n ? 1n : h;
}
