import { describe, expect, it, vi } from 'vitest';
import { EmployeeDataEncryptionService } from './employee-data-encryption.service';

const ENCRYPTION_KEY_ENV = 'EMPLOYEE_DATA_ENCRYPTION_KEY';
const VALID_KEY = Buffer.alloc(32, 0x5a).toString('base64');

function createService(key?: string): EmployeeDataEncryptionService {
  const configService = {
    get: vi.fn((name: string) =>
      name === ENCRYPTION_KEY_ENV ? key : undefined,
    ),
  };
  return new EmployeeDataEncryptionService(configService as never);
}

function tamperSegment(value: string, segmentIndex: number): string {
  const parts = value.split(':');
  const segment = Buffer.from(parts[segmentIndex], 'base64');
  segment[0] ^= 0x01;
  parts[segmentIndex] = segment.toString('base64');
  return parts.join(':');
}

describe('EmployeeDataEncryptionService', () => {
  it('encrypts and decrypts with the versioned format', () => {
    const service = createService(VALID_KEY);
    const encrypted = service.encrypt('employee-sensitive-value');
    const parts = encrypted.split(':');

    expect(parts).toHaveLength(5);
    expect(parts[0]).toBe('enc');
    expect(parts[1]).toBe('v1');
    expect(Buffer.from(parts[2], 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[3], 'base64')).toHaveLength(16);
    expect(service.decrypt(encrypted)).toBe('employee-sensitive-value');
  });

  it('uses a fresh IV for the same plaintext', () => {
    const service = createService(VALID_KEY);
    const first = service.encrypt('same-value');
    const second = service.encrypt('same-value');

    expect(first).not.toBe(second);
    expect(first.split(':')[2]).not.toBe(second.split(':')[2]);
  });

  it('rejects a missing encryption key', () => {
    expect(() => createService()).toThrow(
      'EMPLOYEE_DATA_ENCRYPTION_KEY is required',
    );
  });

  it('rejects an invalid encryption key length', () => {
    const shortKey = Buffer.alloc(31, 0x5a).toString('base64');

    expect(() => createService(shortKey)).toThrow(
      'EMPLOYEE_DATA_ENCRYPTION_KEY must be a Base64-encoded 32-byte key',
    );
  });

  it('rejects a non-canonical Base64 encryption key', () => {
    const nonCanonicalKey = VALID_KEY.replace(/=$/, '');

    expect(() => createService(nonCanonicalKey)).toThrow(
      'EMPLOYEE_DATA_ENCRYPTION_KEY must be a Base64-encoded 32-byte key',
    );
  });

  it('rejects tampered ciphertext', () => {
    const service = createService(VALID_KEY);
    const encrypted = service.encrypt('employee-sensitive-value');

    expect(() => service.decrypt(tamperSegment(encrypted, 4))).toThrow();
  });

  it('rejects a tampered authentication tag', () => {
    const service = createService(VALID_KEY);
    const encrypted = service.encrypt('employee-sensitive-value');

    expect(() => service.decrypt(tamperSegment(encrypted, 3))).toThrow();
  });

  it('rejects unsupported ciphertext versions', () => {
    const service = createService(VALID_KEY);

    expect(() => service.decrypt('enc:v2:AA==:AA==:AA==')).toThrow(
      'Invalid encrypted value format',
    );
  });

  it('rejects non-string ciphertext input', () => {
    const service = createService(VALID_KEY);

    expect(() => service.decrypt(123 as never)).toThrow(TypeError);
  });

  it('rejects empty and malformed inputs', () => {
    const service = createService(VALID_KEY);

    expect(() => service.encrypt('')).toThrow(TypeError);
    expect(() => service.encrypt(undefined as never)).toThrow(TypeError);
    expect(() => service.decrypt('')).toThrow(TypeError);
    expect(() => service.decrypt('not-encrypted')).toThrow(
      'Invalid encrypted value format',
    );
    expect(() => service.decrypt('enc:v1:bad!:bad!:bad!')).toThrow();
  });
});
