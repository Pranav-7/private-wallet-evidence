import { MINOR_UNITS } from './constants';

/** "250000.00" -> 25000000n minor units. Rejects anything that is not a plain decimal. */
export function toMinorUnits(amount: string, decimals = MINOR_UNITS): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match || (match[2] ?? '').length > decimals) throw new Error(`Invalid amount: ${amount}`);
  return BigInt(match[1]) * 10n ** BigInt(decimals) + BigInt((match[2] ?? '').padEnd(decimals, '0') || '0');
}

/** 25000000n -> "250,000.00" */
export function formatMinorUnits(value: bigint, decimals = MINOR_UNITS): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toLocaleString('en-GB');
  return `${negative ? '-' : ''}${whole}.${(abs % base).toString().padStart(decimals, '0')}`;
}
