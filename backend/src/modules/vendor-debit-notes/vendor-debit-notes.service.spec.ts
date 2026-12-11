import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationPipe } from '@nestjs/common';

import { BillStatus } from '../../shared/enums/bill-status.enum';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { VendorDebitNote } from './entities/vendor-debit-note.entity';
import { VendorDebitNotesService } from './vendor-debit-notes.service';
import { VendorDebitNotesQueryDto } from './dto/vendor-debit-notes-query.dto';
import type { CreateVendorDebitNoteDto } from './dto/create-vendor-debit-note.dto';

const userId = 'user-id';
const actor = { name: 'Audit Actor', role: 'CEO' };
const vendor = { id: 'vendor-id', name: 'Example Vendor' };

function createHarness() {
  const financialYear = {
    id: 'financial-year-id',
    name: '2026-2027',
    status: FinancialYearStatus.ACTIVE,
    start_date: '2026-04-01',
    end_date: '2027-03-31',
  };
  const bill = {
    id: 'bill-id',
    vendor_id: vendor.id,
    status: BillStatus.POSTED,
    balance_due: 1000,
    total_amount: 1000,
    taxable_amount: 1000,
    cgst_amount: 90,
    sgst_amount: 90,
    igst_amount: 0,
    amount_paid: 0,
    items: [{ taxable_value: 1000, account_id: 'purchase-account-id' }],
  };
  const note = {
    id: 'note-id',
    note_number: 'VDN/2026-2027/00001',
    vendor_id: vendor.id,
    bill_id: bill.id,
    note_date: new Date('2026-05-01T00:00:00.000Z'),
    reason: 'Returned goods',
    taxable_amount: 100,
    cgst_amount: 9,
    sgst_amount: 9,
    igst_amount: 0,
    total_amount: 118,
    status: 'DRAFT',
    journal_entry_id: null,
    financial_year_id: financialYear.id,
    created_by_id: userId,
  };
  const sequenceQueryBuilder = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getRawOne: vi.fn().mockResolvedValue({ sequence: 0 }),
  };
  const listQueryBuilder = {
    leftJoinAndSelect: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    take: vi.fn().mockReturnThis(),
    getCount: vi.fn().mockResolvedValue(0),
    getMany: vi.fn().mockResolvedValue([]),
  };
  const postingBillQueryBuilder = {
    leftJoinAndSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    getOne: vi.fn().mockResolvedValue(bill),
  };
  const manager = {
    findOne: vi.fn(async (entity: unknown) => {
      if (entity === FinancialYear) return financialYear;
      if (entity === VendorBill) return bill;
      if (entity === VendorDebitNote) return note;
      if (entity === Vendor) return vendor;
      return null;
    }),
    query: vi.fn().mockResolvedValue([]),
    getRepository: vi.fn(() => ({
      createQueryBuilder: vi.fn(() => sequenceQueryBuilder),
    })),
    create: vi.fn((_entity: unknown, values: Record<string, unknown>) => ({
      ...values,
      id: 'created-note-id',
    })),
    createQueryBuilder: vi.fn(() => postingBillQueryBuilder),
    save: vi.fn(async (_entity: unknown, entity: unknown) => entity),
  };
  let rolledBack = false;
  const dataSource = {
    transaction: vi.fn(
      async (
        work: (transactionManager: typeof manager) => Promise<unknown>,
      ) => {
        try {
          return await work(manager);
        } catch (error) {
          rolledBack = true;
          throw error;
        }
      },
    ),
  };
  const auditService = {
    log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }),
  };
  const accountingService = {
    getAccountByCode: vi.fn(async (code: string) => ({
      id: `account-${code}`,
    })),
    postJournalEntry: vi.fn().mockResolvedValue({ id: 'journal-id' }),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
  };
  const debitNoteRepository = {
    createQueryBuilder: vi.fn(() => listQueryBuilder),
  };
  const service = new VendorDebitNotesService(
    debitNoteRepository as never,
    {} as never,
    dataSource as never,
    accountingService as never,
    auditService as never,
    notificationsService as never,
  );

  return {
    service,
    manager,
    dataSource,
    auditService,
    accountingService,
    notificationsService,
    listQueryBuilder,
    note,
    bill,
    wasRolledBack: () => rolledBack,
  };
}

const createDto = {
  bill_id: 'bill-id',
  note_date: '2026-05-01',
  reason: 'Returned goods',
  amount: 118,
} as CreateVendorDebitNoteDto;

describe('VendorDebitNotesQueryDto', () => {
  it('preserves query parameters through the global whitelist validation pipe', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });

    await expect(
      pipe.transform(
        {
          page: '2',
          limit: '20',
          status: 'POSTED',
          search: 'Example',
        },
        { type: 'query', metatype: VendorDebitNotesQueryDto },
      ),
    ).resolves.toEqual({
      page: '2',
      limit: '20',
      status: 'POSTED',
      search: 'Example',
    });
  });
});

describe('VendorDebitNotesService audit logging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('audits a successfully created note inside its transaction', async () => {
    const harness = createHarness();

    await harness.service.create(createDto, userId, actor);

    expect(harness.auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: userId,
        action: 'CREATE_VENDOR_DEBIT_NOTE',
        entity_type: 'VENDOR_DEBIT_NOTE',
        entity_id: 'created-note-id',
        new_values: expect.objectContaining({
          id: 'created-note-id',
          note_number: 'VDN/2026-2027/00001',
          vendor_id: vendor.id,
          vendor_name: vendor.name,
          user_name: actor.name,
          user_role: actor.role,
        }),
      }),
      harness.manager,
    );
  });

  it('rolls back note creation when audit logging fails', async () => {
    const harness = createHarness();
    harness.auditService.log.mockRejectedValue(new Error('audit unavailable'));

    await expect(
      harness.service.create(createDto, userId, actor),
    ).rejects.toThrow('audit unavailable');

    expect(harness.wasRolledBack()).toBe(true);
  });

  it('audits the status transition once inside the posting transaction', async () => {
    const harness = createHarness();

    await harness.service.post(harness.note.id, userId, actor);

    expect(harness.auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: userId,
        action: 'POST_VENDOR_DEBIT_NOTE',
        entity_type: 'VENDOR_DEBIT_NOTE',
        entity_id: harness.note.id,
        old_values: { status: 'DRAFT' },
        new_values: expect.objectContaining({
          id: harness.note.id,
          note_number: harness.note.note_number,
          vendor_id: vendor.id,
          vendor_name: vendor.name,
          bill_id: harness.note.bill_id,
          total_amount: harness.note.total_amount,
          journal_entry_id: 'journal-id',
          previous_status: 'DRAFT',
          status: 'POSTED',
          user_name: actor.name,
          user_role: actor.role,
        }),
      }),
      harness.manager,
    );
    expect(harness.bill.balance_due).toBe(882);

    await expect(
      harness.service.post(harness.note.id, userId, actor),
    ).rejects.toThrow('Only draft debit notes can be posted');
    expect(harness.auditService.log).toHaveBeenCalledTimes(1);
  });

  it('rolls back note posting when audit logging fails', async () => {
    const harness = createHarness();
    harness.auditService.log.mockRejectedValue(new Error('audit unavailable'));

    await expect(
      harness.service.post(harness.note.id, userId, actor),
    ).rejects.toThrow('audit unavailable');

    expect(harness.wasRolledBack()).toBe(true);
    expect(
      harness.notificationsService.notifyOtherRoleSafely,
    ).not.toHaveBeenCalled();
  });
});

describe('VendorDebitNotesService.findAll', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters by status and search while returning server pagination metadata', async () => {
    const harness = createHarness();
    harness.listQueryBuilder.getCount.mockResolvedValue(51);
    harness.listQueryBuilder.getMany.mockResolvedValue([harness.note]);

    const result = await harness.service.findAll({
      page: '2',
      limit: '20',
      status: 'REVERSED',
      search: '  Example  ',
    });

    expect(harness.listQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'note.journal_entry',
      'journal_entry',
    );
    expect(harness.listQueryBuilder.andWhere).toHaveBeenCalledWith(
      '(note.status = :status OR journal_entry.status = :reversedStatus)',
      { status: 'REVERSED', reversedStatus: 'REVERSED' },
    );
    expect(harness.listQueryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('CASE'),
      expect.objectContaining({ search: '%Example%' }),
    );
    const searchCondition = harness.listQueryBuilder.andWhere.mock.calls.find(
      ([condition]) =>
        typeof condition === 'string' && condition.includes('CASE'),
    )?.[0];
    expect(searchCondition).toContain(
      'bill.vendor_bill_number ILIKE :search',
    );
    expect(searchCondition).toContain(
      'journal_entry.status::text ILIKE :search',
    );
    expect(harness.listQueryBuilder.skip).toHaveBeenCalledWith(20);
    expect(harness.listQueryBuilder.take).toHaveBeenCalledWith(20);
    expect(harness.listQueryBuilder.getCount).toHaveBeenCalledTimes(1);
    expect(harness.listQueryBuilder.getMany).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      records: [harness.note],
      currentPage: 2,
      limit: 20,
      rowsPerPage: 20,
      totalRecords: 51,
      totalPages: 3,
    });
  });

  it('clamps a page that exceeds the filtered result count', async () => {
    const harness = createHarness();
    harness.listQueryBuilder.getCount.mockResolvedValue(12);

    const result = await harness.service.findAll({
      page: '3',
      limit: '10',
    });

    expect(harness.listQueryBuilder.skip).toHaveBeenCalledWith(10);
    expect(result.currentPage).toBe(2);
    expect(result.totalPages).toBe(2);
  });

  it('rejects unsupported page sizes and statuses', async () => {
    const harness = createHarness();

    await expect(
      harness.service.findAll({ limit: '15' }),
    ).rejects.toThrow('Limit must be 10, 20, or 30');
    await expect(
      harness.service.findAll({ status: 'CANCELLED' }),
    ).rejects.toThrow('Invalid vendor debit note status');
  });

  it.each([10, 20, 30])(
    'supports a page size of %i records',
    async (pageSize) => {
      const harness = createHarness();

      const result = await harness.service.findAll({
        limit: String(pageSize),
      });

      expect(harness.listQueryBuilder.take).toHaveBeenCalledWith(pageSize);
      expect(result.limit).toBe(pageSize);
      expect(result.rowsPerPage).toBe(pageSize);
    },
  );

  it('applies Draft and Posted filters without applying a status for All Statuses', async () => {
    const draftHarness = createHarness();
    await draftHarness.service.findAll({ status: 'DRAFT' });
    expect(draftHarness.listQueryBuilder.andWhere).toHaveBeenCalledWith(
      'note.status = :status',
      { status: 'DRAFT' },
    );

    const postedHarness = createHarness();
    await postedHarness.service.findAll({ status: 'POSTED' });
    expect(postedHarness.listQueryBuilder.andWhere).toHaveBeenCalledWith(
      'note.status = :status',
      { status: 'POSTED' },
    );

    const allStatusHarness = createHarness();
    await allStatusHarness.service.findAll({ status: 'ALL' });
    expect(allStatusHarness.listQueryBuilder.andWhere).not.toHaveBeenCalled();

    const reversedHarness = createHarness();
    await reversedHarness.service.findAll({ status: 'REVERSED' });
    expect(reversedHarness.listQueryBuilder.andWhere).toHaveBeenCalledWith(
      '(note.status = :status OR journal_entry.status = :reversedStatus)',
      { status: 'REVERSED', reversedStatus: 'REVERSED' },
    );
  });
});
