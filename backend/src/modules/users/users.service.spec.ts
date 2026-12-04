import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './users.service';

describe('UsersService authentication projections', () => {
  it('does not select optional user columns during authentication lookups', async () => {
    const repository = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const service = new UsersService(
      repository as any,
      {} as any,
      {} as any,
    );

    await service.findByEmailForAuthentication('user@example.com');
    await service.findByIdForAuthentication('user-id');

    expect(repository.findOne).toHaveBeenCalledTimes(2);
    for (const call of repository.findOne.mock.calls) {
      expect(call[0].select).not.toContain(
        'reversal_page_permissions',
      );
      expect(call[0].select).toContain('token_version');
    }
  });
});
