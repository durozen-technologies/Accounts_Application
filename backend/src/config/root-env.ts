import { resolve } from 'node:path';
import * as dotenv from 'dotenv';

export const ROOT_ENV_PATH = resolve(__dirname, '..', '..', '..', '.env');

export function loadRootEnv(): void {
  dotenv.config({ path: ROOT_ENV_PATH });
}

export function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be configured.`);
  }
  return value;
}
