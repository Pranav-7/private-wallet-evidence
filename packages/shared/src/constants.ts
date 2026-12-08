/** BN254 scalar field modulus. Every value that enters a circuit is reduced into this field. */
export const FIELD_MODULUS = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Tree depths. Must match the circuits. */
export const LEDGER_DEPTH = 6; // 64 wallet-funding debits per published ledger root
export const REGISTER_DEPTH = 6; // 64 live client passes
export const RULES_DEPTH = 4; // 16 allowed (client type, country) pairs per fund

/** Money is in pence. Fund units are counted in hundredths of a unit. */
export const MINOR_UNITS = 2;

/** Client types a bank records at onboarding. Illustrative categories only. */
export const CLIENT_TYPE = {
  PROFESSIONAL: 1,
  ELIGIBLE_COUNTERPARTY: 2,
  RETAIL: 3,
} as const;

export const CLIENT_TYPE_LABEL: Record<number, string> = {
  1: 'Professional client',
  2: 'Eligible counterparty',
  3: 'Retail client',
};

/** ISO 3166-1 numeric country codes. */
export const COUNTRY = {
  GB: 826,
  IE: 372,
  FR: 250,
} as const;

export const COUNTRY_LABEL: Record<number, string> = {
  826: 'United Kingdom',
  372: 'Ireland',
  250: 'France',
};

/** Longest a purchase proof may wait between being generated and being submitted. Mirrors WalletLedger. */
export const MAX_PROOF_AGE_SECONDS = 15 * 60;
