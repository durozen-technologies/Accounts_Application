
import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';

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
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';

import { AuditService } from '../audit/audit.service';
import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BusinessRole } from '../../shared/enums/business-role.enum';
import { PartiesService } from '../parties/parties.service';
import { VendorsService } from '../vendors/vendors.service';
import { Vendor } from '../vendors/entities/vendor.entity';

interface AuditActor {
  user_id: string;
  ip_address?: string | null;
}

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly auditService: AuditService,
    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
    private readonly notificationsService: NotificationsService,
    private readonly partiesService: PartiesService,
    private readonly vendorsService: VendorsService,
  ) {}

  private getAuditSnapshot(customer: Customer) {
    return {
      customer_code: customer.customer_code,
      name: customer.name,
      business_name: customer.business_name,
      contact_person: customer.contact_person,
      mobile: customer.mobile,
      email: customer.email,
      gstin: customer.gstin,
      billing_address: customer.billing_address,
      city: customer.city,
      state: customer.state,
      state_code: customer.state_code,
      pincode: customer.pincode,
      opening_balance: customer.opening_balance,
      status: customer.status,
    };
  }

  /**
   * Find all customers with search, status, state filtering,
   * sorting, pagination, and derived financial calculations.
   */
  async findAll(query?: CustomerQueryDto): Promise<Customer[]> {
    const qb: SelectQueryBuilder<Customer> = this.customerRepository
      .createQueryBuilder('customer')
      .leftJoinAndSelect('customer.invoices', 'invoices')
      .leftJoinAndSelect('customer.customer_payments', 'customer_payments')
      .leftJoinAndSelect(
        'customer_payments.allocations',
        'payment_allocations',
      )
      .leftJoinAndSelect('customer.credit_notes', 'credit_notes');
    qb.leftJoinAndSelect('customer.party', 'party')
      .leftJoin('party.vendor', 'party_vendor')
      .addSelect(['party_vendor.id', 'party_vendor.vendor_code']);

    if (query?.status) {
      qb.andWhere('customer.status = :status', {
        status: query.status,
      });
    }

    if (query?.state && query.state.trim() && query.state !== 'ALL') {
      qb.andWhere('LOWER(customer.state) = LOWER(:state)', {
        state: query.state.trim(),
      });
    }

    if (query?.search && query.search.trim()) {
      const term = `%${query.search.trim().toLowerCase()}%`;

      qb.andWhere(
        '(LOWER(customer.name) LIKE :term OR LOWER(customer.customer_code) LIKE :term OR customer.mobile LIKE :term OR LOWER(customer.email) LIKE :term OR LOWER(customer.gstin) LIKE :term OR LOWER(customer.city) LIKE :term OR LOWER(customer.business_name) LIKE :term)',
        { term },
      );
    }

    const sortField = query?.sort_by || 'customer.name';
    const sortOrder = query?.sort_order === 'DESC' ? 'DESC' : 'ASC';

    if (
      [
        'customer.name',
        'customer.customer_code',
        'customer.created_at',
      ].includes(sortField)
    ) {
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

    return customers.map((customer) => {
      const postedInvoices = (customer.invoices || []).filter(
        (invoice) =>
          invoice.status !== 'DRAFT' &&
          invoice.status !== 'CANCELLED',
      );

      const totalInvoiced = postedInvoices.reduce(
        (sum, invoice) =>
          sum + Number(invoice.total_amount || 0),
        0,
      );

      const postedPayments = (
        customer.customer_payments || []
      ).filter(
        (payment) => payment.status === PaymentStatus.POSTED,
      );

      const totalReceived = postedPayments.reduce(
        (sum, payment) =>
          sum + Number(payment.amount || 0),
        0,
      );

      const totalAllocatedPayments = postedPayments.reduce(
        (sum, payment) =>
          sum +
          (payment.allocations || []).reduce(
            (allocated, allocation) =>
              allocated +
              Number(allocation.allocated_amount || 0),
            0,
          ),
        0,
      );

      const postedCreditNotes = (
        customer.credit_notes || []
      ).filter(
        (creditNote) => creditNote.status !== 'CANCELLED',
      );

      const totalCreditNotes = postedCreditNotes.reduce(
        (sum, creditNote) =>
          sum + Number(creditNote.total_amount || 0),
        0,
      );

      const openingBalance = Number(
        customer.opening_balance || 0,
      );

      const outstandingBalance = Number(
        (
          openingBalance +
          totalInvoiced -
          totalCreditNotes -
          totalAllocatedPayments
        ).toFixed(2),
      );

      return Object.assign(customer, {
        total_invoiced: Number(totalInvoiced.toFixed(2)),
        total_received: Number(totalReceived.toFixed(2)),
        total_credit_notes: Number(totalCreditNotes.toFixed(2)),
        outstanding_balance: outstandingBalance,
      });
    });
  }

  /**
   * Find a single customer by UUID with all required relations.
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
        'party',
      ],
    });

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    const postedInvoices = (customer.invoices || []).filter(
      (invoice) =>
        invoice.status !== 'DRAFT' &&
        invoice.status !== 'CANCELLED',
    );

    const totalInvoiced = postedInvoices.reduce(
      (sum, invoice) =>
        sum + Number(invoice.total_amount || 0),
      0,
    );

    const postedPayments = (
      customer.customer_payments || []
    ).filter(
      (payment) => payment.status === PaymentStatus.POSTED,
    );

    const totalReceived = postedPayments.reduce(
      (sum, payment) =>
        sum + Number(payment.amount || 0),
      0,
    );

    const totalAllocatedPayments = postedPayments.reduce(
      (sum, payment) =>
        sum +
        (payment.allocations || []).reduce(
          (allocated, allocation) =>
            allocated +
            Number(allocation.allocated_amount || 0),
          0,
        ),
      0,
    );

    const postedCreditNotes = (
      customer.credit_notes || []
    ).filter(
      (creditNote) => creditNote.status !== 'CANCELLED',
    );

    const totalCreditNotes = postedCreditNotes.reduce(
      (sum, creditNote) =>
        sum + Number(creditNote.total_amount || 0),
      0,
    );

    const openingBalance = Number(
      customer.opening_balance || 0,
    );

    const outstandingBalance = Number(
      (
        openingBalance +
        totalInvoiced -
        totalCreditNotes -
        totalAllocatedPayments
      ).toFixed(2),
    );

    return Object.assign(customer, {
      total_invoiced: Number(totalInvoiced.toFixed(2)),
      total_received: Number(totalReceived.toFixed(2)),
      total_credit_notes: Number(totalCreditNotes.toFixed(2)),
      outstanding_balance: outstandingBalance,
    });
  }

  /**
   * Create a new customer.
   * Customer creation and opening-balance journal posting
   * are performed in one database transaction.
   */
  async create(
    dto: CreateCustomerDto,
    actor: AuditActor,
  ): Promise<Customer> {
    const businessRoles = dto.business_roles ?? [BusinessRole.CUSTOMER];
    if (!businessRoles.includes(BusinessRole.CUSTOMER)) {
      throw new BadRequestException(
        'The Customer role is required in Customer Master. Create vendor-only parties from Vendor Master.',
      );
    }

    if (!dto.name || !dto.name.trim()) {
      throw new BadRequestException(
        'Customer Name is mandatory.',
      );
    }

    const cleanName = dto.name.trim();

    if (!dto.mobile || !dto.mobile.trim()) {
      throw new BadRequestException(
        'Mobile Number is mandatory.',
      );
    }

    const cleanMobile = dto.mobile.trim().replace(/\D/g, '');

    if (
      cleanMobile.length !== 10 ||
      !/^[6-9][0-9]{9}$/.test(cleanMobile)
    ) {
      throw new BadRequestException(
        'Mobile Number must be exactly 10 digits starting with 6, 7, 8, or 9 (cannot exceed 10 digits).',
      );
    }

    let cleanEmail: string | undefined = undefined;

    if (dto.email && dto.email.trim()) {
      cleanEmail = dto.email.trim().toLowerCase();

      const atMatches = cleanEmail.match(/@/g);

      if (!atMatches || atMatches.length === 0) {
        throw new BadRequestException(
          'Email must contain exactly one @ symbol (e.g. sowmi@gmail.com).',
        );
      }

      if (atMatches.length > 1) {
        throw new BadRequestException(
          'Email cannot have more than one @ symbol.',
        );
      }

      const atIndex = cleanEmail.indexOf('@');
      const localPart = cleanEmail.slice(0, atIndex);
      const domainPart = cleanEmail.slice(atIndex + 1);

      if (!localPart) {
        throw new BadRequestException(
          'Email must have a name before @.',
        );
      }

      if (!domainPart) {
        throw new BadRequestException(
          'Email must have a domain after @.',
        );
      }

      if (
        !domainPart.includes('.') ||
        domainPart.startsWith('.')
      ) {
        throw new BadRequestException(
          'Email domain must include a valid extension.',
        );
      }

      if (
        !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(
          cleanEmail,
        )
      ) {
        throw new BadRequestException(
          'Invalid email format.',
        );
      }
    }

    let cleanGstin: string | undefined = undefined;

    if (
      dto.gstin !== undefined &&
      dto.gstin !== null &&
      dto.gstin !== ''
    ) {
      cleanGstin = dto.gstin.toUpperCase();

      const gstinValidation =
        validateGSTINFormat(cleanGstin);

      if (!gstinValidation.valid) {
        throw new BadRequestException(
          gstinValidation.error,
        );
      }
    }

    if (
      !dto.billing_address ||
      !dto.billing_address.trim()
    ) {
      throw new BadRequestException(
        'Billing Address is mandatory.',
      );
    }

    const stateValidation = validateStateAndCode(
      dto.state,
      dto.state_code,
    );

    if (!stateValidation.valid) {
      throw new BadRequestException(
        stateValidation.error,
      );
    }

    const canonicalState =
      stateValidation.canonicalName || dto.state.trim();

    const canonicalStateCode =
      stateValidation.code ||
      dto.state_code.trim().padStart(2, '0');

    const openingBalance =
      dto.opening_balance === undefined
        ? 0
        : Number(dto.opening_balance);

    if (
      !Number.isFinite(openingBalance) ||
      openingBalance < 0
    ) {
      throw new BadRequestException(
        'Opening balance must be a valid non-negative amount.',
      );
    }

    const existingMobile =
      await this.customerRepository.findOne({
        where: { mobile: cleanMobile },
      });

    if (existingMobile) {
      throw new ConflictException(
        `A customer with mobile number "${cleanMobile}" already exists (${existingMobile.name} - ${existingMobile.customer_code}).`,
      );
    }

    if (cleanGstin) {
      const existingGstin =
        await this.customerRepository.findOne({
          where: { gstin: cleanGstin },
        });

      if (existingGstin) {
        throw new ConflictException(
          'This GSTIN is already registered.',
        );
      }
    }

    let customerCode = dto.customer_code?.trim();

    if (!customerCode) {
      const count = await this.customerRepository.count();

      customerCode = `CUST-${String(count + 1).padStart(4, '0')}`;
    } else {
      const existingCode =
        await this.customerRepository.findOne({
          where: { customer_code: customerCode },
        });

      if (existingCode) {
        throw new ConflictException(
          `Customer code "${customerCode}" already exists.`,
        );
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
      const creation =
        await this.dataSource.transaction(async (manager) => {
          const party = await this.partiesService.upsertFromCustomer(
            manager,
            customer,
            true,
          );
          const existingCustomer = await manager
            .getRepository(Customer)
            .findOne({ where: { party_id: party.id } });
          if (existingCustomer) {
            throw new ConflictException(
              `This party already has customer ID ${existingCustomer.customer_code}.`,
            );
          }

          customer.party_id = party.id;
          customer.name = party.name;
          customer.business_name = party.business_name;
          customer.contact_person = party.contact_person;
          customer.mobile = party.mobile;
          customer.email = party.email;
          customer.gstin = party.gstin;
          customer.billing_address = party.address;
          customer.city = party.city;
          customer.state = party.state;
          customer.state_code = party.state_code;
          customer.pincode = party.pincode;
          const saved = await manager.save(customer);
          let createdVendor: Vendor | null = null;

          if (businessRoles.includes(BusinessRole.VENDOR)) {
            createdVendor =
              await this.vendorsService.createLinkedPartyRole(
                manager,
                party,
              );
          }

          if (openingBalance > 0) {
            const activeFy =
              await this.companyService.getActiveFinancialYear();

            if (!activeFy) {
              throw new BadRequestException(
                'No active financial year found for opening balance posting.',
              );
            }

            await this.postOpeningBalanceAdjustment(
              manager,
              saved.id,
              openingBalance,
              actor.user_id,
              activeFy.id,
            );
          }

          return { savedCustomer: saved, createdVendor };
        });

      const { savedCustomer, createdVendor } = creation;
      const auditLog = await this.auditService.log({
        user_id: actor.user_id,
        action: 'CREATE',
        entity_type: 'CUSTOMER',
        entity_id: savedCustomer.id,
        ip_address: actor.ip_address,
        new_values: this.getAuditSnapshot(savedCustomer),
      });

      // Send notification to the other role after successful creation.
      await this.notificationsService.notifyOtherRoleSafely(
        actor.user_id,
        {
          title: 'New customer created',
          message: `A new customer, ${savedCustomer.name}, has been added.`,
          type: 'CUSTOMER_CREATED',
          module: 'customers',
          related_record_id: savedCustomer.id,
          event_key: `audit:${auditLog.id}:notification`,
        },
      );

      if (createdVendor) {
        await this.vendorsService.recordVendorCreation(
          createdVendor,
          actor.user_id,
        );
      }

      return savedCustomer;
    } catch (error: any) {
      if (error?.code === '23505') {
        const constraint =
          error?.constraint ?? error?.driverError?.constraint;
        if (constraint === 'UQ_parties_gstin') {
          throw new ConflictException(
            'This GSTIN is already registered.',
          );
        }
        throw new ConflictException(
          'A customer with this code, mobile, or GSTIN already exists.',
        );
      }

      throw error;
    }
  }

  async getRoleSummary(): Promise<{
    total_customers: number;
    active_customers: number;
    inactive_customers: number;
    total_vendors: number;
    both_roles: number;
  }> {
    const [summary]: Array<Record<string, string | number>> =
      await this.dataSource.query(`
        SELECT
          (SELECT COUNT(DISTINCT c.party_id)::text
            FROM customers c) AS total_customers,
          (SELECT COUNT(DISTINCT c.party_id)::text
            FROM customers c
            WHERE c.status = 'ACTIVE') AS active_customers,
          (SELECT COUNT(DISTINCT c.party_id)::text
            FROM customers c
            WHERE c.status = 'INACTIVE') AS inactive_customers,
          (SELECT COUNT(DISTINCT v.party_id)::text
            FROM vendors v) AS total_vendors,
          (SELECT COUNT(DISTINCT c.party_id)::text
            FROM customers c
            INNER JOIN vendors v
              ON v.party_id = c.party_id) AS both_roles
      `);

    return {
      total_customers: Number(summary.total_customers),
      active_customers: Number(summary.active_customers),
      inactive_customers: Number(summary.inactive_customers),
      total_vendors: Number(summary.total_vendors),
      both_roles: Number(summary.both_roles),
    };
  }

  /**
   * Update an existing customer.
   * Opening-balance changes are posted as accounting adjustments.
   */
  async update(
    id: string,
    dto: UpdateCustomerDto,
    actor: AuditActor,
  ): Promise<Customer> {
    if (
      dto.business_roles &&
      !dto.business_roles.includes(BusinessRole.CUSTOMER)
    ) {
      throw new BadRequestException(
        'The Customer role cannot be removed from Customer Master.',
      );
    }

    const customer = await this.findById(id);

    const oldValues = this.getAuditSnapshot(customer);

    const previousOpeningBalance =
      Number(customer.opening_balance) || 0;

    let cleanMobile = customer.mobile;

    if (
      dto.mobile !== undefined &&
      dto.mobile.trim() !== customer.mobile
    ) {
      cleanMobile = dto.mobile.trim().replace(/\D/g, '');

      if (
        cleanMobile.length !== 10 ||
        !/^[6-9][0-9]{9}$/.test(cleanMobile)
      ) {
        throw new BadRequestException(
          'Mobile Number must be exactly 10 digits starting with 6, 7, 8, or 9 (cannot exceed 10 digits).',
        );
      }

      const existingMobile =
        await this.customerRepository.findOne({
          where: { mobile: cleanMobile },
        });

      if (existingMobile && existingMobile.id !== id) {
        throw new ConflictException(
          `A customer with mobile number "${cleanMobile}" already exists (${existingMobile.name} - ${existingMobile.customer_code}).`,
        );
      }

      customer.mobile = cleanMobile;
    }

    if (dto.email !== undefined) {
      const trimmedEmail =
        dto.email?.trim().toLowerCase() || '';

      if (trimmedEmail) {
        const atMatches = trimmedEmail.match(/@/g);
        const atIndex = trimmedEmail.indexOf('@');

        const localPart =
          atIndex >= 0
            ? trimmedEmail.slice(0, atIndex)
            : '';

        const domainPart =
          atIndex >= 0
            ? trimmedEmail.slice(atIndex + 1)
            : '';

        if (!atMatches || atMatches.length !== 1) {
          throw new BadRequestException(
            'Email must contain exactly one @ symbol.',
          );
        }

        if (!localPart || !domainPart) {
          throw new BadRequestException(
            'Email must contain a name and domain.',
          );
        }

        if (
          !domainPart.includes('.') ||
          domainPart.startsWith('.')
        ) {
          throw new BadRequestException(
            'Email domain must include a valid extension.',
          );
        }

        if (
          !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(
            trimmedEmail,
          )
        ) {
          throw new BadRequestException(
            'Invalid email format.',
          );
        }

        customer.email = trimmedEmail;
      } else {
        customer.email = null;
      }
    }

    let cleanGstin = customer.gstin;

    if (dto.gstin !== undefined) {
      const trimmed = dto.gstin ?? '';

      if (trimmed) {
        const uppercaseGstin = trimmed.toUpperCase();

        const gstinValidation =
          validateGSTINFormat(uppercaseGstin);

        if (!gstinValidation.valid) {
          throw new BadRequestException(
            gstinValidation.error,
          );
        }

        if (uppercaseGstin !== customer.gstin) {
          const existingGstin =
            await this.customerRepository.findOne({
              where: { gstin: uppercaseGstin },
            });

          if (existingGstin && existingGstin.id !== id) {
            throw new ConflictException(
              'This GSTIN is already registered.',
            );
          }
        }

        cleanGstin = uppercaseGstin;
      } else {
        cleanGstin = null;
      }

      customer.gstin = cleanGstin;
    }

    const targetState =
      dto.state !== undefined
        ? dto.state.trim()
        : customer.state;

    const targetStateCode =
      dto.state_code !== undefined
        ? dto.state_code.trim()
        : customer.state_code;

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
        throw new BadRequestException(
          stateValidation.error,
        );
      }

      const canonicalState =
        stateValidation.canonicalName || targetState;

      const canonicalStateCode =
        stateValidation.code ||
        targetStateCode.padStart(2, '0');

      customer.state = canonicalState;
      customer.state_code = canonicalStateCode;
    }

    if (dto.opening_balance !== undefined) {
      const openingBalance = Number(dto.opening_balance);

      if (
        !Number.isFinite(openingBalance) ||
        openingBalance < 0
      ) {
        throw new BadRequestException(
          'Opening balance must be a valid non-negative amount.',
        );
      }

      customer.opening_balance = openingBalance;
    }

    if (dto.name !== undefined) {
      if (!dto.name.trim()) {
        throw new BadRequestException(
          'Customer Name cannot be empty.',
        );
      }

      customer.name = dto.name.trim();
    }

    if (dto.business_name !== undefined) {
      customer.business_name =
        dto.business_name?.trim() || null;
    }

    if (dto.contact_person !== undefined) {
      customer.contact_person =
        dto.contact_person?.trim() || null;
    }

    if (dto.billing_address !== undefined) {
      if (!dto.billing_address.trim()) {
        throw new BadRequestException(
          'Billing Address cannot be empty.',
        );
      }

      customer.billing_address =
        dto.billing_address.trim();
    }

    if (dto.city !== undefined) {
      customer.city =
        dto.city?.trim() || customer.city;
    }

    if (dto.pincode !== undefined) {
      customer.pincode =
        dto.pincode?.trim() || null;
    }

    if (dto.status !== undefined) {
      customer.status = dto.status;
    }

    try {
      const updateResult =
        await this.dataSource.transaction(async (manager) => {
          const savedCustomer = await manager.save(customer);
          const party = await this.partiesService.upsertFromCustomer(
            manager,
            savedCustomer,
          );
          savedCustomer.party_id = party.id;
          let createdVendor: Vendor | null = null;

          if (dto.business_roles?.includes(BusinessRole.VENDOR)) {
            createdVendor =
              await this.vendorsService.createLinkedPartyRole(
                manager,
                party,
              );
          }

          const openingBalanceDelta =
            Number(savedCustomer.opening_balance) -
            previousOpeningBalance;

          if (openingBalanceDelta !== 0) {
            const activeFy =
              await this.companyService.getActiveFinancialYear();

            if (!activeFy) {
              throw new BadRequestException(
                'No active financial year found for opening balance posting.',
              );
            }

            await this.postOpeningBalanceAdjustment(
              manager,
              savedCustomer.id,
              openingBalanceDelta,
              actor.user_id,
              activeFy.id,
            );
          }

          return { savedCustomer, createdVendor };
        });

      const { savedCustomer: updatedCustomer, createdVendor } = updateResult;
      await this.auditService.log({
        user_id: actor.user_id,
        action: 'UPDATE',
        entity_type: 'CUSTOMER',
        entity_id: updatedCustomer.id,
        ip_address: actor.ip_address,
        old_values: oldValues,
        new_values: this.getAuditSnapshot(updatedCustomer),
      });

      if (createdVendor) {
        await this.vendorsService.recordVendorCreation(
          createdVendor,
          actor.user_id,
        );
      }

      return updatedCustomer;
    } catch (error: any) {
      if (error?.code === '23505') {
        const constraint =
          error?.constraint ?? error?.driverError?.constraint;
        if (constraint === 'UQ_parties_gstin') {
          throw new ConflictException(
            'This GSTIN is already registered.',
          );
        }
        throw new ConflictException(
          'A customer with this mobile or GSTIN already exists.',
        );
      }

      throw error;
    }
  }

  /**
   * Post customer opening-balance adjustments.
   *
   * Account 1100: Accounts Receivable
   * Account 3200: Opening Balance Equity
   */
  private async postOpeningBalanceAdjustment(
    manager: EntityManager,
    customerId: string,
    adjustment: number,
    userId: string,
    financialYearId: string,
  ): Promise<void> {
    const arAccount =
      await this.accountingService.getAccountByCode('1100');

    const openingEquityAccount =
      await this.accountingService.getAccountByCode('3200');

    if (!arAccount || !openingEquityAccount) {
      throw new BadRequestException(
        'Opening balance accounts (1100 Accounts Receivable and 3200 Opening Balance Equity) must be configured.',
      );
    }

    const amount = Math.abs(
      Number(adjustment.toFixed(2)),
    );

    await this.accountingService.postJournalEntry(
      {
        narration: `Customer opening balance adjustment ${customerId}`,
        posting_date: new Date(),
        source_type: JournalSourceType.OPENING,
        source_id: customerId,
        financial_year_id: financialYearId,
        created_by_id: userId,
        lines:
          adjustment > 0
            ? [
                {
                  account_id: arAccount.id,
                  debit: amount,
                  credit: 0,
                },
                {
                  account_id: openingEquityAccount.id,
                  debit: 0,
                  credit: amount,
                },
              ]
            : [
                {
                  account_id: openingEquityAccount.id,
                  debit: amount,
                  credit: 0,
                },
                {
                  account_id: arAccount.id,
                  debit: 0,
                  credit: amount,
                },
              ],
      },
      manager,
    );
  }

  /**
   * Customer profile, derived ledger and receivables ageing.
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
        new Date(b.invoice_date).getTime() -
        new Date(a.invoice_date).getTime(),
    );

    const payments = (
      customer.customer_payments || []
    ).sort(
      (a, b) =>
        new Date(b.payment_date).getTime() -
        new Date(a.payment_date).getTime(),
    );

    const creditNotes = (
      customer.credit_notes || []
    ).sort(
      (a, b) =>
        new Date(b.credit_note_date).getTime() -
        new Date(a.credit_note_date).getTime(),
    );

    const postedInvoices = invoices.filter(
      (invoice) =>
        invoice.status !== 'DRAFT' &&
        invoice.status !== 'CANCELLED',
    );

    const totalInvoiced = postedInvoices.reduce(
      (sum, invoice) =>
        sum + Number(invoice.total_amount || 0),
      0,
    );

    const postedCreditNotes = creditNotes.filter(
      (creditNote) => creditNote.status === 'POSTED',
    );

    const totalCreditNotes = postedCreditNotes.reduce(
      (sum, creditNote) =>
        sum + Number(creditNote.total_amount || 0),
      0,
    );

    const postedPayments = payments.filter(
      (payment) => payment.status === PaymentStatus.POSTED,
    );

    const totalPaid = postedPayments.reduce(
      (sum, payment) =>
        sum + Number(payment.amount || 0),
      0,
    );

    let totalAllocatedPayments = 0;

    const formattedPayments = postedPayments.map(
      (payment) => {
        const allocated = (
          payment.allocations || []
        ).reduce(
          (sum, allocation) =>
            sum +
            Number(allocation.allocated_amount || 0),
          0,
        );

        totalAllocatedPayments += allocated;

        const unallocated = Math.max(
          0,
          Number(payment.amount || 0) - allocated,
        );

        return {
          ...payment,
          allocated_amount: Number(allocated.toFixed(2)),
          unallocated_amount: Number(unallocated.toFixed(2)),
          receiving_account_name:
            payment.receiving_account?.account_name ||
            'Bank Account',
        };
      },
    );

    const unallocatedAdvances = Math.max(
      0,
      Number(
        (totalPaid - totalAllocatedPayments).toFixed(2),
      ),
    );

    const openingBalance = Number(
      customer.opening_balance || 0,
    );

    const outstandingBalance = Number(
      (
        openingBalance +
        totalInvoiced -
        totalCreditNotes -
        totalAllocatedPayments
      ).toFixed(2),
    );

    const formattedInvoices = invoices.map((invoice) => {
      const gstAmount = Number(
        (
          Number(invoice.cgst_amount || 0) +
          Number(invoice.sgst_amount || 0) +
          Number(invoice.igst_amount || 0) +
          Number(invoice.cess_amount || 0)
        ).toFixed(2),
      );

      return {
        ...invoice,
        gst_amount: gstAmount,
        amount_received: Number(invoice.amount_paid || 0),
        remaining_amount: Number(invoice.balance_due || 0),
      };
    });

    const formattedCreditNotes = creditNotes.map(
      (creditNote) => {
        const gstAmount = Number(
          (
            Number(creditNote.cgst_amount || 0) +
            Number(creditNote.sgst_amount || 0) +
            Number(creditNote.igst_amount || 0) +
            Number(creditNote.cess_amount || 0)
          ).toFixed(2),
        );

        return {
          ...creditNote,
          original_invoice_number:
            creditNote.invoice?.invoice_number ||
            creditNote.invoice_id ||
            '-',
          gst_amount: gstAmount,
          total_credit_amount: Number(
            creditNote.total_amount || 0,
          ),
        };
      },
    );

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const now = today.getTime();

    let current = 0;
    let days1_30 = 0;
    let days31_60 = 0;
    let days61_90 = 0;
    let above90 = 0;

    const invoiceAgeingList: any[] = [];

    for (const invoice of postedInvoices) {
      const balance = Number(invoice.balance_due) || 0;

      if (balance <= 0) {
        continue;
      }

      const dueDate = new Date(invoice.due_date);
      dueDate.setHours(0, 0, 0, 0);

      const due = dueDate.getTime();

      let bucket = 'CURRENT';

      if (due >= now) {
        current += balance;
        bucket = 'CURRENT';
      } else {
        const daysPast = Math.floor(
          (now - due) / (1000 * 60 * 60 * 24),
        );

        if (daysPast <= 30) {
          days1_30 += balance;
          bucket = '1_30_DAYS';
        } else if (daysPast <= 60) {
          days31_60 += balance;
          bucket = '31_60_DAYS';
        } else if (daysPast <= 90) {
          days61_90 += balance;
          bucket = '61_90_DAYS';
        } else {
          above90 += balance;
          bucket = 'ABOVE_90_DAYS';
        }
      }

      invoiceAgeingList.push({
        id: invoice.id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        total_amount: Number(invoice.total_amount),
        balance_due: balance,
        bucket,
        days_overdue:
          due < now
            ? Math.floor(
                (now - due) / (1000 * 60 * 60 * 24),
              )
            : 0,
      });
    }

    const allDates: number[] = [
      ...postedInvoices.map(
        (invoice) =>
          new Date(invoice.invoice_date).getTime(),
      ),
      ...postedPayments.map(
        (payment) =>
          new Date(payment.payment_date).getTime(),
      ),
      ...postedCreditNotes.map(
        (creditNote) =>
          new Date(creditNote.credit_note_date).getTime(),
      ),
    ].filter((date) => !isNaN(date));

    const lastTransactionDate =
      allDates.length > 0
        ? new Date(Math.max(...allDates))
        : null;

    const receiptStatementEntries = postedPayments.flatMap((payment) => {
      const allocated = Number(
        (payment.allocations || [])
          .reduce(
            (sum, allocation) =>
              sum + Number(allocation.allocated_amount || 0),
            0,
          )
          .toFixed(2),
      );
      const unallocated = Number(
        Math.max(0, Number(payment.amount || 0) - allocated).toFixed(2),
      );
      const entries = [];

      if (allocated > 0) {
        entries.push({
          date: payment.payment_date,
          type: 'RECEIPT',
          ref_number: payment.receipt_number,
          description: `Payment Receipt #${payment.receipt_number} via ${payment.payment_mode}`,
          debit: 0,
          credit: allocated,
          status: payment.status,
        });
      }

      if (unallocated > 0) {
        entries.push({
          date: payment.payment_date,
          type: 'CUSTOMER_ADVANCE',
          ref_number: payment.receipt_number,
          description: `Unallocated customer advance from Payment Receipt #${payment.receipt_number}`,
          debit: 0,
          credit: unallocated,
          status: payment.status,
        });
      }

      return entries;
    });

    const statementEntries = [
      ...postedInvoices.map((invoice) => ({
        date: invoice.invoice_date,
        type: 'INVOICE',
        ref_number: invoice.invoice_number,
        description: `Tax Invoice #${invoice.invoice_number}`,
        debit: Number(invoice.total_amount),
        credit: 0,
        status: invoice.status,
      })),

      ...postedCreditNotes.map((creditNote) => ({
        date: creditNote.credit_note_date,
        type: 'CREDIT_NOTE',
        ref_number: creditNote.credit_note_number,
        description: `Credit Note #${creditNote.credit_note_number}: ${creditNote.reason}`,
        debit: 0,
        credit: Number(creditNote.total_amount),
        status: creditNote.status,
      })),
      ...receiptStatementEntries,
    ].sort(
      (a, b) =>
        new Date(a.date).getTime() -
        new Date(b.date).getTime(),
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
        total_credit_notes: Number(
          totalCreditNotes.toFixed(2),
        ),
        outstanding_balance: outstandingBalance,
      }),

      summary: {
        opening_balance: openingBalance,
        total_invoiced: Number(totalInvoiced.toFixed(2)),
        total_credit_notes: Number(
          totalCreditNotes.toFixed(2),
        ),
        total_paid: Number(totalPaid.toFixed(2)),
        total_allocated_payments: Number(
          totalAllocatedPayments.toFixed(2),
        ),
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
          (
            current +
            days1_30 +
            days31_60 +
            days61_90 +
            above90
          ).toFixed(2),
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
