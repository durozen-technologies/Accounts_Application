import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository, SelectQueryBuilder } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import {
  validateGSTINFormat,
  validateStateAndCode,
} from './constants/indian-states.constant';
import { CustomerStatus } from '../../shared/enums/customer-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Find all customers with search, status & state filtering, sorting, and pagination.
   * Calculates actual derived financial values: total_invoiced, total_received,
   * total_credit_notes, and outstanding_balance from database relationships.
   */
  async findAll(query?: CustomerQueryDto): Promise<Customer[]> {
    const qb: SelectQueryBuilder<Customer> = this.customerRepository
      .createQueryBuilder('customer')
      .leftJoinAndSelect('customer.invoices', 'invoices')
      .leftJoinAndSelect('customer.customer_payments', 'customer_payments')
      .leftJoinAndSelect('customer_payments.allocations', 'payment_allocations')
      .leftJoinAndSelect('customer.credit_notes', 'credit_notes');

    // Filter by status if provided (otherwise exclude inactive unless explicitly queried)
    if (query?.status) {
      qb.andWhere('customer.status = :status', { status: query.status });
    }

    // Filter by state if provided
    if (query?.state && query.state.trim() && query.state !== 'ALL') {
      qb.andWhere('LOWER(customer.state) = LOWER(:state)', {
        state: query.state.trim(),
      });
    }

    // Server-side search across name, code, mobile, email, gstin, city, business_name
    if (query?.search && query.search.trim()) {
      const term = `%${query.search.trim().toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(customer.name) LIKE :term OR LOWER(customer.customer_code) LIKE :term OR customer.mobile LIKE :term OR LOWER(customer.email) LIKE :term OR LOWER(customer.gstin) LIKE :term OR LOWER(customer.city) LIKE :term OR LOWER(customer.business_name) LIKE :term)',
        { term },
      );
    }

    // Sorting
    const sortField = query?.sort_by || 'customer.name';
    const sortOrder = query?.sort_order === 'DESC' ? 'DESC' : 'ASC';
    if (['customer.name', 'customer.customer_code', 'customer.created_at'].includes(sortField)) {
      qb.orderBy(sortField, sortOrder);
    } else {
      qb.orderBy('customer.name', 'ASC');
    }

    if (query?.page && query?.limit) {
      qb.skip((query.page - 1) * query.limit).take(query.limit);
    } else if (query?.limit) {
      qb.take(query.limit);
    }

    const customers = await qb.getMany();

    // Attach derived financial calculations to each customer record
    return customers.map((c) => {
      const postedInvoices = (c.invoices || []).filter(
        (inv) => inv.status !== 'DRAFT' && inv.status !== 'CANCELLED',
      );
      const totalInvoiced = postedInvoices.reduce(
        (sum, inv) => sum + Number(inv.total_amount || 0),
        0,
      );

      const postedPayments = (c.customer_payments || []).filter(
        (p) => p.status === PaymentStatus.POSTED,
      );
      const totalReceived = postedPayments.reduce(
        (sum, p) => sum + Number(p.amount || 0),
        0,
      );
      const totalAllocatedPayments = postedPayments.reduce(
        (sum, payment) =>
          sum +
          (payment.allocations || []).reduce(
            (allocated, allocation) =>
              allocated + Number(allocation.allocated_amount || 0),
            0,
          ),
        0,
      );

      const postedCreditNotes = (c.credit_notes || []).filter(
        (cn) => cn.status !== 'CANCELLED',
      );
      const totalCreditNotes = postedCreditNotes.reduce(
        (sum, cn) => sum + Number(cn.total_amount || 0),
        0,
      );

      const openingBalance = Number(c.opening_balance || 0);
      const outstandingBalance = Number(
        (openingBalance + totalInvoiced - totalCreditNotes - totalAllocatedPayments).toFixed(2),
      );

      return Object.assign(c, {
        total_invoiced: Number(totalInvoiced.toFixed(2)),
        total_received: Number(totalReceived.toFixed(2)),
        total_credit_notes: Number(totalCreditNotes.toFixed(2)),
        outstanding_balance: outstandingBalance,
      });
    });
  }

  /**
   * Find single customer by UUID with all relations.
   */
  async findById(id: string): Promise<Customer> {
    const customer = await this.customerRepository.findOne({
      where: { id },
      relations: [
        'invoices',
        'customer_payments',
        'customer_payments.receiving_account',
        'customer_payments.allocations',
        'credit_notes',
      ],
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    // Attach derived financial values
    const postedInvoices = (customer.invoices || []).filter(
      (inv) => inv.status !== 'DRAFT' && inv.status !== 'CANCELLED',
    );
    const totalInvoiced = postedInvoices.reduce(
      (sum, inv) => sum + Number(inv.total_amount || 0),
      0,
    );

    const postedPayments = (customer.customer_payments || []).filter(
      (p) => p.status === PaymentStatus.POSTED,
    );
    const totalReceived = postedPayments.reduce(
      (sum, p) => sum + Number(p.amount || 0),
      0,
    );
    const totalAllocatedPayments = postedPayments.reduce(
      (sum, payment) =>
        sum +
        (payment.allocations || []).reduce(
          (allocated, allocation) =>
            allocated + Number(allocation.allocated_amount || 0),
          0,
        ),
      0,
    );

    const postedCreditNotes = (customer.credit_notes || []).filter(
      (cn) => cn.status !== 'CANCELLED',
    );
    const totalCreditNotes = postedCreditNotes.reduce(
      (sum, cn) => sum + Number(cn.total_amount || 0),
      0,
    );

    const openingBalance = Number(customer.opening_balance || 0);
    const outstandingBalance = Number(
      (openingBalance + totalInvoiced - totalCreditNotes - totalAllocatedPayments).toFixed(2),
    );

    return Object.assign(customer, {
      total_invoiced: Number(totalInvoiced.toFixed(2)),
      total_received: Number(totalReceived.toFixed(2)),
      total_credit_notes: Number(totalCreditNotes.toFixed(2)),
      outstanding_balance: outstandingBalance,
    });
  }

  /**
   * Create a new customer master entity.
   */
  async create(dto: CreateCustomerDto, userId: string): Promise<Customer> {
    // 1. Mandatory Customer Name validation
    if (!dto.name || !dto.name.trim()) {
      throw new BadRequestException('Customer Name is mandatory.');
    }
    const cleanName = dto.name.trim();

    // 2. Mandatory Mobile Number format validation (exactly 10 digits starting with 6-9)
    if (!dto.mobile || !dto.mobile.trim()) {
      throw new BadRequestException('Mobile Number is mandatory.');
    }
    const cleanMobile = dto.mobile.trim().replace(/\D/g, '');
    if (cleanMobile.length !== 10 || !/^[6-9][0-9]{9}$/.test(cleanMobile)) {
      throw new BadRequestException(
        'Mobile Number must be exactly 10 digits starting with 6, 7, 8, or 9 (cannot exceed 10 digits).',
      );
    }

    // 3. Optional Email format validation — strict rules:
    //    • Exactly ONE @ symbol (not @@, not @@ anywhere)
    //    • At least one character before @ (local part like "sowmi")
    //    • Domain after @ must exist and contain a dot (like "gmail.com")
    //    • Must end with a valid extension (.com, .in, .co, etc. min 2 letters)
    //    Reject: @@, @gmail.com, sowmi@, sowmi@@gmail.com, sowmi@gmail, sowmi@.com
    let cleanEmail: string | undefined = undefined;
    if (dto.email && dto.email.trim()) {
      cleanEmail = dto.email.trim().toLowerCase();
      const atMatches = cleanEmail.match(/@/g);

      if (!atMatches || atMatches.length === 0) {
        throw new BadRequestException(
          'Email must contain exactly one @ symbol (e.g. sowmi@gmail.com).',
        );
      } else if (atMatches.length > 1) {
        throw new BadRequestException(
          'Email cannot have more than one @ symbol. Remove extra @ (e.g. sowmi@gmail.com).',
        );
      } else {
        const atIndex = cleanEmail.indexOf('@');
        const localPart = cleanEmail.slice(0, atIndex);
        const domainPart = cleanEmail.slice(atIndex + 1);

        if (localPart.length === 0) {
          throw new BadRequestException(
            'Email must have a name before @ (e.g. sowmi@gmail.com). Format: name@domain.com',
          );
        } else if (domainPart.length === 0) {
          throw new BadRequestException(
            'Email must have a domain after @ (e.g. sowmi@gmail.com).',
          );
        } else if (!domainPart.includes('.')) {
          throw new BadRequestException(
            'Email domain must include a dot and extension (e.g. sowmi@gmail.com not sowmi@gmail).',
          );
        } else if (domainPart.startsWith('.')) {
          throw new BadRequestException(
            'Email domain cannot start with a dot (e.g. sowmi@gmail.com not sowmi@.com).',
          );
        } else if (!/^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(cleanEmail)) {
          throw new BadRequestException(
            'Invalid email format. Use format: sowmi@gmail.com',
          );
        }
      }
    }

    // 4. Optional GSTIN format validation
    let cleanGstin: string | undefined = undefined;
    if (dto.gstin && dto.gstin.trim()) {
      cleanGstin = dto.gstin.trim().toUpperCase();
      const gstinValidation = validateGSTINFormat(cleanGstin);
      if (!gstinValidation.valid) {
        throw new BadRequestException(gstinValidation.error);
      }
    }

    // 5. Mandatory Billing Address validation
    if (!dto.billing_address || !dto.billing_address.trim()) {
      throw new BadRequestException('Billing Address is mandatory.');
    }

    // 6. Mandatory State and State Code validation with GST treatment rules
    const stateValidation = validateStateAndCode(dto.state, dto.state_code);
    if (!stateValidation.valid) {
      throw new BadRequestException(stateValidation.error);
    }
    const canonicalState = stateValidation.canonicalName || dto.state.trim();
    const canonicalStateCode = stateValidation.code || dto.state_code.trim().padStart(2, '0');

    // If GSTIN is entered, strictly verify that the first 2 digits match the State Code
    if (cleanGstin && cleanGstin.slice(0, 2) !== canonicalStateCode) {
      throw new BadRequestException(
        `GSTIN state code "${cleanGstin.slice(0, 2)}" must match the customer state code "${canonicalStateCode}" (${canonicalState}).`,
      );
    }

    // 7. Opening Balance cannot be negative
    const openingBalance = dto.opening_balance === undefined ? 0 : Number(dto.opening_balance);
    if (!Number.isFinite(openingBalance) || openingBalance < 0) {
      throw new BadRequestException('Opening balance must be a valid non-negative amount.');
    }

    // 8. Duplicate Checks (considering Mobile Number & GSTIN)
    const existingMobile = await this.customerRepository.findOne({
      where: { mobile: cleanMobile },
    });
    if (existingMobile) {
      throw new ConflictException(
        `A customer with mobile number "${cleanMobile}" already exists (${existingMobile.name} - ${existingMobile.customer_code}).`,
      );
    }

    if (cleanGstin) {
      const existingGstin = await this.customerRepository.findOne({
        where: { gstin: cleanGstin },
      });
      if (existingGstin) {
        throw new ConflictException(
          `A customer with GSTIN "${cleanGstin}" already exists (${existingGstin.name} - ${existingGstin.customer_code}).`,
        );
      }
    }

    // 9. Auto-generate unique Customer Code if not supplied
    let customerCode = dto.customer_code?.trim();
    if (!customerCode) {
      const count = await this.customerRepository.count();
      customerCode = `CUST-${String(count + 1).padStart(4, '0')}`;
    } else {
      const existingCode = await this.customerRepository.findOne({
        where: { customer_code: customerCode },
      });
      if (existingCode) {
        throw new ConflictException(`Customer code "${customerCode}" already exists.`);
      }
    }

    const customer = this.customerRepository.create({
      customer_code: customerCode,
      name: cleanName,
      business_name: dto.business_name?.trim() || null,
      contact_person: dto.contact_person?.trim() || null,
      mobile: cleanMobile,
      email: cleanEmail || null,
      gstin: cleanGstin || null,
      billing_address: dto.billing_address.trim(),
      city: dto.city?.trim() || 'Chennai',
      state: canonicalState,
      state_code: canonicalStateCode,
      pincode: dto.pincode?.trim() || null,
      opening_balance: openingBalance,
      status: dto.status || CustomerStatus.ACTIVE,
    });

    try {
      return await this.dataSource.transaction(async (manager) => {
        const savedCustomer = await manager.save(customer);
        if (openingBalance > 0) {
          const activeFy = await this.companyService.getActiveFinancialYear();
          if (!activeFy) {
            throw new BadRequestException('No active financial year found for opening balance posting.');
          }
          await this.postOpeningBalanceAdjustment(
            manager,
            savedCustomer.id,
            openingBalance,
            userId,
            activeFy.id,
          );
        }
        return savedCustomer;
      });
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException('A customer with this code, mobile, or GSTIN already exists.');
      }
      throw error;
    }
  }

  /**
   * Update an existing customer record safely.
   */
  async update(id: string, dto: UpdateCustomerDto, userId: string): Promise<Customer> {
    const customer = await this.findById(id);
    const previousOpeningBalance = Number(customer.opening_balance) || 0;

    // Mobile Number validation and duplicate check
    let cleanMobile = customer.mobile;
    if (dto.mobile !== undefined && dto.mobile.trim() !== customer.mobile) {
      cleanMobile = dto.mobile.trim().replace(/\D/g, '');
      if (cleanMobile.length !== 10 || !/^[6-9][0-9]{9}$/.test(cleanMobile)) {
        throw new BadRequestException(
          'Mobile Number must be exactly 10 digits starting with 6, 7, 8, or 9 (cannot exceed 10 digits).',
        );
      }
      const existingMobile = await this.customerRepository.findOne({
        where: { mobile: cleanMobile },
      });
      if (existingMobile && existingMobile.id !== id) {
        throw new ConflictException(
          `A customer with mobile number "${cleanMobile}" already exists (${existingMobile.name} - ${existingMobile.customer_code}).`,
        );
      }
      customer.mobile = cleanMobile;
    }

    // Email validation — same strict rules as create
    if (dto.email !== undefined) {
      const trimmedEmail = dto.email?.trim().toLowerCase() || '';
      if (trimmedEmail) {
        const atMatches = trimmedEmail.match(/@/g);
        const atIndex = trimmedEmail.indexOf('@');
        const localPart = atIndex >= 0 ? trimmedEmail.slice(0, atIndex) : '';
        const domainPart = atIndex >= 0 ? trimmedEmail.slice(atIndex + 1) : '';

        if (!atMatches || atMatches.length === 0) {
          throw new BadRequestException(
            'Email must contain exactly one @ symbol (e.g. sowmi@gmail.com).',
          );
        } else if (atMatches.length > 1) {
          throw new BadRequestException(
            'Email cannot have more than one @ symbol (e.g. sowmi@@gmail.com is invalid).',
          );
        } else if (localPart.length === 0) {
          throw new BadRequestException(
            'Email must have a name before @ (e.g. sowmi@gmail.com).',
          );
        } else if (domainPart.length === 0) {
          throw new BadRequestException(
            'Email must have a domain after @ (e.g. sowmi@gmail.com).',
          );
        } else if (!domainPart.includes('.')) {
          throw new BadRequestException(
            'Email domain must include a dot and extension (e.g. sowmi@gmail.com not sowmi@gmail).',
          );
        } else if (domainPart.startsWith('.')) {
          throw new BadRequestException(
            'Email domain cannot start with a dot (e.g. sowmi@gmail.com not sowmi@.com).',
          );
        } else if (!/^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(trimmedEmail)) {
          throw new BadRequestException(
            'Invalid email format. Use format: sowmi@gmail.com',
          );
        }
        customer.email = trimmedEmail;
      } else {
        customer.email = null;
      }
    }

    // GSTIN format and duplicate check
    let cleanGstin = customer.gstin;
    if (dto.gstin !== undefined) {
      const trimmed = dto.gstin?.trim() || '';
      if (trimmed) {
        const uppercaseGstin = trimmed.toUpperCase();
        const gstinValidation = validateGSTINFormat(uppercaseGstin);
        if (!gstinValidation.valid) {
          throw new BadRequestException(gstinValidation.error);
        }
        if (uppercaseGstin !== customer.gstin) {
          const existingGstin = await this.customerRepository.findOne({
            where: { gstin: uppercaseGstin },
          });
          if (existingGstin && existingGstin.id !== id) {
            throw new ConflictException(
              `A customer with GSTIN "${uppercaseGstin}" already exists (${existingGstin.name} - ${existingGstin.customer_code}).`,
            );
          }
        }
        cleanGstin = uppercaseGstin;
      } else {
        cleanGstin = null;
      }
      customer.gstin = cleanGstin;
    }

    // State & State Code validation if either is changed
    const targetState = dto.state !== undefined ? dto.state.trim() : customer.state;
    const targetStateCode =
      dto.state_code !== undefined ? dto.state_code.trim() : customer.state_code;

    if (
      dto.state !== undefined ||
      dto.state_code !== undefined ||
      dto.gstin !== undefined
    ) {
      const stateValidation = validateStateAndCode(
        targetState,
        targetStateCode,
      );
      if (!stateValidation.valid) {
        throw new BadRequestException(stateValidation.error);
      }
      const canonicalState = stateValidation.canonicalName || targetState;
      const canonicalStateCode = stateValidation.code || targetStateCode.padStart(2, '0');

      if (cleanGstin && cleanGstin.slice(0, 2) !== canonicalStateCode) {
        throw new BadRequestException(
          `GSTIN state code "${cleanGstin.slice(0, 2)}" must match the customer state code "${canonicalStateCode}" (${canonicalState}).`,
        );
      }
      customer.state = canonicalState;
      customer.state_code = canonicalStateCode;
    }

    // Email validation
    if (dto.email !== undefined) {
      const trimmedEmail = dto.email?.trim() || '';
      if (trimmedEmail) {
        const lower = trimmedEmail.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
          throw new BadRequestException('Invalid Email address format.');
        }
        customer.email = lower;
      } else {
        customer.email = null;
      }
    }

    // Opening Balance - Protected from arbitrary changes
    if (dto.opening_balance !== undefined) {
      const openingBalance = Number(dto.opening_balance);
      if (!Number.isFinite(openingBalance) || openingBalance < 0) {
        throw new BadRequestException('Opening balance must be a valid non-negative amount.');
      }
      customer.opening_balance = openingBalance;
    }

    // Customer Name
    if (dto.name !== undefined) {
      if (!dto.name.trim()) {
        throw new BadRequestException('Customer Name cannot be empty.');
      }
      customer.name = dto.name.trim();
    }

    // Optional fields update
    if (dto.business_name !== undefined) {
      customer.business_name = dto.business_name?.trim() || null;
    }
    if (dto.contact_person !== undefined) {
      customer.contact_person = dto.contact_person?.trim() || null;
    }
    if (dto.billing_address !== undefined) {
      if (!dto.billing_address.trim()) {
        throw new BadRequestException('Billing Address cannot be empty.');
      }
      customer.billing_address = dto.billing_address.trim();
    }
    if (dto.city !== undefined) {
      customer.city = dto.city?.trim() || customer.city;
    }
    if (dto.pincode !== undefined) {
      customer.pincode = dto.pincode?.trim() || null;
    }
    if (dto.status !== undefined) {
      customer.status = dto.status;
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const savedCustomer = await manager.save(customer);
        const openingBalanceDelta = Number(savedCustomer.opening_balance) - previousOpeningBalance;
        if (openingBalanceDelta !== 0) {
          const activeFy = await this.companyService.getActiveFinancialYear();
          if (!activeFy) {
            throw new BadRequestException('No active financial year found for opening balance posting.');
          }
          await this.postOpeningBalanceAdjustment(
            manager,
            savedCustomer.id,
            openingBalanceDelta,
            userId,
            activeFy.id,
          );
        }
        return savedCustomer;
      });
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException('A customer with this mobile or GSTIN already exists.');
      }
      throw error;
    }
  }

  private async postOpeningBalanceAdjustment(
    manager: EntityManager,
    customerId: string,
    adjustment: number,
    userId: string,
    financialYearId: string,
  ): Promise<void> {
    const arAccount = await this.accountingService.getAccountByCode('1100');
    const openingEquityAccount = await this.accountingService.getAccountByCode('3200');
    if (!arAccount || !openingEquityAccount) {
      throw new BadRequestException(
        'Opening balance accounts (1100 Accounts Receivable and 3200 Opening Balance Equity) must be configured.',
      );
    }

    const amount = Math.abs(Number(adjustment.toFixed(2)));
    await this.accountingService.postJournalEntry(
      {
        narration: `Customer opening balance adjustment ${customerId}`,
        posting_date: new Date(),
        source_type: JournalSourceType.OPENING,
        source_id: customerId,
        financial_year_id: financialYearId,
        created_by_id: userId,
        lines: adjustment > 0
          ? [
              { account_id: arAccount.id, debit: amount, credit: 0 },
              { account_id: openingEquityAccount.id, debit: 0, credit: amount },
            ]
          : [
              { account_id: openingEquityAccount.id, debit: amount, credit: 0 },
              { account_id: arAccount.id, debit: 0, credit: amount },
            ],
      },
      manager,
    );
  }

  /**
   * Customer Profile, Derived Ledger & Receivables Ageing.
   * Integrates invoices, credit notes, receipts, and allocations according to SRS Section 4.2.
   */
  async getLedger(id: string) {
    const customer = await this.customerRepository.findOne({
      where: { id },
      relations: [
        'invoices',
        'customer_payments',
        'customer_payments.receiving_account',
        'customer_payments.allocations',
        'credit_notes',
        'credit_notes.invoice',
      ],
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    const invoices = (customer.invoices || []).sort(
      (a, b) =>
        new Date(b.invoice_date).getTime() - new Date(a.invoice_date).getTime(),
    );

    const payments = (customer.customer_payments || []).sort(
      (a, b) =>
        new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime(),
    );

    const creditNotes = (customer.credit_notes || []).sort(
      (a, b) =>
        new Date(b.credit_note_date).getTime() - new Date(a.credit_note_date).getTime(),
    );

    // Filter posted invoices for accounting ledger calculations
    const postedInvoices = invoices.filter(
      (inv) => inv.status !== 'DRAFT' && inv.status !== 'CANCELLED',
    );
    const totalInvoiced = postedInvoices.reduce(
      (sum, inv) => sum + Number(inv.total_amount || 0),
      0,
    );

    // Filter active credit notes
    const postedCreditNotes = creditNotes.filter((cn) => cn.status === 'POSTED');
    const totalCreditNotes = postedCreditNotes.reduce(
      (sum, cn) => sum + Number(cn.total_amount || 0),
      0,
    );

    // Total receipts received from customer (POSTED status)
    const postedPayments = payments.filter((p) => p.status === PaymentStatus.POSTED);
    const totalPaid = postedPayments.reduce(
      (sum, p) => sum + Number(p.amount || 0),
      0,
    );

    // Calculate payment allocations and unallocated advances
    let totalAllocatedPayments = 0;
    const formattedPayments = postedPayments.map((p) => {
      const allocated = (p.allocations || []).reduce(
        (acc, a) => acc + Number(a.allocated_amount || 0),
        0,
      );
      totalAllocatedPayments += allocated;
      const unallocated = Math.max(0, Number(p.amount || 0) - allocated);

      return {
        ...p,
        allocated_amount: Number(allocated.toFixed(2)),
        unallocated_amount: Number(unallocated.toFixed(2)),
        receiving_account_name: p.receiving_account?.account_name || 'Bank Account',
      };
    });

    const unallocatedAdvances = Math.max(
      0,
      Number((totalPaid - totalAllocatedPayments).toFixed(2)),
    );

    const openingBalance = Number(customer.opening_balance || 0);

    // Derived net outstanding balance
    const outstandingBalance = Number(
      (openingBalance + totalInvoiced - totalCreditNotes - totalAllocatedPayments).toFixed(2),
    );

    // Format invoices with calculated GST amount and payment info
    const formattedInvoices = invoices.map((inv) => {
      const gstAmount = Number(
        (
          Number(inv.cgst_amount || 0) +
          Number(inv.sgst_amount || 0) +
          Number(inv.igst_amount || 0) +
          Number(inv.cess_amount || 0)
        ).toFixed(2),
      );
      return {
        ...inv,
        gst_amount: gstAmount,
        amount_received: Number(inv.amount_paid || 0),
        remaining_amount: Number(inv.balance_due || 0),
      };
    });

    // Format credit notes with invoice reference
    const formattedCreditNotes = creditNotes.map((cn) => {
      const gstAmount = Number(
        (
          Number(cn.cgst_amount || 0) +
          Number(cn.sgst_amount || 0) +
          Number(cn.igst_amount || 0) +
          Number(cn.cess_amount || 0)
        ).toFixed(2),
      );
      return {
        ...cn,
        original_invoice_number: cn.invoice?.invoice_number || cn.invoice_id || '-',
        gst_amount: gstAmount,
        total_credit_amount: Number(cn.total_amount || 0),
      };
    });

    // Customer Ageing breakdown based on overdue posted invoices
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const now = today.getTime();
    let current = 0;
    let days1_30 = 0;
    let days31_60 = 0;
    let days61_90 = 0;
    let above90 = 0;

    const invoiceAgeingList: any[] = [];

    for (const inv of postedInvoices) {
      const bal = Number(inv.balance_due) || 0;
      if (bal <= 0) continue;
      const dueDate = new Date(inv.due_date);
      dueDate.setHours(0, 0, 0, 0);
      const due = dueDate.getTime();
      let bucket = 'CURRENT';

      if (due >= now) {
        current += bal;
        bucket = 'CURRENT';
      } else {
        const daysPast = Math.floor((now - due) / (1000 * 60 * 60 * 24));
        if (daysPast <= 30) {
          days1_30 += bal;
          bucket = '1_30_DAYS';
        } else if (daysPast <= 60) {
          days31_60 += bal;
          bucket = '31_60_DAYS';
        } else if (daysPast <= 90) {
          days61_90 += bal;
          bucket = '61_90_DAYS';
        } else {
          above90 += bal;
          bucket = 'ABOVE_90_DAYS';
        }
      }

      invoiceAgeingList.push({
        id: inv.id,
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date,
        due_date: inv.due_date,
        total_amount: Number(inv.total_amount),
        balance_due: bal,
        bucket,
        days_overdue: due < now ? Math.floor((now - due) / (1000 * 60 * 60 * 24)) : 0,
      });
    }

    // Determine last transaction date
    const allDates: number[] = [
      ...postedInvoices.map((inv) => new Date(inv.invoice_date).getTime()),
      ...postedPayments.map((p) => new Date(p.payment_date).getTime()),
      ...postedCreditNotes.map((cn) => new Date(cn.credit_note_date).getTime()),
    ].filter((d) => !isNaN(d));

    const lastTransactionDate =
      allDates.length > 0 ? new Date(Math.max(...allDates)) : null;

    // Chronological statement ledger with credit-note effects
    const statementEntries = [
      ...postedInvoices.map((inv) => ({
        date: inv.invoice_date,
        type: 'INVOICE',
        ref_number: inv.invoice_number,
        description: `Tax Invoice #${inv.invoice_number}`,
        debit: Number(inv.total_amount),
        credit: 0,
        status: inv.status,
      })),
      ...postedCreditNotes.map((cn) => ({
        date: cn.credit_note_date,
        type: 'CREDIT_NOTE',
        ref_number: cn.credit_note_number,
        description: `Credit Note #${cn.credit_note_number}: ${cn.reason}`,
        debit: 0,
        credit: Number(cn.total_amount),
        status: cn.status,
      })),
      ...postedPayments.map((p) => ({
        date: p.payment_date,
        type: 'RECEIPT',
        ref_number: p.receipt_number,
        description: `Payment Receipt #${p.receipt_number} via ${p.payment_mode}`,
        debit: 0,
        credit: Number(
          (p.allocations || []).reduce(
            (allocated, allocation) => allocated + Number(allocation.allocated_amount || 0),
            0,
          ).toFixed(2),
        ),
        status: p.status,
      })),
    ].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );

    let running = openingBalance;
    const ledger = statementEntries.map((entry) => {
      running += entry.debit - entry.credit;
      return {
        ...entry,
        running_balance: Number(running.toFixed(2)),
      };
    });

    return {
      customer: Object.assign(customer, {
        total_invoiced: Number(totalInvoiced.toFixed(2)),
        total_received: Number(totalPaid.toFixed(2)),
        total_credit_notes: Number(totalCreditNotes.toFixed(2)),
        outstanding_balance: outstandingBalance,
      }),
      summary: {
        opening_balance: openingBalance,
        total_invoiced: Number(totalInvoiced.toFixed(2)),
        total_credit_notes: Number(totalCreditNotes.toFixed(2)),
        total_paid: Number(totalPaid.toFixed(2)),
        total_allocated_payments: Number(totalAllocatedPayments.toFixed(2)),
        unallocated_advances: unallocatedAdvances,
        outstanding_balance: outstandingBalance,
        last_transaction_date: lastTransactionDate,
      },
      ageing: {
        current: Number(current.toFixed(2)),
        days1_30: Number(days1_30.toFixed(2)),
        days31_60: Number(days31_60.toFixed(2)),
        days61_90: Number(days61_90.toFixed(2)),
        above90: Number(above90.toFixed(2)),
        opening_balance: openingBalance,
        total_outstanding: Number(
          (current + days1_30 + days31_60 + days61_90 + above90).toFixed(2),
        ),
        invoices: invoiceAgeingList,
      },
      invoices: formattedInvoices,
      payments: formattedPayments,
      credit_notes: formattedCreditNotes,
      ledger,
    };
  }
}
