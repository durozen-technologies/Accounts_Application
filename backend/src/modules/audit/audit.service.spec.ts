import { describe, expect, it, vi } from 'vitest';
import { AuditLog } from './entities/audit-log.entity';
import { AuditService } from './audit.service';

describe('AuditService.log', () => {
  it('redacts employee sensitive and compensation values', async () => {
    const manager = {
      create: vi.fn((_entity: unknown, values: unknown) => values),
      save: vi.fn(async (_entity: unknown, entry: unknown) => entry),
    };
    const service = new AuditService({} as never);

    await service.log(
      {
        user_id: 'actor-user-id',
        action: 'UPDATE_EMPLOYEE_SENSITIVE_INFO',
        entity_type: 'EMPLOYEE',
        entity_id: 'employee-id',
        old_values: {
          pan: 'secret-pan',
          bank_account_number: 'secret-account',
          basic_salary: 5000,
          incentives: 100,
        },
        new_values: {
          pan: 'new-secret-pan',
          bank_account_number: 'new-secret-account',
          basic_salary: 6000,
          incentives: 200,
        },
      },
      manager as never,
    );

    expect(manager.create).toHaveBeenCalledWith(
      AuditLog,
      expect.objectContaining({
        old_values: {
          pan: '[REDACTED]',
          bank_account_number: '[REDACTED]',
          basic_salary: '[REDACTED]',
          incentives: '[REDACTED]',
        },
        new_values: {
          pan: '[REDACTED]',
          bank_account_number: '[REDACTED]',
          basic_salary: '[REDACTED]',
          incentives: '[REDACTED]',
        },
      }),
    );
    expect(JSON.stringify(manager.create.mock.calls[0][1])).not.toContain(
      'secret-',
    );
  });
});
