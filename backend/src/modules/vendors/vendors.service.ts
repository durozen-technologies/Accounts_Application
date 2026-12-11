
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  Repository,
  Not,
  DataSource,
  In,
  EntityManager,
} from 'typeorm';

import { Vendor } from './entities/vendor.entity';

import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { VendorBillItem } from '../vendor-bills/entities/vendor-bill-item.entity';

import { VendorPayment } from '../payables/entities/vendor-payment.entity';
import { VendorPaymentAllocation } from '../payables/entities/vendor-payment-allocation.entity';

import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { VendorDebitNote } from '../vendor-debit-notes/entities/vendor-debit-note.entity';

import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { CreateVendorDto } from './dto/create-vendor.dto';
import { UpdateVendorDto } from './dto/update-vendor.dto';

import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { PartiesService } from '../parties/parties.service';
import { Party } from '../parties/entities/party.entity';
import { BusinessRole } from '../../shared/enums/business-role.enum';
import { Customer } from '../customers/entities/customer.entity';
import { validateGSTINFormat } from '../customers/constants/indian-states.constant';

export interface LedgerEntry {
  id: string;
  date: string;
  type: 'BILL' | 'PAYMENT' | 'DEBIT_NOTE';
  reference: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

@Injectable()
export class VendorsService {
  constructor(
    @InjectRepository(Vendor)
    private readonly vendorRepository: Repository<Vendor>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,

    @InjectRepository(VendorPayment)
    private readonly paymentRepository: Repository<VendorPayment>,

    @InjectRepository(VendorDebitNote)
    private readonly debitNoteRepository: Repository<VendorDebitNote>,

    private readonly dataSource: DataSource,

    private readonly auditService: AuditService,

    private readonly notificationsService: NotificationsService,

    private readonly partiesService: PartiesService,
  ) {}

  // ==========================================
  // SAFE AUDIT SNAPSHOT
  // ==========================================

  private createAuditSnapshot(vendor: Vendor) {
    return {
      id: vendor.id,
      vendor_code: vendor.vendor_code,
      name: vendor.name,
      mobile: vendor.mobile,
      email: vendor.email,
      gstin: vendor.gstin,
      city: vendor.city,
      opening_balance: vendor.opening_balance,
      bank_verification_status:
        vendor.bank_verification_status,
    };
  }

  private createCustomerAuditSnapshot(customer: Customer) {
    return {
      id: customer.id,
      customer_code: customer.customer_code,
      name: customer.name,
      mobile: customer.mobile,
      email: customer.email,
      gstin: customer.gstin,
      city: customer.city,
      opening_balance: customer.opening_balance,
      status: customer.status,
    };
  }

  // ==========================================
  // HELPER METHODS
  // ==========================================

  private round(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private normalizeDate(value: Date | string): string {
    if (typeof value === 'string') {
      return value.slice(0, 10);
    }

    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  // ==========================================
  // AUTOMATIC VENDOR CODE GENERATION
  // ==========================================

  private async generateVendorCode(
    repository: Repository<Vendor> = this.vendorRepository,
  ): Promise<string> {
    const latestVendor = await repository
      .createQueryBuilder('vendor')
      .where("vendor.vendor_code LIKE 'VEN-%'")
      .orderBy('vendor.vendor_code', 'DESC')
      .getOne();

    const latestNumber = latestVendor
      ? Number(latestVendor.vendor_code.replace('VEN-', ''))
      : 0;

    if (!Number.isSafeInteger(latestNumber) || latestNumber < 0) {
      throw new ConflictException(
        'Unable to generate vendor code.',
      );
    }

    return `VEN-${String(latestNumber + 1).padStart(5, '0')}`;
  }

  // ==========================================
  // DUPLICATE MOBILE VALIDATION
  // ==========================================

  private async checkDuplicateMobile(
    mobile: string | undefined,
    excludeId?: string,
  ): Promise<void> {
    if (!mobile) return;

    const existing = await this.vendorRepository.findOne({
      where: {
        mobile,
        ...(excludeId ? { id: Not(excludeId) } : {}),
      },
    });

    if (existing) {
      throw new ConflictException(
        'Vendor with this phone number already exists',
      );
    }
  }

  // ==========================================
  // DUPLICATE GSTIN VALIDATION
  // ==========================================

  private async checkDuplicateGstin(
    gstin: string | undefined,
    excludeId?: string,
  ): Promise<void> {
    if (!gstin) return;

    const normalizedGstin = gstin.toUpperCase();

    const existing = await this.vendorRepository.findOne({
      where: {
        gstin: normalizedGstin,
        ...(excludeId ? { id: Not(excludeId) } : {}),
      },
    });

    if (existing) {
      throw new ConflictException(
        'This GSTIN is already registered.',
      );
    }
  }

  // ==========================================
  // CREATE VENDOR + AUDIT + NOTIFICATION
  // ==========================================

  async create(
    createVendorDto: CreateVendorDto,
    userId: string,
  ) {
    const businessRoles =
      createVendorDto.business_roles ?? [BusinessRole.VENDOR];
    if (!businessRoles.includes(BusinessRole.VENDOR)) {
      throw new BadRequestException(
        'The Vendor role is required in Vendor Master.',
      );
    }

    const mobile = createVendorDto.mobile?.trim();
    const gstin = createVendorDto.gstin?.toUpperCase();

    if (gstin) {
      const validation = validateGSTINFormat(gstin);
      if (!validation.valid) {
        throw new BadRequestException(validation.error);
      }
    }

    await this.checkDuplicateMobile(mobile);
    await this.checkDuplicateGstin(gstin);

    const creation = await this.dataSource.transaction(
      async (manager) => {
        const vendorRepo = manager.getRepository(Vendor);

        const vendor = vendorRepo.create({
          ...createVendorDto,
          mobile,
          gstin: gstin || undefined,
          vendor_code: '',
          city: createVendorDto.city?.trim() || '',
          bank_ifsc: createVendorDto.bank_ifsc
            ?.trim()
            .toUpperCase(),
          bank_verification_status:
            createVendorDto.bank_name &&
            createVendorDto.bank_account_number &&
            createVendorDto.bank_ifsc
              ? 'PENDING'
              : 'NOT_SUBMITTED',
          bank_verified_by_id: null,
          bank_verified_at: null,
          bank_verification_notes: null,
        });

        const party = await this.partiesService.upsertFromVendor(
          manager,
          vendor,
          true,
          createVendorDto.business_name,
        );
        vendor.party_id = party.id;
        vendor.name = party.business_name || party.name;
        vendor.contact_person = party.contact_person;
        vendor.mobile = party.mobile;
        vendor.email = party.email;
        vendor.gstin = party.gstin;
        vendor.address = party.address;
        vendor.city = party.city;
        vendor.state = party.state;
        vendor.state_code = party.state_code;
        vendor.pincode = party.pincode;

        const existingRole = await vendorRepo.findOne({
          where: { party_id: party.id },
        });
        if (existingRole) {
          throw new ConflictException(
            `This party already has vendor ID ${existingRole.vendor_code}.`,
          );
        }

        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtext($1))',
          ['accounts_software_vendor_code_sequence'],
        );
        vendor.vendor_code = await this.generateVendorCode(vendorRepo);

        const savedVendor = await vendorRepo.save(vendor);
        const createdCustomer = businessRoles.includes(BusinessRole.CUSTOMER)
          ? await this.partiesService.getOrCreateForCustomerRole(
              manager,
              party,
            )
          : null;

        return { savedVendor, createdCustomer };
      },
    );

    const { savedVendor, createdCustomer } = creation;
    await this.recordVendorCreation(savedVendor, userId);
    if (createdCustomer) {
      await this.recordLinkedCustomerCreation(createdCustomer, userId);
    }

    return savedVendor;
  }

  async createLinkedPartyRole(
    manager: EntityManager,
    party: Party,
  ): Promise<Vendor | null> {
    return this.partiesService.getOrCreateForVendorRole(manager, party);
  }

  async recordVendorCreation(
    savedVendor: Vendor,
    userId: string,
  ): Promise<void> {
    const auditLog = await this.auditService.log({
      user_id: userId,
      action: 'CREATE_VENDOR',
      entity_type: 'VENDOR',
      entity_id: savedVendor.id,
      new_values: this.createAuditSnapshot(savedVendor),
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'New vendor created',
      message: `A new vendor, ${savedVendor.name}, has been added.`,
      type: 'VENDOR_CREATED',
      module: 'vendors',
      related_record_id: savedVendor.id,
      event_key: `audit:${auditLog.id}:notification`,
    });
  }

  private async recordLinkedCustomerCreation(
    customer: Customer,
    userId: string,
  ): Promise<void> {
    const auditLog = await this.auditService.log({
      user_id: userId,
      action: 'CREATE',
      entity_type: 'CUSTOMER',
      entity_id: customer.id,
      new_values: this.createCustomerAuditSnapshot(customer),
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'New customer created',
      message: `A new customer, ${customer.name}, has been added.`,
      type: 'CUSTOMER_CREATED',
      module: 'customers',
      related_record_id: customer.id,
      event_key: `audit:${auditLog.id}:notification`,
    });
  }

  // ==========================================
  // VENDOR SUMMARY
  // ==========================================

  async getSummary() {
    const vendorCounts = await this.vendorRepository
      .createQueryBuilder('vendor')
      .select('COUNT(DISTINCT vendor.party_id)', 'total_vendors')
      .addSelect(
        `COUNT(DISTINCT vendor.party_id) FILTER (WHERE vendor.status = 'ACTIVE')`,
        'active_vendors',
      )
      .addSelect(
        `COUNT(DISTINCT vendor.party_id) FILTER (WHERE vendor.status = 'INACTIVE')`,
        'inactive_vendors',
      )
      .getRawOne();

    const openingResult = await this.vendorRepository
      .createQueryBuilder('vendor')
      .select(
        'COALESCE(SUM(vendor.opening_balance), 0)',
        'opening_balance',
      )
      .getRawOne();

    const billOutstandingResult = await this.billRepository
      .createQueryBuilder('bill')
      .select(
        `COALESCE(
          SUM(
            CASE
              WHEN bill.balance_due IS NOT NULL
                THEN bill.balance_due
              ELSE
                bill.total_amount - COALESCE(bill.amount_paid, 0)
            END
          ),
          0
        )`,
        'total_outstanding',
      )
      .where('bill.status IN (:...statuses)', {
        statuses: ['POSTED', 'PARTIALLY_PAID'],
      })
      .getRawOne();

    const paymentResult = await this.paymentRepository
      .createQueryBuilder('payment')
      .select('COALESCE(SUM(payment.amount), 0)', 'total_paid')
      .where('payment.status = :status', { status: 'POSTED' })
      .getRawOne();

    const debitNoteResult = await this.debitNoteRepository
      .createQueryBuilder('note')
      .select('COALESCE(SUM(note.total_amount), 0)', 'total_debit_notes')
      .where('note.status = :status', { status: 'POSTED' })
      .getRawOne();

    const totalOutstanding =
      Number(openingResult?.opening_balance || 0) +
      Number(billOutstandingResult?.total_outstanding || 0) -
      Number(paymentResult?.total_paid || 0) -
      Number(debitNoteResult?.total_debit_notes || 0);

    return {
      total_vendors: Number(vendorCounts?.total_vendors || 0),
      active_vendors: Number(vendorCounts?.active_vendors || 0),
      inactive_vendors: Number(vendorCounts?.inactive_vendors || 0),
      total_outstanding: this.round(
        Math.max(0, totalOutstanding),
      ),
    };
  }

  // ==========================================
  // FIND ALL VENDORS
  // ==========================================

  async findAll() {
    const vendors = await this.vendorRepository.find({
      order: { created_at: 'DESC' },
      relations: ['party'],
    });
    return vendors.map((vendor) => this.applyPartyDetails(vendor));
  }

  // ==========================================
  // FIND ONE VENDOR
  // ==========================================

  async findOne(id: string) {
    const vendor = await this.vendorRepository.findOne({
      where: { id },
      relations: ['party'],
    });

    if (!vendor) {
      throw new NotFoundException(
        `Vendor with ID ${id} not found`,
      );
    }

    return this.applyPartyDetails(vendor);
  }

  private applyPartyDetails(vendor: Vendor): Vendor {
    const party = vendor.party;
    if (!party) {
      return vendor;
    }

    vendor.name = party.business_name || party.name;
    vendor.contact_person = party.contact_person;
    vendor.mobile = party.mobile;
    vendor.email = party.email;
    vendor.gstin = party.gstin;
    vendor.address = party.address;
    vendor.city = party.city;
    vendor.state = party.state;
    vendor.state_code = party.state_code;
    vendor.pincode = party.pincode;
    return vendor;
  }

  // ==========================================
  // UPDATE VENDOR + AUDIT
  // ==========================================

  async update(
    id: string,
    updateVendorDto: UpdateVendorDto,
    userId: string,
  ) {
    const vendor = await this.findOne(id);

    const oldValues = this.createAuditSnapshot(vendor);

    const mobile = updateVendorDto.mobile?.trim();
    const gstin = updateVendorDto.gstin?.toUpperCase();

    if (gstin) {
      const validation = validateGSTINFormat(gstin);
      if (!validation.valid) {
        throw new BadRequestException(validation.error);
      }
    }

    await this.checkDuplicateMobile(mobile, id);
    await this.checkDuplicateGstin(gstin, id);

    const bankDetailsChanged =
      updateVendorDto.bank_name !== undefined ||
      updateVendorDto.bank_account_number !== undefined ||
      updateVendorDto.bank_ifsc !== undefined;

    const updatedData = {
      ...updateVendorDto,
      ...(mobile !== undefined ? { mobile } : {}),
      ...(gstin !== undefined ? { gstin } : {}),
      ...(updateVendorDto.bank_ifsc !== undefined
        ? {
            bank_ifsc: updateVendorDto.bank_ifsc
              .trim()
              .toUpperCase(),
          }
        : {}),
    };

    Object.assign(vendor, updatedData);

    if (bankDetailsChanged) {
      const hasCompleteBankDetails = Boolean(
        vendor.bank_name?.trim() &&
        vendor.bank_account_number?.trim() &&
        vendor.bank_ifsc?.trim(),
      );

      vendor.bank_verification_status = hasCompleteBankDetails
        ? 'PENDING'
        : 'NOT_SUBMITTED';

      vendor.bank_verified_by_id = null;
      vendor.bank_verified_at = null;
      vendor.bank_verification_notes = null;
    }

    const savedVendor = await this.dataSource.transaction(
      async (manager) => {
        const saved = await manager.save(vendor);
        await this.partiesService.upsertFromVendor(manager, saved);
        return saved;
      },
    );

    await this.auditService.log({
      user_id: userId,
      action: 'UPDATE_VENDOR',
      entity_type: 'VENDOR',
      entity_id: savedVendor.id,
      old_values: oldValues,
      new_values: this.createAuditSnapshot(savedVendor),
    });

    return savedVendor;
  }

  // ==========================================
  // VERIFY BANK DETAILS + AUDIT
  // ==========================================

  async verifyBankDetails(
    id: string,
    userId: string,
    approved: boolean,
    notes?: string,
  ) {
    if (typeof approved !== 'boolean') {
      throw new BadRequestException(
        'approved must be true or false',
      );
    }

    const vendor = await this.findOne(id);

    if (
      !vendor.bank_name?.trim() ||
      !vendor.bank_account_number?.trim() ||
      !vendor.bank_ifsc?.trim()
    ) {
      throw new BadRequestException(
        'Complete vendor bank details are required before verification',
      );
    }

    const oldValues = this.createAuditSnapshot(vendor);

    vendor.bank_verification_status = approved
      ? 'VERIFIED'
      : 'REJECTED';

    vendor.bank_verified_by_id = userId;
    vendor.bank_verified_at = new Date();
    vendor.bank_verification_notes = notes?.trim() || null;

    const savedVendor = await this.vendorRepository.save(vendor);

    await this.auditService.log({
      user_id: userId,
      action: 'VERIFY_VENDOR_BANK_DETAILS',
      entity_type: 'VENDOR',
      entity_id: savedVendor.id,
      old_values: oldValues,
      new_values: this.createAuditSnapshot(savedVendor),
    });

    return savedVendor;
  }

  // ==========================================
  // DELETE VENDOR + RELATED RECORDS + AUDIT
  // ==========================================

  async remove(id: string, userId: string) {
    const deletion = await this.dataSource.transaction(
      async (manager) => {
        const vendorRepo = manager.getRepository(Vendor);
        const billRepo = manager.getRepository(VendorBill);
        const billItemRepo = manager.getRepository(VendorBillItem);
        const paymentRepo = manager.getRepository(VendorPayment);
        const debitNoteRepo = manager.getRepository(VendorDebitNote);

        const allocationRepo = manager.getRepository(
          VendorPaymentAllocation,
        );

        const journalRepo = manager.getRepository(JournalEntry);

        const vendor = await vendorRepo.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!vendor) {
          throw new NotFoundException(
            `Vendor with ID ${id} not found`,
          );
        }

        const vendorSnapshot = this.createAuditSnapshot(vendor);

        const bills = await billRepo.find({
          where: { vendor_id: id },
          select: ['id', 'journal_entry_id'],
          lock: { mode: 'pessimistic_write' },
        });

        const payments = await paymentRepo.find({
          where: { vendor_id: id },
          select: ['id', 'journal_entry_id'],
          lock: { mode: 'pessimistic_write' },
        });

        const debitNotes = await debitNoteRepo.find({
          where: { vendor_id: id },
          select: ['id', 'journal_entry_id'],
          lock: { mode: 'pessimistic_write' },
        });

        const billIds = bills.map((bill) => bill.id);
        const paymentIds = payments.map((payment) => payment.id);
        const debitNoteIds = debitNotes.map((note) => note.id);

        const directJournalIds = [
          ...new Set(
            [
              ...bills.map((bill) => bill.journal_entry_id),
              ...payments.map((payment) => payment.journal_entry_id),
              ...debitNotes.map((note) => note.journal_entry_id),
            ].filter(
              (journalId): journalId is string => !!journalId,
            ),
          ),
        ];

        const journalConditions: string[] = [];
        const journalParameters: Record<string, any> = {};

        if (directJournalIds.length > 0) {
          journalConditions.push(
            'journal.id IN (:...directJournalIds)',
          );
          journalParameters.directJournalIds = directJournalIds;
        }

        if (billIds.length > 0) {
          journalConditions.push(
            `(
              journal.source_type = :billSourceType
              AND journal.source_id IN (:...billSourceIds)
            )`,
          );

          journalParameters.billSourceType =
            JournalSourceType.VENDOR_BILL;
          journalParameters.billSourceIds = billIds;
        }

        if (paymentIds.length > 0) {
          journalConditions.push(
            `(
              journal.source_type = :paymentSourceType
              AND journal.source_id IN (:...paymentSourceIds)
            )`,
          );

          journalParameters.paymentSourceType =
            JournalSourceType.VENDOR_PAYMENT;
          journalParameters.paymentSourceIds = paymentIds;
        }

        if (debitNoteIds.length > 0) {
          journalConditions.push(
            `(
              journal.source_type = :debitNoteSourceType
              AND journal.source_id IN (:...debitNoteSourceIds)
            )`,
          );

          journalParameters.debitNoteSourceType =
            JournalSourceType.VENDOR_DEBIT_NOTE;
          journalParameters.debitNoteSourceIds = debitNoteIds;
        }

        let preservedJournalCount = 0;

        if (journalConditions.length > 0) {
          const linkedJournals = await journalRepo
            .createQueryBuilder('journal')
            .select(['journal.id'])
            .where(
              journalConditions.join(' OR '),
              journalParameters,
            )
            .getMany();

          preservedJournalCount = linkedJournals.length;
        }

        let deletedPaymentAllocations = 0;

        if (paymentIds.length > 0) {
          const result = await allocationRepo.delete({
            payment_id: In(paymentIds),
          });

          deletedPaymentAllocations += result.affected ?? 0;
        }

        if (billIds.length > 0) {
          const result = await allocationRepo.delete({
            bill_id: In(billIds),
          });

          deletedPaymentAllocations += result.affected ?? 0;
        }

        let deletedBillItems = 0;

        if (billIds.length > 0) {
          const result = await billItemRepo.delete({
            bill_id: In(billIds),
          });

          deletedBillItems = result.affected ?? 0;
        }

        let deletedPayments = 0;

        if (paymentIds.length > 0) {
          const result = await paymentRepo.delete({
            id: In(paymentIds),
          });

          deletedPayments = result.affected ?? 0;
        }

        let deletedDebitNotes = 0;

        if (debitNoteIds.length > 0) {
          const result = await debitNoteRepo.delete({
            id: In(debitNoteIds),
          });

          deletedDebitNotes = result.affected ?? 0;
        }

        let deletedBills = 0;

        if (billIds.length > 0) {
          const result = await billRepo.delete({
            id: In(billIds),
          });

          deletedBills = result.affected ?? 0;
        }

        await vendorRepo.delete({ id });

        return {
          vendorSnapshot,

          response: {
            success: true,
            message:
              'Vendor and related bills/payments deleted. Accounting journal history preserved.',
            status: 'DELETED',

            deleted: {
              vendor: 1,
              bills: deletedBills,
              billItems: deletedBillItems,
              payments: deletedPayments,
              debitNotes: deletedDebitNotes,
              allocations: deletedPaymentAllocations,
            },

            preserved: {
              journalEntries: preservedJournalCount,
              journalEntryLines:
                'Preserved; not modified or deleted',
            },
          },
        };
      },
    );

    await this.auditService.log({
      user_id: userId,
      action: 'DELETE_VENDOR',
      entity_type: 'VENDOR',
      entity_id: id,
      old_values: deletion.vendorSnapshot,
      new_values: {
        status: 'DELETED',
        message: 'Vendor and related records deleted',
      },
    });

    return deletion.response;
  }

  // ==========================================
  // VENDOR LEDGER
  // ==========================================

  async getLedger(
    vendorId: string,
    startDate?: string,
    endDate?: string,
  ) {
    const vendor = await this.findOne(vendorId);

    if (startDate && endDate && startDate > endDate) {
      throw new ConflictException(
        'Start date cannot be later than end date.',
      );
    }

    const billsQuery = this.billRepository
      .createQueryBuilder('bill')
      .where('bill.vendor_id = :vendorId', { vendorId })
      .andWhere('bill.status IN (:...statuses)', {
        statuses: ['POSTED', 'PARTIALLY_PAID', 'PAID'],
      });

    const allBills = await billsQuery
      .orderBy('bill.bill_date', 'ASC')
      .getMany();

    const allPayments = await this.paymentRepository
      .createQueryBuilder('payment')
      .where('payment.vendor_id = :vendorId', { vendorId })
      .andWhere('payment.status = :status', {
        status: 'POSTED',
      })
      .orderBy('payment.payment_date', 'ASC')
      .getMany();

    const allDebitNotes = await this.debitNoteRepository
      .createQueryBuilder('note')
      .where('note.vendor_id = :vendorId', { vendorId })
      .andWhere('note.status = :status', {
        status: 'POSTED',
      })
      .orderBy('note.note_date', 'ASC')
      .getMany();

    const allEntries: Array<Omit<LedgerEntry, 'balance'>> = [];

    for (const bill of allBills) {
      allEntries.push({
        id: bill.id,
        date: this.normalizeDate(bill.bill_date),
        type: 'BILL',
        reference: bill.bill_number,
        description:
          bill.notes || `Vendor Bill #${bill.bill_number}`,
        debit: 0,
        credit: Number(bill.total_amount || 0),
      });
    }

    for (const payment of allPayments) {
      allEntries.push({
        id: payment.id,
        date: this.normalizeDate(payment.payment_date),
        type: 'PAYMENT',
        reference: payment.payment_number,
        description:
          payment.remarks || `Payment #${payment.payment_number}`,
        debit: Number(payment.amount || 0),
        credit: 0,
      });
    }

    for (const note of allDebitNotes) {
      allEntries.push({
        id: note.id,
        date: this.normalizeDate(note.note_date),
        type: 'DEBIT_NOTE',
        reference: note.note_number,
        description:
          note.reason || `Debit Note #${note.note_number}`,
        debit: Number(note.total_amount || 0),
        credit: 0,
      });
    }

    allEntries.sort((a, b) => {
      const dateDifference = a.date.localeCompare(b.date);

      if (dateDifference !== 0) {
        return dateDifference;
      }

      return a.type.localeCompare(b.type);
    });

    let runningBalance = Number(vendor.opening_balance || 0);
    let totalBilled = 0;
    let totalPaid = 0;
    let totalDebitNotes = 0;

    const visibleEntries: Array<Omit<LedgerEntry, 'balance'>> = [];

    for (const item of allEntries) {
      const beforeStartDate =
        startDate && item.date < startDate;

      const afterEndDate =
        endDate && item.date > endDate;

      if (beforeStartDate) {
        runningBalance += item.credit - item.debit;
        continue;
      }

      if (afterEndDate) {
        continue;
      }

      visibleEntries.push(item);

      totalBilled += item.credit;

      if (item.type === 'PAYMENT') {
        totalPaid += item.debit;
      }

      if (item.type === 'DEBIT_NOTE') {
        totalDebitNotes += item.debit;
      }
    }

    const entries: LedgerEntry[] = visibleEntries.map((item) => {
      runningBalance += item.credit - item.debit;

      return {
        ...item,
        balance: this.round(runningBalance),
      };
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const ageing = {
      current: 0,
      days_1_30: 0,
      days_31_60: 0,
      days_61_90: 0,
      above_90: 0,
    };

    const openBills = allBills.filter(
      (bill) =>
        bill.status === 'POSTED' ||
        bill.status === 'PARTIALLY_PAID',
    );

    for (const bill of openBills) {
      const billDate = this.normalizeDate(bill.bill_date);

      if (startDate && billDate < startDate) {
        continue;
      }

      if (endDate && billDate > endDate) {
        continue;
      }

      const outstanding =
        bill.balance_due !== null &&
        bill.balance_due !== undefined
          ? Number(bill.balance_due)
          : Number(bill.total_amount || 0) -
            Number(bill.amount_paid || 0);

      if (outstanding <= 0) continue;

      const dueDate = this.normalizeDate(bill.due_date);
      const due = new Date(`${dueDate}T00:00:00`);

      const diffDays = Math.floor(
        (today.getTime() - due.getTime()) /
          (1000 * 60 * 60 * 24),
      );

      if (diffDays <= 0) {
        ageing.current += outstanding;
      } else if (diffDays <= 30) {
        ageing.days_1_30 += outstanding;
      } else if (diffDays <= 60) {
        ageing.days_31_60 += outstanding;
      } else if (diffDays <= 90) {
        ageing.days_61_90 += outstanding;
      } else {
        ageing.above_90 += outstanding;
      }
    }

    return {
      vendor: {
        id: vendor.id,
        name: vendor.name,
        vendor_code: vendor.vendor_code,
        mobile: vendor.mobile,
        email: vendor.email,
        gstin: vendor.gstin,
      },

      summary: {
        total_billed: this.round(totalBilled),
        total_paid: this.round(totalPaid),
        total_debit_notes: this.round(totalDebitNotes),
        outstanding_balance: this.round(runningBalance),
      },

      ageing: {
        current: this.round(ageing.current),
        days_1_30: this.round(ageing.days_1_30),
        days_31_60: this.round(ageing.days_31_60),
        days_61_90: this.round(ageing.days_61_90),
        above_90: this.round(ageing.above_90),
      },

      entries,
    };
  }
}
