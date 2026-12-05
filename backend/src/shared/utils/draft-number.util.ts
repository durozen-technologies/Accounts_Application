import { ConflictException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { EntityManager } from 'typeorm';

export async function generateDraftNumber(
  manager: EntityManager,
): Promise<string> {
  await manager.query(
    `SELECT pg_advisory_xact_lock(hashtext($1))`,
    ['accounts_software_draft_number_generation'],
  );

  const rows: Array<{ draft_number: string }> = await manager.query(`
    SELECT draft_number FROM vendor_bills WHERE draft_number IS NOT NULL
    UNION
    SELECT draft_number FROM expenses WHERE draft_number IS NOT NULL
  `);
  const usedNumbers = new Set(rows.map((row) => row.draft_number));
  const start = randomInt(1_000_000);

  for (let offset = 0; offset < 1_000_000; offset += 1) {
    const digits = String((start + offset) % 1_000_000).padStart(6, '0');
    const draftNumber = `DRAFT-${digits}`;

    if (!usedNumbers.has(draftNumber)) {
      return draftNumber;
    }
  }

  throw new ConflictException('No unique draft numbers are available');
}
