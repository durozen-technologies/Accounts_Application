import { describe, expect, it } from 'vitest';
import { validateGSTINFormat } from './indian-states.constant';

describe('validateGSTINFormat', () => {
  it('accepts 15 alphanumeric characters without registration or checksum checks', () => {
    expect(validateGSTINFormat('abcdefghijklmno')).toEqual({
      valid: true,
    });
  });

  it('requires exactly 15 characters', () => {
    expect(validateGSTINFormat('ABC123')).toEqual({
      valid: false,
      error: 'GSTIN must be exactly 15 characters.',
    });
  });

  it('rejects whitespace and special characters', () => {
    expect(validateGSTINFormat('ABCDEFGHIJKLMN!')).toEqual({
      valid: false,
      error: 'GSTIN may contain only letters and numbers.',
    });
  });
});
