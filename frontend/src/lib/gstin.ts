const GSTIN_CHECKSUM_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function hasValidGSTINChecksum(gstin: string): boolean {
  const value = gstin.trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) {
    return false;
  }

  let total = 0;
  let factor = 2;
  for (let index = value.length - 2; index >= 0; index--) {
    const product = GSTIN_CHECKSUM_ALPHABET.indexOf(value[index]) * factor;
    total += Math.floor(product / GSTIN_CHECKSUM_ALPHABET.length) + (product % GSTIN_CHECKSUM_ALPHABET.length);
    factor = factor === 2 ? 1 : 2;
  }

  const expected =
    GSTIN_CHECKSUM_ALPHABET[
      (GSTIN_CHECKSUM_ALPHABET.length - (total % GSTIN_CHECKSUM_ALPHABET.length)) %
        GSTIN_CHECKSUM_ALPHABET.length
    ];
  return value[14] === expected;
}
