import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ENCRYPTION_KEY_ENV = 'EMPLOYEE_DATA_ENCRYPTION_KEY';
const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

@Injectable()
export class EmployeeDataEncryptionService {
  private readonly key: Buffer;

  constructor(configService: ConfigService) {
    const encodedKey = configService.get<string>(ENCRYPTION_KEY_ENV);
    if (!encodedKey) {
      throw new Error(`${ENCRYPTION_KEY_ENV} is required`);
    }

    const key = Buffer.from(encodedKey, 'base64');
    if (key.length !== KEY_LENGTH || key.toString('base64') !== encodedKey) {
      throw new Error(`${ENCRYPTION_KEY_ENV} must be a Base64-encoded 32-byte key`);
    }

    this.key = key;
  }

  encrypt(plaintext: string): string {
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new TypeError('Plaintext must be a non-empty string');
    }

    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ENCRYPTION_ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);

    return [
      'enc',
      'v1',
      iv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  decrypt(encryptedValue: string): string {
    if (typeof encryptedValue !== 'string' || encryptedValue.length === 0) {
      throw new TypeError('Encrypted value must be a non-empty string');
    }

    const parts = encryptedValue.split(':');
    if (
      parts.length !== 5 ||
      parts[0] !== 'enc' ||
      parts[1] !== 'v1'
    ) {
      throw new Error('Invalid encrypted value format');
    }

    const iv = this.decodeBase64(parts[2], 'IV');
    const authTag = this.decodeBase64(parts[3], 'authentication tag');
    const ciphertext = this.decodeBase64(parts[4], 'ciphertext');
    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error('Invalid encrypted value format');
    }

    const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, this.key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  }

  private decodeBase64(value: string, segment: string): Buffer {
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length === 0 || decoded.toString('base64') !== value) {
      throw new Error(`Invalid encrypted value ${segment}`);
    }
    return decoded;
  }
}
