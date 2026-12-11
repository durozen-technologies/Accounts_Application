import { describe, expect, it, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { PDFDocument as EditablePdfDocument } from 'pdf-lib';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { Invoice } from './entities/invoice.entity';
import { InvoiceItem } from './entities/invoice-item.entity';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { InvoicesService } from './invoices.service';
import PDFDocument from 'pdfkit';

const activeFinancialYear = {
  id: 'financial-year-1',
  name: '2026-27',
  start_date: '2026-04-01',
  end_date: '2027-03-31',
};

function createInvoiceService(options?: {
  invoice?: any;
  existingInvoice?: any;
  existingInvoiceNumbers?: string[];
  occupiedInvoiceNumbers?: string[];
  customerCounts?: [string, string];
  hasPaymentAllocation?: boolean;
  customerState?: string;
}) {
  let persistedInvoice = options?.invoice ?? options?.existingInvoice ?? null;
  const existingInvoice = options?.existingInvoice ?? null;

  const queryBuilder = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    getRawMany: vi.fn().mockResolvedValue(
      (options?.existingInvoiceNumbers ?? []).map((invoice_number) => ({
        invoice_number,
      })),
    ),
  };
  const customerCountQueryBuilder = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getRawOne: vi
      .fn()
      .mockResolvedValueOnce({ count: options?.customerCounts?.[0] ?? '0' })
      .mockResolvedValueOnce({ count: options?.customerCounts?.[1] ?? '0' }),
  };
  const manager = {
    query: vi.fn(async (sql: string, parameters: (string | null)[]) => {
      const target = parameters[0]?.trim().toLowerCase();
      const excludedId = parameters[1];
      const targetField = sql.includes('"po_reference_number"')
        ? 'po_reference_number'
        : 'invoice_number';
      const matchingInvoices = [persistedInvoice, existingInvoice].filter(
        (invoice) =>
          invoice &&
          invoice.id !== excludedId &&
          (!sql.includes(`"status" <> 'DRAFT'`) ||
            invoice.status !== InvoiceStatus.DRAFT) &&
          typeof invoice[targetField] === 'string' &&
          invoice[targetField].trim().toLowerCase() === target,
      );
      if (
        targetField === 'invoice_number' &&
        options?.occupiedInvoiceNumbers?.some(
          (number) => number.trim().toLowerCase() === target,
        )
      ) {
        matchingInvoices.push({ id: 'occupied-invoice' });
      }
      return matchingInvoices.map((invoice) => ({ id: invoice.id }));
    }),
    findOne: vi.fn(async (entity: any, query: any) => {
      if (entity === FinancialYear) return activeFinancialYear;
      if (entity !== Invoice) return null;
      if (query.where?.id) return persistedInvoice;
      if (query.where?.invoice_number) {
        if (
          options?.occupiedInvoiceNumbers?.includes(query.where.invoice_number)
        ) {
          return {
            id: 'occupied-invoice',
            invoice_number: query.where.invoice_number,
          };
        }
        return (
          [persistedInvoice, existingInvoice].find(
            (invoice) => invoice?.invoice_number === query.where.invoice_number,
          ) ?? null
        );
      }
      return null;
    }),
    find: vi.fn(async (entity: any) =>
      entity.name === 'PaymentAllocation' && options?.hasPaymentAllocation
        ? [{ id: 'allocation-1' }]
        : [],
    ),
    create: vi.fn((_entity: any, values: any) => values),
    save: vi.fn(async (...args: any[]) => {
      const value = args.length === 1 ? args[0] : args[1];
      if (Array.isArray(value)) {
        if (persistedInvoice) persistedInvoice.items = value;
        return value;
      }
      if (value && typeof value === 'object') {
        if (!value.id) value.id = 'invoice-1';
        persistedInvoice = value;
        return value;
      }
      return value;
    }),
    delete: vi.fn().mockResolvedValue(undefined),
    createQueryBuilder: vi.fn(() => queryBuilder),
  };
  const invoiceRepository = {
    create: vi.fn((values: any) => values),
    findOne: vi.fn(async () => persistedInvoice),
    find: vi.fn().mockResolvedValue([]),
    createQueryBuilder: vi.fn(() => customerCountQueryBuilder),
  };
  const dataSource = {
    transaction: vi.fn(async (operation: (value: any) => Promise<any>) =>
      operation(manager),
    ),
    query: vi.fn(async (_sql: string, parameters: (string | null)[]) => {
      const [poValue, invoiceValue] = parameters.map((value) =>
        value?.trim().toLowerCase(),
      );
      const postedInvoice =
        existingInvoice?.status === InvoiceStatus.DRAFT
          ? null
          : existingInvoice;
      return [
        {
          po_reference_number_duplicate: Boolean(
            poValue &&
              postedInvoice?.po_reference_number
                ?.trim()
                .toLowerCase() === poValue,
          ),
          invoice_number_duplicate: Boolean(
            invoiceValue &&
              postedInvoice?.invoice_number?.trim().toLowerCase() ===
                invoiceValue,
          ),
        },
      ];
    }),
  };
  const accountingService = {
    getAccountByCode: vi.fn(async (code: string) => ({ id: code })),
    postJournalEntry: vi.fn().mockResolvedValue({ id: 'journal-1' }),
  };
  const companyService = {
    getActiveFinancialYear: vi.fn().mockResolvedValue(activeFinancialYear),
    getSettings: vi.fn().mockResolvedValue({ state_code: '33' }),
    getCompanyLogo: vi.fn().mockResolvedValue(null),
  };
  const auditService = {
    log: vi.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  const customerRepository = {
    findOne: vi.fn().mockResolvedValue({
      id: 'customer-1',
      name: 'Example Customer',
      state: options?.customerState ?? 'Tamil Nadu',
    }),
  };
  const taxRateRepository = {
    find: vi.fn().mockResolvedValue([]),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
  };

  const service = new InvoicesService(
    invoiceRepository as any,
    {} as any,
    {} as any,
    customerRepository as any,
    accountingService as any,
    companyService as any,
    auditService as any,
    {} as any,
    dataSource as unknown as DataSource,
    taxRateRepository as any,
    notificationsService as any,
  );

  return {
    service,
    manager,
    invoiceRepository,
    dataSource,
    accountingService,
    companyService,
    queryBuilder,
    customerCountQueryBuilder,
    auditService,
    getInvoice: () => persistedInvoice,
  };
}

function draftDto(overrides: Record<string, unknown> = {}) {
  return {
    customer_id: 'customer-1',
    po_reference_number: 'PO-REF-001',
    invoice_date: '2026-12-01',
    due_date: '2026-12-15',
    place_of_supply: 'Tamil Nadu',
    items: [
      {
        description: 'Consulting',
        quantity: 1,
        unit_price: 100,
        tax_rate: 18,
      },
    ],
    ...overrides,
  };
}

function postedDraft(invoiceNumber: string | null) {
  return {
    id: 'invoice-1',
    invoice_number: invoiceNumber,
    po_reference_number: 'PO-REF-001',
    customer_id: 'customer-1',
    customer: { name: 'Example Customer' },
    invoice_date: new Date('2026-12-01T00:00:00.000Z'),
    due_date: new Date('2026-12-15T00:00:00.000Z'),
    supply_date: new Date('2026-12-01T00:00:00.000Z'),
    is_reverse_charge: false,
    subtotal: 100,
    discount_amount: 0,
    taxable_amount: 100,
    cgst_amount: 9,
    sgst_amount: 9,
    igst_amount: 0,
    cess_amount: 0,
    total_amount: 118,
    rounding_adjustment: 0,
    items: [
      {
        description: 'Consulting',
        quantity: 1,
        unit: 'NOS',
        unit_price: 100,
        tax_rate: 18,
        cess_rate: 0,
        discount_percent: 0,
        discount_amount: 0,
      },
    ],
    financial_year_id: activeFinancialYear.id,
    status: InvoiceStatus.DRAFT,
  };
}

describe('InvoicesService create and post invoice numbers', () => {
  it.each([1, 5_000_000])('accepts a unit rate of %s', async (unitPrice) => {
    const { service } = createInvoiceService();

    const invoice = await service.createDraft(
      draftDto({
        items: [
          {
            ...draftDto().items[0],
            unit_price: unitPrice,
            discount_percent: 100,
          },
          draftDto().items[0],
        ],
      }) as any,
      'user-1',
    );

    expect(invoice.items[0].unit_price).toBe(unitPrice);
  });

  it.each([0.99, 5_000_000.01, 5_000_001])(
    'rejects a unit rate of %s',
    async (unitPrice) => {
      const { service } = createInvoiceService();

      await expect(
        service.createDraft(
          draftDto({
            items: [{ ...draftDto().items[0], unit_price: unitPrice }],
          }) as any,
          'user-1',
        ),
      ).rejects.toThrow('Rate must be between ₹1 and ₹50,00,000.');
    },
  );

  it.each([
    ['omitted', undefined, 0],
    ['1%', 1, 1],
    ['100%', 100, 100],
  ])(
    'accepts an %s line discount',
    async (_label, discountPercent, expected) => {
      const { service } = createInvoiceService();
      const item = { ...draftDto().items[0] } as Record<string, unknown>;
      if (discountPercent !== undefined) {
        item.discount_percent = discountPercent;
      }

      const invoice = await service.createDraft(
        draftDto({ items: [item, draftDto().items[0]] }) as any,
        'user-1',
      );

      expect(invoice.items[0].discount_percent).toBe(expected);
    },
  );

  it.each([0, 0.5, 100.01, 101])(
    'rejects a line discount of %s percent',
    async (discountPercent) => {
      const { service } = createInvoiceService();

      await expect(
        service.createDraft(
          draftDto({
            items: [
              { ...draftDto().items[0], discount_percent: discountPercent },
            ],
          }) as any,
          'user-1',
        ),
      ).rejects.toThrow('Discount must be between 1% and 100%.');
    },
  );

  it.each([
    [0, 0, 0],
    [3, 1.5, 1.5],
    [15.5, 7.75, 7.75],
    [100, 50, 50],
  ])(
    'calculates custom intra-state GST at %s percent',
    async (customRate, expectedCgst, expectedSgst) => {
      const { service } = createInvoiceService();

      const invoice = await service.createDraft(
        draftDto({
          items: [
            {
              ...draftDto().items[0],
              tax_rate: 'OTHER',
              custom_tax_rate: customRate,
            },
          ],
        }) as any,
        'user-1',
      );

      expect(invoice.items[0].tax_rate).toBe(customRate);
      expect(invoice.cgst_amount).toBe(expectedCgst);
      expect(invoice.sgst_amount).toBe(expectedSgst);
    },
  );

  it('calculates custom inter-state GST as IGST', async () => {
    const { service } = createInvoiceService();

    const invoice = await service.createDraft(
      draftDto({
        place_of_supply: 'Karnataka',
        items: [
          {
            ...draftDto().items[0],
            tax_rate: 'OTHER',
            custom_tax_rate: 15.5,
          },
        ],
      }) as any,
      'user-1',
    );

    expect(invoice.igst_amount).toBe(15.5);
    expect(invoice.cgst_amount).toBe(0);
    expect(invoice.sgst_amount).toBe(0);
  });

  it.each([
    ['missing', undefined],
    ['above maximum', 105],
    ['negative', -1],
    ['too precise', 3.333],
  ])('rejects a custom GST rate that is %s', async (_label, customRate) => {
    const { service } = createInvoiceService();
    const item = {
      ...draftDto().items[0],
      tax_rate: 'OTHER',
      custom_tax_rate: customRate,
    };

    await expect(
      service.createDraft(draftDto({ items: [item] }) as any, 'user-1'),
    ).rejects.toThrow();
  });

  it('stores the exact manual invoice number on a newly created draft', async () => {
    const { service, getInvoice } = createInvoiceService();

    const draft = await service.createDraft(
      draftDto({
        po_reference_number: '  Customer-PO-001  ',
        invoice_number: '  DURO/2026-27/125  ',
      }) as any,
      'user-1',
    );

    expect(draft.invoice_number).toBe('DURO/2026-27/125');
    expect(draft.po_reference_number).toBe('Customer-PO-001');
    expect(getInvoice().invoice_number).toBe('DURO/2026-27/125');
  });

  it('requires a PO / Reference Number when creating a draft', async () => {
    const { service } = createInvoiceService();

    await expect(
      service.createDraft(
        draftDto({ po_reference_number: '   ' }) as any,
        'user-1',
      ),
    ).rejects.toThrow('PO / Reference Number is required.');
  });

  it('rejects duplicate PO / Reference Numbers regardless of casing and spaces', async () => {
    const { service } = createInvoiceService({
      existingInvoice: {
        id: 'existing-invoice',
        po_reference_number: 'PO-REF-001',
      },
    });

    await expect(
      service.createDraft(
        draftDto({ po_reference_number: '  po-ref-001 ' }) as any,
        'user-1',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message:
          'PO / Reference Number po-ref-001 already exists in a posted invoice.',
      },
    });
  });

  it('saves and preserves a manually supplied number through draft edits and posting', async () => {
    const invoice = postedDraft('DURO/2026-27/125');
    const { service, getInvoice } = createInvoiceService({ invoice });

    const updated = await service.updateDraft(
      invoice.id,
      {
        invoice_date: '2026-12-05',
        due_date: '2026-12-20',
        supply_date: '2026-12-03',
        notes: 'Draft edited',
      },
      'user-1',
    );
    const posted = await service.postInvoice(invoice.id, 'user-1');

    expect(getInvoice().invoice_number).toBe('DURO/2026-27/125');
    expect(posted.invoice_number).toBe('DURO/2026-27/125');
    expect(updated.invoice_date).toBe('2026-12-05');
    expect(updated.due_date).toBe('2026-12-20');
    expect(updated.supply_date).toBe('2026-12-03');
    expect(updated.po_reference_number).toBe('PO-REF-001');
  });

  it.each([
    {
      field: 'po_reference_number' as const,
      duplicateValue: 'REV-001',
      expectedMessage:
        'PO / Reference Number REV-001 already exists in a posted invoice.',
      draftInvoiceNumber: 'INV-NEW',
      postedInvoiceNumber: 'INV-POSTED',
      postedPoReferenceNumber: 'REV-001',
    },
    {
      field: 'invoice_number' as const,
      duplicateValue: 'INV-001',
      expectedMessage:
        'Invoice Number INV-001 is already posted. Please enter a different invoice number.',
      draftInvoiceNumber: 'INV-001',
      postedInvoiceNumber: 'INV-001',
      postedPoReferenceNumber: 'REV-OTHER',
    },
  ])(
    'rejects posting with a duplicate $field',
    async ({
      field,
      duplicateValue,
      expectedMessage,
      draftInvoiceNumber,
      postedInvoiceNumber,
      postedPoReferenceNumber,
    }) => {
      const draft = {
        ...postedDraft(draftInvoiceNumber),
        status: InvoiceStatus.DRAFT,
        po_reference_number:
          field === 'po_reference_number' ? duplicateValue : 'REV-NEW',
      };
      const existingInvoice = {
        ...postedDraft(postedInvoiceNumber),
        id: 'existing-invoice',
        status: InvoiceStatus.POSTED,
        po_reference_number: postedPoReferenceNumber,
      };
      const { service, accountingService } = createInvoiceService({
        invoice: draft,
        existingInvoice,
      });

      await expect(
        service.postInvoice(draft.id, 'user-1'),
      ).rejects.toMatchObject({
        status: 409,
        response: { message: expectedMessage },
      });
      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    },
  );

  it('leaves an unnumbered draft empty and assigns the next number while posting', async () => {
    const { service, getInvoice, manager } = createInvoiceService({
      existingInvoiceNumbers: ['DZT/INV/2026-27/0005'],
      occupiedInvoiceNumbers: ['DZT/INV/2026-27/0006'],
    });

    const draft = await service.createDraft(draftDto() as any, 'user-1');
    expect(draft.invoice_number).toBeNull();

    const posted = await service.postInvoice(draft.id, 'user-1');

    expect(posted.invoice_number).toBe('DZT/INV/2026-27/0007');
    expect(getInvoice().invoice_number).toBe('DZT/INV/2026-27/0007');
    expect(manager.findOne).toHaveBeenCalledWith(
      FinancialYear,
      expect.objectContaining({
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(manager.createQueryBuilder).toHaveBeenCalledWith(Invoice, 'inv');
    expect(
      manager.createQueryBuilder(Invoice, 'inv').where,
    ).toHaveBeenCalledWith('inv.invoice_number ~* :numberPattern', {
      numberPattern: '^DZT/INV/2026-27/([0-9]{4,})$',
    });
  });

  it('does not let legacy or other-year invoice numbers advance the new sequence', async () => {
    const { service, manager, getInvoice } = createInvoiceService({
      existingInvoiceNumbers: ['inv-001', 'DZT/INV/2025-26/0087'],
    });

    await service.createDraft(draftDto() as any, 'user-1');
    const posted = await service.postInvoice('invoice-1', 'user-1');

    expect(posted.invoice_number).toBe('DZT/INV/2026-27/0001');
    expect(getInvoice().invoice_number).toBe('DZT/INV/2026-27/0001');
    expect(
      manager.createQueryBuilder(Invoice, 'inv').where,
    ).toHaveBeenCalledWith('inv.invoice_number ~* :numberPattern', {
      numberPattern: '^DZT/INV/2026-27/([0-9]{4,})$',
    });
  });

  it('does not reuse a statutory number entered with different casing', async () => {
    const { service } = createInvoiceService({
      existingInvoiceNumbers: ['dzt/inv/2026-27/0005'],
    });

    const draft = await service.createDraft(draftDto() as any, 'user-1');
    const posted = await service.postInvoice(draft.id, 'user-1');

    expect(posted.invoice_number).toBe('DZT/INV/2026-27/0006');
  });

  it('counts unique posted customers by invoice-number format', async () => {
    const { service, customerCountQueryBuilder } = createInvoiceService({
      customerCounts: ['2', '7'],
    });

    await expect(service.getCustomerCounts()).resolves.toEqual({
      newInvoiceCustomers: 2,
      existingInvoiceCustomers: 7,
    });
    expect(customerCountQueryBuilder.select).toHaveBeenCalledWith(
      'COUNT(DISTINCT invoice.customer_id)',
      'count',
    );
    expect(customerCountQueryBuilder.where).toHaveBeenCalledWith(
      'invoice.status NOT IN (:...excludedStatuses)',
      { excludedStatuses: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
    );
    expect(customerCountQueryBuilder.andWhere).toHaveBeenNthCalledWith(
      1,
      'invoice.invoice_number ~ :newFormatPattern',
      { newFormatPattern: '^DZT/INV/[0-9]{4}-[0-9]{2}/[0-9]{4,}$' },
    );
    expect(customerCountQueryBuilder.andWhere).toHaveBeenNthCalledWith(
      3,
      'invoice.invoice_number !~ :newFormatPattern',
      { newFormatPattern: '^DZT/INV/[0-9]{4}-[0-9]{2}/[0-9]{4,}$' },
    );
  });

  it('rejects duplicate manual invoice numbers with a conflict', async () => {
    const existingInvoice = {
      id: 'existing-invoice',
      invoice_number: 'DURO/2026-27/125',
    };
    const { service } = createInvoiceService({ existingInvoice });

    await expect(
      service.createDraft(
        draftDto({ invoice_number: 'DURO/2026-27/125' }) as any,
        'user-1',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message:
          'Invoice Number DURO/2026-27/125 is already posted. Please enter a different invoice number.',
      },
    });
  });

  it('rejects duplicate invoice numbers regardless of casing and spaces', async () => {
    const { service } = createInvoiceService({
      existingInvoice: {
        id: 'existing-invoice',
        invoice_number: 'DURO/2026-27/125',
      },
    });

    await expect(
      service.createDraft(
        draftDto({ invoice_number: '  duro/2026-27/125 ' }) as any,
        'user-1',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message:
          'Invoice Number duro/2026-27/125 is already posted. Please enter a different invoice number.',
      },
    });
  });

  it('allows a draft to reuse numbers held only by another draft', async () => {
    const existingInvoice = {
      ...postedDraft('DURO/2026-27/125'),
      status: InvoiceStatus.DRAFT,
      po_reference_number: 'REV-001',
    };
    const { service } = createInvoiceService({ existingInvoice });

    await expect(
      service.createDraft(
        draftDto({
          invoice_number: 'DURO/2026-27/125',
          po_reference_number: 'REV-001',
        }) as any,
        'user-1',
      ),
    ).resolves.toMatchObject({ status: InvoiceStatus.DRAFT });
  });

  it('rejects duplicate PO references regardless of casing and spaces', async () => {
    const { service } = createInvoiceService({
      existingInvoice: {
        id: 'existing-invoice',
        status: InvoiceStatus.POSTED,
        po_reference_number: 'REV-001',
      },
    });

    await expect(
      service.createDraft(
        draftDto({ po_reference_number: ' rev-001 ' }) as any,
        'user-1',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message:
          'PO / Reference Number rev-001 already exists in a posted invoice.',
      },
    });
  });

  it('checks both numbers independently against posted invoices', async () => {
    const { service, dataSource } = createInvoiceService({
      existingInvoice: {
        id: 'existing-invoice',
        status: InvoiceStatus.POSTED,
        po_reference_number: 'REV-001',
        invoice_number: 'INV-001',
      },
    });

    await expect(
      service.checkDuplicateNumbers(' rev-001 ', ' inv-001 '),
    ).resolves.toEqual({
      po_reference_number_duplicate: true,
      invoice_number_duplicate: true,
    });
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining(`"status" <> 'DRAFT'`),
      ['rev-001', 'inv-001'],
    );
  });

  it('does not report numbers used only by another draft', async () => {
    const { service } = createInvoiceService({
      existingInvoice: {
        id: 'existing-draft',
        status: InvoiceStatus.DRAFT,
        po_reference_number: 'REV-001',
        invoice_number: 'INV-001',
      },
    });

    await expect(
      service.checkDuplicateNumbers('REV-001', 'INV-001'),
    ).resolves.toEqual({
      po_reference_number_duplicate: false,
      invoice_number_duplicate: false,
    });
  });

  it.each([
    ['invoice_date', '2027-04-01', 'Invoice Date'],
    ['due_date', '2027-04-01', 'Due Date'],
    ['supply_date', '2027-04-01', 'Supply Date'],
  ])(
    'rejects %s outside the active financial year',
    async (field, value, label) => {
      const { service } = createInvoiceService();

      await expect(
        service.createDraft(draftDto({ [field]: value }) as any, 'user-1'),
      ).rejects.toThrow(`${label} must be within the active Financial Year`);
    },
  );

  it('uses the newly active financial year when a saved draft is edited', async () => {
    const { service, companyService } = createInvoiceService();
    const draft = await service.createDraft(draftDto() as any, 'user-1');
    companyService.getActiveFinancialYear.mockResolvedValue({
      id: 'financial-year-2',
      name: '2027-28',
      start_date: '2027-04-01',
      end_date: '2028-03-31',
    } as any);

    await expect(
      service.updateDraft(draft.id, { notes: 'Updated draft' }, 'user-1'),
    ).rejects.toThrow('Invoice Date must be within the active Financial Year');
  });

  it('deletes a draft and its items inside an audited transaction', async () => {
    const invoice = postedDraft(null);
    const { service, dataSource, manager, auditService } = createInvoiceService(
      { invoice },
    );

    await expect(service.deleteDraft(invoice.id, 'user-1')).resolves.toEqual({
      success: true,
    });

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'INVOICE_DRAFT_DELETED',
        entity_id: invoice.id,
      }),
      manager,
    );
    expect(manager.delete).toHaveBeenCalledWith(InvoiceItem, {
      invoice_id: invoice.id,
    });
    expect(manager.delete).toHaveBeenCalledWith(Invoice, { id: invoice.id });
  });

  it('does not physically delete a posted invoice', async () => {
    const invoice = {
      ...postedDraft('DZT/INV/2026-27/0001'),
      status: InvoiceStatus.POSTED,
      journal_entry_id: 'journal-1',
    };
    const { service, manager } = createInvoiceService({ invoice });

    await expect(service.deleteDraft(invoice.id, 'user-1')).rejects.toThrow(
      'Only DRAFT invoices can be deleted',
    );
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('refuses to delete a draft that has a payment allocation', async () => {
    const invoice = postedDraft(null);
    const { service, manager } = createInvoiceService({
      invoice,
      hasPaymentAllocation: true,
    });

    await expect(service.deleteDraft(invoice.id, 'user-1')).rejects.toThrow(
      'linked financial records',
    );
    expect(manager.delete).not.toHaveBeenCalled();
  });
});

describe('InvoicesService tax invoice PDF', () => {
  it('keeps compact invoice rows on one A4 portrait page', async () => {
    const item = postedDraft('unused').items[0];
    const invoice = {
      ...postedDraft('DZT/INV/2026-27/0002'),
      status: InvoiceStatus.POSTED,
      items: Array.from({ length: 20 }, (_, index) => ({
        ...item,
        sort_order: index,
        description: `Additional service ${index + 1}`,
      })),
    };
    const { service } = createInvoiceService({ invoice });
    const textSpy = vi.spyOn(PDFDocument.prototype, 'text');

    try {
      const pdf = await service.generateTaxInvoicePdf(invoice.id);
      const parsedPdf = await EditablePdfDocument.load(pdf.buffer);

      expect(parsedPdf.getPageCount()).toBe(1);
      expect(textSpy).toHaveBeenCalledWith(
        'This is a system-generated document by Durozen | www.durozen.in',
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    } finally {
      textSpy.mockRestore();
    }
  });

  it.each([
    {
      label: 'unpaid',
      status: InvoiceStatus.POSTED,
      amountPaid: 0,
      balanceDue: 59000,
      expectedPaid: 'INR 0.00',
      expectedBalance: 'INR 59,000.00',
      expectedBalanceColor: '#d75a67',
    },
    {
      label: 'partially paid',
      status: InvoiceStatus.POSTED,
      amountPaid: 10000,
      balanceDue: 49000,
      expectedPaid: 'INR 10,000.00',
      expectedBalance: 'INR 49,000.00',
      expectedBalanceColor: '#d75a67',
    },
    {
      label: 'fully paid',
      status: InvoiceStatus.PAID,
      amountPaid: 59000,
      balanceDue: 0,
      expectedPaid: 'INR 59,000.00',
      expectedBalance: 'INR 0.00',
      expectedBalanceColor: '#d75a67',
    },
    {
      label: 'cancelled',
      status: InvoiceStatus.CANCELLED,
      amountPaid: 0,
      balanceDue: 0,
      expectedPaid: 'INR 0.00',
      expectedBalance: 'INR 0.00',
      expectedBalanceColor: '#d75a67',
    },
  ])(
    'renders the invoice total and correct balance for a $label invoice',
    async ({
      status,
      amountPaid,
      balanceDue,
      expectedPaid,
      expectedBalance,
      expectedBalanceColor,
    }) => {
      const invoice = {
        ...postedDraft('DZT/INV/2026-27/0001'),
        status,
        customer: {
          name: 'A very long customer name that should remain on one line without overlapping invoice details',
          billing_address: 'Chennai',
        },
        subtotal: 50000,
        taxable_amount: 50000,
        cgst_amount: 4500,
        sgst_amount: 4500,
        igst_amount: 0,
        cess_amount: 0,
        total_amount: 59000,
        amount_paid: amountPaid,
        balance_due: balanceDue,
        items: [
          {
            ...postedDraft('unused').items[0],
            description: 'Consulting and implementation services',
            taxable_value: 25000,
            total_amount: 29500,
          },
          {
            ...postedDraft('unused').items[0],
            description: 'Additional integration and support services',
            taxable_value: 25000,
            total_amount: 29500,
          },
        ],
      };
      const { service, companyService } = createInvoiceService({ invoice });
      companyService.getSettings.mockResolvedValue({
        state_code: '33',
        gstin: '33AABCD1234E1Z5',
      });
      const textSpy = vi.spyOn(PDFDocument.prototype, 'text');
      const fillColorSpy = vi.spyOn(PDFDocument.prototype, 'fillColor');
      const fillAndStrokeSpy = vi.spyOn(PDFDocument.prototype, 'fillAndStroke');
      const roundedRectSpy = vi.spyOn(PDFDocument.prototype, 'roundedRect');

      try {
        const pdf = await service.generateTaxInvoicePdf(invoice.id);
        const parsedPdf = await EditablePdfDocument.load(pdf.buffer);
        const calls = textSpy.mock.calls;
        const strings = calls
          .map(([text]) => (typeof text === 'string' ? text : ''))
          .filter(Boolean);

        expect(pdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
        const source = pdf.buffer.toString('latin1');
        expect(source).toMatch(/\/MediaBox\s*\[0\s+0\s+595\.28\s+841\.89\]/);
        expect(parsedPdf.getPageCount()).toBe(1);
        expect(strings).toContain('INVOICE TOTAL');
        expect(strings).toContain('GSTIN: 33AABCD1234E1Z5');
        expect(strings).toContain('No.');
        expect(strings).not.toContain('#');
        expect(strings).toContain('Amount Paid / Allocated:');
        expect(strings).toContain('BALANCE DUE');
        expect(strings).toContain(expectedBalance);
        expect(strings).toContain('INR 59,000.00');
        expect(strings).toContain('Total invoice amount including GST');
        expect(strings).toContain('Outstanding amount to be paid');
        expect(strings).toContain('INR 9,000.00');
        expect(strings).not.toContain('This is a computer-generated tax invoice.');
        expect(strings).toContain(
          'This is a system-generated document by Durozen | www.durozen.in',
        );
        const totalTaxCall = calls.find(
          ([text]) => text === 'INR 9,000.00',
        );
        expect(totalTaxCall?.[3]).toMatchObject({
          width: 81,
          align: 'right',
          lineBreak: false,
        });
        expect(
          roundedRectSpy.mock.calls.some(
            ([x, y, width, height]) =>
              x === 16 && y === 16 && width > 500 && height > 700,
          ),
        ).toBe(true);
        expect(
          fillAndStrokeSpy.mock.calls.some(
            ([fill, stroke]) => fill === '#ffffff' && stroke === '#173e48',
          ),
        ).toBe(true);
        expect(strings).not.toContain('Subject to Chennai jurisdiction.');
        expect(strings.some((text) => /Page \d+ of \d+/.test(text))).toBe(
          false,
        );

        const customerNameCall = calls.find(
          ([text]) => text === invoice.customer.name,
        );
        expect(customerNameCall?.[3]).toMatchObject({
          lineBreak: false,
          ellipsis: true,
        });

        const colorForTextCall = (textCallIndex: number) => {
          const textOrder = textSpy.mock.invocationCallOrder[textCallIndex];
          let previousFillCall = -1;
          fillColorSpy.mock.invocationCallOrder.forEach((order, index) => {
            if (order < textOrder) previousFillCall = index;
          });
          return previousFillCall < 0
            ? undefined
            : fillColorSpy.mock.calls[previousFillCall]?.[0];
        };
        const invoiceTotalLabelIndex = calls.findIndex(
          ([text]) => text === 'INVOICE TOTAL',
        );
        const totalAmountIndex = calls.findIndex(
          ([text], index) =>
            index > invoiceTotalLabelIndex && text === 'INR 59,000.00',
        );
        const paidLabelIndex = calls.findIndex(
          ([text]) => text === 'Amount Paid / Allocated:',
        );
        const paidAmountIndex = calls.findIndex(
          ([text], index) => index > paidLabelIndex && text === expectedPaid,
        );
        const balanceLabelIndex = calls.findIndex(
          ([text]) => text === 'BALANCE DUE',
        );
        const invoiceTotalLabelY = calls[invoiceTotalLabelIndex][2] as number;
        const balanceLabelY = calls[balanceLabelIndex][2] as number;
        expect(
          roundedRectSpy.mock.calls.some(
            ([, y, , height]) =>
              y === invoiceTotalLabelY - 5 && height === 30,
          ),
        ).toBe(true);
        expect(
          roundedRectSpy.mock.calls.some(
            ([, y, , height]) => y === balanceLabelY - 5 && height === 25,
          ),
        ).toBe(true);
        expect(balanceLabelY - invoiceTotalLabelY).toBeGreaterThanOrEqual(34);
        const balanceAmountIndex = calls.findIndex(
          ([text], index) =>
            index > balanceLabelIndex && text === expectedBalance,
        );
        const summaryOrder = [
          calls.findIndex(([text]) => text === 'Gross Subtotal:'),
          calls.findIndex(([text]) => text === 'Central GST (CGST):'),
          calls.findIndex(([text]) => text === 'State GST (SGST):'),
          paidLabelIndex,
          invoiceTotalLabelIndex,
          balanceLabelIndex,
        ];
        expect(summaryOrder.every((index) => index >= 0)).toBe(true);
        expect(summaryOrder).toEqual([...summaryOrder].sort((a, b) => a - b));
        const summaryRowYs = summaryOrder
          .slice(0, 4)
          .map((index) => calls[index][2] as number);
        expect(summaryRowYs.slice(1).every((y, index) => y - summaryRowYs[index] >= 9)).toBe(
          true,
        );
        expect(colorForTextCall(totalAmountIndex)).toBe('#173e48');
        expect(colorForTextCall(paidAmountIndex)).toBe('#1b9e76');
        expect(colorForTextCall(balanceLabelIndex)).toBe('#173e48');
        expect(colorForTextCall(balanceAmountIndex)).toBe(expectedBalanceColor);
        if (status === InvoiceStatus.PAID) {
          expect(strings.filter((text) => text === 'PAID')).toHaveLength(1);
        } else {
          expect(strings).not.toContain('PAID');
        }
      } finally {
        textSpy.mockRestore();
        fillColorSpy.mockRestore();
        fillAndStrokeSpy.mockRestore();
        roundedRectSpy.mockRestore();
      }
    },
  );
});
