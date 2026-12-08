
import { getRequiredEnv, loadRootEnv } from '../config/root-env';

loadRootEnv();

import { createInterface } from 'readline/promises';
import { stdin, stdout } from 'process';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';

import { User } from '../modules/users/entities/user.entity';
import { AuditLog } from '../modules/audit/entities/audit-log.entity';

import { Role } from '../shared/enums/role.enum';
import { UserStatus } from '../shared/enums/user-status.enum';

const dbPort = Number(getRequiredEnv('DB_PORT'));
const dbSsl = getRequiredEnv('DB_SSL').toLowerCase();
if (!Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535) {
  throw new Error('DB_PORT must be a valid TCP port.');
}
if (!['true', 'false'].includes(dbSsl)) {
  throw new Error('DB_SSL must be true or false.');
}

const dataSource = new DataSource({
  type: 'postgres',
  host: getRequiredEnv('DB_HOST'),
  port: dbPort,
  username: getRequiredEnv('DB_USER'),
  password: getRequiredEnv('DB_PASSWORD'),
  database: getRequiredEnv('DB_NAME'),
  ssl: dbSsl === 'true' ? { rejectUnauthorized: true } : false,
  entities: [User, AuditLog],
  synchronize: false,
  logging: false,
});

async function askHiddenPassword(
  message: string,
): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error(
      'Run this command in an interactive terminal.',
    );
  }

  stdout.write(message);

  return new Promise((resolve, reject) => {
    let password = '';

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    const cleanup = () => {
      stdin.removeListener('data', handleInput);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };

    const handleInput = (key: string) => {
      if (key === '\u0003') {
        cleanup();
        reject(new Error('Operation cancelled.'));
        return;
      }

      if (key === '\r' || key === '\n') {
        cleanup();
        resolve(password);
        return;
      }

      if (key === '\u007f' || key === '\b') {
        password = password.slice(0, -1);
        return;
      }

      if (key.length === 1 && key >= ' ') {
        password += key;
      }
    };

    stdin.on('data', handleInput);
  });
}

async function main() {
  let connectionInitialized = false;

  try {
    if (!process.env.DB_PASSWORD) {
      throw new Error(
        'DB_PASSWORD is missing from the repository root .env',
      );
    }

    await dataSource.initialize();
    connectionInitialized = true;

    console.log('\nDUROZEN Accountant Password Setup\n');

    const rl = createInterface({
      input: stdin,
      output: stdout,
    });

    const email = (
      await rl.question('Enter accountant email: ')
    )
      .trim()
      .toLowerCase();

    rl.close();

    if (!email) {
      throw new Error('Email is required.');
    }

    const newPassword = await askHiddenPassword(
      'Enter new password (minimum 6 characters): ',
    );

    const confirmPassword = await askHiddenPassword(
      'Confirm new password: ',
    );

    if (newPassword.length < 6) {
      throw new Error(
        'Password must contain at least 6 characters.',
      );
    }

    if (newPassword.length > 128) {
      throw new Error(
        'Password cannot exceed 128 characters.',
      );
    }

    if (newPassword !== confirmPassword) {
      throw new Error('Passwords do not match.');
    }

    await dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const auditRepository = manager.getRepository(AuditLog);

      const accountant = await userRepository.findOne({
        where: {
          email,
          role: Role.ACCOUNTANT,
          status: UserStatus.ACTIVE,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (!accountant) {
        throw new Error(
          'No active accountant account found for that email.',
        );
      }

      const isSamePassword = await bcrypt.compare(
        newPassword,
        accountant.password_hash,
      );

      if (isSamePassword) {
        throw new Error(
          'New password must be different from the existing password.',
        );
      }

      const oldTokenVersion = accountant.token_version || 0;

      accountant.password_hash = await bcrypt.hash(
        newPassword,
        12,
      );

      accountant.token_version = oldTokenVersion + 1;

      await userRepository.save(accountant);

      const auditEntry = auditRepository.create({
        user_id: null,
        action: 'ACCOUNTANT_PASSWORD_SET_VIA_CLI',
        entity_type: 'USER',
        entity_id: accountant.id,
        old_values: {
          token_version: oldTokenVersion,
        },
        new_values: {
          token_version: accountant.token_version,
          password_reset_method: 'CLI',
          sessions_invalidated: true,
        },
        ip_address: null,
      });

      await auditRepository.save(auditEntry);

      console.log('\nAccountant:', accountant.email);
    });

    console.log('\nPassword updated successfully.');
    console.log('Existing sessions have been invalidated.');
    console.log('Audit event recorded.');
    console.log('The accountant can now log in.');
  } finally {
    if (connectionInitialized) {
      await dataSource.destroy();
    }
  }
}

main().catch((error) => {
  console.error('\nPassword setup failed:', error.message);
  process.exitCode = 1;
});
