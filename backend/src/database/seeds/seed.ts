import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';

import { getRequiredEnv, loadRootEnv } from '../../config/root-env';
import { User } from '../../modules/users/entities/user.entity';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';

loadRootEnv();

async function runSeed(): Promise<void> {
  const email = (process.env.SUPERADMIN_EMAIL || 'founder@durozen.in')
    .trim()
    .toLowerCase();
  const password = getRequiredEnv('SUPERADMIN_PASSWORD');
  const name = (process.env.SUPERADMIN_NAME || 'Founder').trim();

  if (password.length < 8) {
    throw new Error('SUPERADMIN_PASSWORD must be at least 8 characters.');
  }

  const dbPort = Number(process.env.DB_PORT || 5432);
  const dbSsl = (process.env.DB_SSL || 'false').toLowerCase() === 'true';

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: dbPort,
    username: getRequiredEnv('DB_USER'),
    password: getRequiredEnv('DB_PASSWORD'),
    database: getRequiredEnv('DB_NAME'),
    ssl: dbSsl ? { rejectUnauthorized: true } : false,
    entities: [User],
    synchronize: false,
  });

  try {
    await dataSource.initialize();
    const userRepo = dataSource.getRepository(User);

    const existing = await userRepo.findOne({ where: { email } });
    if (existing) {
      console.log(`Superadmin user already exists: ${email}`);
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const superadmin = userRepo.create({
      name,
      email,
      password_hash: passwordHash,
      role: Role.CEO,
      status: UserStatus.ACTIVE,
    });

    await userRepo.save(superadmin);
    console.log(`Created superadmin user (${Role.CEO}): ${email}`);
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

runSeed().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error('Superadmin seeding failed:', message);
  process.exit(1);
});
