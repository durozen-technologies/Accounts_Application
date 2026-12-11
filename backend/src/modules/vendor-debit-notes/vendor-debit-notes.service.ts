
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { VendorDebitNote } from './entities/vendor-debit-note.entity';
import { CreateVendorDebitNoteDto } from './dto/create-vendor-debit-note.dto';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { AccountingService } from '../accounting/accounting.service';
import { AuditService } from '../audit/audit.service';
import type { AuditActorContext } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { VendorDebitNotesQueryDto } from './dto/vendor-debit-notes-query.dto';

@Injectable()
export class VendorDebitNotesService {
  constructor(
    @InjectRepository(VendorDebitNote)
    private readonly debitNoteRepository: Repository<VendorDebitNote>,

    @InjectRepository(VendorBill)
    private readonly vendorBillRepository: Repository<VendorBill>,

    private readonly dataSource: DataSource,
    private readonly accountingService: AccountingService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async create(
    dto: CreateVendorDebitNoteDto,
    userId: string,
    actor: AuditActorContext,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const financialYear = await manager.findOne(FinancialYear, {
        where: { status: FinancialYearStatus.ACTIVE },
        lock: { mode: 'pessimistic_write' },
      });

      if (!financialYear) {
        throw new BadRequestException('No active financial year found');
      }

      const noteDate = new Date(dto.note_date);

      if (Number.isNaN(noteDate.getTime())) {
        throw new BadRequestException('Invalid debit note date');
      }

      const dateOnly = (value: Date | string) =>
        value instanceof Date
          ? value.toISOString().slice(0, 10)
          : String(value).slice(0, 10);

      const noteDateValue = dateOnly(noteDate);
      const fyStart = dateOnly(financialYear.start_date);
      const fyEnd = dateOnly(financialYear.end_date);

      if (noteDateValue < fyStart || noteDateValue > fyEnd) {
        throw new BadRequestException(
          `Debit note date must be within active financial year ${financialYear.name} (${fyStart} to ${fyEnd})`,
        );
      }

      const bill = await manager.findOne(VendorBill, {
        where: { id: dto.bill_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!bill) {
        throw new NotFoundException('Vendor bill not found');
      }

      if (!['POSTED', 'PARTIALLY_PAID'].includes(String(bill.status))) {
        throw new BadRequestException(
          'Debit note can only be created for a posted vendor bill',
        );
      }

      const amount = Number(dto.amount);
      const balanceDue = Number(bill.balance_due);

      if (!Number.isFinite(amount) || amount <= 0) {
        throw new BadRequestException('Invalid debit note amount');
      }

      if (amount > balanceDue) {
        throw new BadRequestException(
          'Debit note amount cannot exceed the outstanding bill balance',
        );
      }

      const billTotal = Number(bill.total_amount);

      if (billTotal <= 0) {
        throw new BadRequestException('Invalid vendor bill total');
      }

      const ratio = amount / billTotal;

      const taxableAmount = Number(
        (Number(bill.taxable_amount) * ratio).toFixed(2),
      );

      const cgstAmount = Number(
        (Number(bill.cgst_amount) * ratio).toFixed(2),
      );

      const sgstAmount = Number(
        (Number(bill.sgst_amount) * ratio).toFixed(2),
      );

      const igstAmount = Number(
        (Number(bill.igst_amount) * ratio).toFixed(2),
      );

      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`accounts_software_vendor_debit_note_sequence:${financialYear.id}`],
      );

      const sequenceResult = await manager
        .getRepository(VendorDebitNote)
        .createQueryBuilder('note')
        .select(
          `COALESCE(MAX(CAST(SUBSTRING(note.note_number FROM '[0-9]+$') AS INTEGER)), 0)`,
          'sequence',
        )
        .where('note.financial_year_id = :fyId', {
          fyId: financialYear.id,
        })
        .andWhere(`note.note_number ~ '[0-9]+$'`)
        .getRawOne();

      const sequence = Number(sequenceResult?.sequence || 0) + 1;

      const noteNumber = `VDN/${financialYear.name}/${String(sequence).padStart(5, '0')}`;

      const note = manager.create(VendorDebitNote, {
        note_number: noteNumber,
        vendor_id: bill.vendor_id,
        bill_id: bill.id,
        note_date: noteDate,
        reason: dto.reason,
        taxable_amount: taxableAmount,
        cgst_amount: cgstAmount,
        sgst_amount: sgstAmount,
        igst_amount: igstAmount,
        total_amount: amount,
        status: 'DRAFT',
        journal_entry_id: null,
        financial_year_id: financialYear.id,
        created_by_id: userId,
      });

      const savedNote = await manager.save(VendorDebitNote, note);
      const vendor = await manager.findOne(Vendor, {
        where: { id: savedNote.vendor_id },
      });

      if (!vendor) {
        throw new NotFoundException('Vendor not found');
      }

      await this.auditService.log(
        {
          user_id: userId,
          action: 'CREATE_VENDOR_DEBIT_NOTE',
          entity_type: 'VENDOR_DEBIT_NOTE',
          entity_id: savedNote.id,
          new_values: {
            id: savedNote.id,
            note_number: savedNote.note_number,
            vendor_id: savedNote.vendor_id,
            vendor_name: vendor.name,
            bill_id: savedNote.bill_id,
            note_date: savedNote.note_date,
            status: savedNote.status,
            user_name: actor.name ?? null,
            user_role: actor.role ?? null,
          },
        },
        manager,
      );

      return savedNote;
    });
  }

  async findAll(query: VendorDebitNotesQueryDto = {}) {
    const page = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 10);

    if (!Number.isInteger(page) || page < 1) {
      throw new BadRequestException('Page must be a positive integer');
    }

    if (![10, 20, 30].includes(limit)) {
      throw new BadRequestException(
        'Limit must be 10, 20, or 30',
      );
    }

    const requestedStatus = query.status?.trim().toUpperCase();
    const status = requestedStatus === 'ALL' ? undefined : requestedStatus;
    if (status && !['DRAFT', 'POSTED', 'REVERSED'].includes(status)) {
      throw new BadRequestException('Invalid vendor debit note status');
    }

    const qb = this.debitNoteRepository
      .createQueryBuilder('note')
      .leftJoinAndSelect('note.vendor', 'vendor')
      .leftJoinAndSelect('note.bill', 'bill')
      .leftJoinAndSelect('note.journal_entry', 'journal_entry')
      .orderBy('note.created_at', 'DESC')
      .addOrderBy('note.id', 'DESC');

    if (query.vendor_id) {
      qb.andWhere('note.vendor_id = :vendorId', {
        vendorId: query.vendor_id,
      });
    }

    if (query.bill_id) {
      qb.andWhere('note.bill_id = :billId', {
        billId: query.bill_id,
      });
    }

    if (status === 'DRAFT') {
      qb.andWhere('note.status = :status', {
        status: 'DRAFT',
      });
    } else if (status === 'POSTED') {
      qb.andWhere('note.status = :status', {
        status: 'POSTED',
      }).andWhere(
        '(journal_entry.id IS NULL OR journal_entry.status <> :reversedStatus)',
        { reversedStatus: JournalStatus.REVERSED },
      );
    } else if (status === 'REVERSED') {
      qb.andWhere(
        '(note.status = :status OR journal_entry.status = :reversedStatus)',
        {
          status: 'REVERSED',
          reversedStatus: JournalStatus.REVERSED,
        },
      );
    }

    const search = query.search?.trim();
    if (search) {
      qb.andWhere(
        `(
          note.note_number ILIKE :search
          OR vendor.name ILIKE :search
          OR bill.bill_number ILIKE :search
          OR bill.vendor_bill_number ILIKE :search
          OR note.reason ILIKE :search
          OR CASE
            WHEN journal_entry.status = :reversedStatus THEN :reversedLabel
            ELSE note.status
          END ILIKE :search
          OR journal_entry.status::text ILIKE :search
        )`,
        {
          search: `%${search}%`,
          reversedStatus: JournalStatus.REVERSED,
          reversedLabel: 'REVERSED',
        },
      );
    }

    const totalRecords = await qb.getCount();
    const totalPages = Math.ceil(totalRecords / limit);
    const currentPage = Math.min(page, Math.max(totalPages, 1));
    const records = await qb
      .skip((currentPage - 1) * limit)
      .take(limit)
      .getMany();

    return {
      records,
      currentPage,
      limit,
      rowsPerPage: limit,
      totalRecords,
      totalPages,
    };
  }

  async findOne(id: string) {
    const note = await this.debitNoteRepository.findOne({
      where: { id },
      relations: ['vendor', 'bill', 'journal_entry'],
    });

    if (!note) {
      throw new NotFoundException('Vendor debit note not found');
    }

    return note;
  }

  async post(id: string, userId: string, actor: AuditActorContext) {
    const result = await this.dataSource.transaction(async (manager) => {
      const note = await manager.findOne(VendorDebitNote, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!note) {
        throw new NotFoundException('Vendor debit note not found');
      }

      if (note.status !== 'DRAFT') {
        throw new BadRequestException(
          'Only draft debit notes can be posted',
        );
      }

      const previousStatus = note.status;

      // Lock only the vendor bill row.
      const bill = await manager
        .createQueryBuilder(VendorBill, 'bill')
        .leftJoinAndSelect('bill.items', 'item')
        .where('bill.id = :billId', { billId: note.bill_id })
        .setLock('pessimistic_write', undefined, ['bill'])
        .getOne();

      if (!bill) {
        throw new NotFoundException('Vendor bill not found');
      }

      if (!['POSTED', 'PARTIALLY_PAID'].includes(String(bill.status))) {
        throw new BadRequestException('Vendor bill is not available');
      }

      if (Number(note.total_amount) > Number(bill.balance_due)) {
        throw new BadRequestException(
          'Debit note amount exceeds the current outstanding balance',
        );
      }

      const lines: {
        account_id: string;
        debit: number;
        credit: number;
        description: string;
      }[] = [];

      const taxableRatio =
        Number(bill.taxable_amount) > 0
          ? Number(note.taxable_amount) / Number(bill.taxable_amount)
          : 0;

      let totalPurchaseCredit = 0;
      const items = bill.items || [];

      for (let index = 0; index < items.length; index++) {
        const item = items[index];

        let credit = Number(
          (Number(item.taxable_value) * taxableRatio).toFixed(2),
        );

        // Adjust the last item for rounding differences.
        if (index === items.length - 1) {
          credit = Number(
            (Number(note.taxable_amount) - totalPurchaseCredit).toFixed(2),
          );
        }

        if (credit > 0) {
          lines.push({
            account_id: item.account_id,
            debit: 0,
            credit,
            description: `Purchase return - ${note.note_number}`,
          });

          totalPurchaseCredit = Number(
            (totalPurchaseCredit + credit).toFixed(2),
          );
        }
      }

      const gstAccounts = [
        {
          code: '1200',
          amount: Number(note.cgst_amount),
          label: 'Input CGST',
        },
        {
          code: '1201',
          amount: Number(note.sgst_amount),
          label: 'Input SGST',
        },
        {
          code: '1202',
          amount: Number(note.igst_amount),
          label: 'Input IGST',
        },
      ];

      for (const gst of gstAccounts) {
        if (gst.amount <= 0) continue;

        const account = await this.accountingService.getAccountByCode(
          gst.code,
        );

        if (!account) {
          throw new BadRequestException(
            `Account ${gst.code} (${gst.label}) not found`,
          );
        }

        lines.push({
          account_id: account.id,
          debit: 0,
          credit: gst.amount,
          description: `${gst.label} reversal - ${note.note_number}`,
        });
      }

      const payableAccount =
        await this.accountingService.getAccountByCode('2000');

      if (!payableAccount) {
        throw new BadRequestException('Accounts Payable account not found');
      }

      lines.push({
        account_id: payableAccount.id,
        debit: Number(note.total_amount),
        credit: 0,
        description: `Vendor debit note - ${note.note_number}`,
      });

      const totalDebits = Number(
        lines.reduce((sum, line) => sum + line.debit, 0).toFixed(2),
      );

      const totalCredits = Number(
        lines.reduce((sum, line) => sum + line.credit, 0).toFixed(2),
      );

      if (totalDebits !== totalCredits) {
        throw new BadRequestException(
          `Debit note journal is not balanced. Debit: ${totalDebits}, Credit: ${totalCredits}`,
        );
      }

      const journal = await this.accountingService.postJournalEntry(
        {
          narration: `Vendor Debit Note ${note.note_number}`,
          posting_date: new Date(note.note_date),
          source_type: JournalSourceType.VENDOR_DEBIT_NOTE,
          source_id: note.id,
          financial_year_id: note.financial_year_id,
          created_by_id: userId,
          idempotency_key: `vendor-debit-note:${note.id}`,
          lines,
        },
        manager,
      );

      const remainingBalance = Number(
        (Number(bill.balance_due) - Number(note.total_amount)).toFixed(2),
      );

      // Keep the bill status consistent with its outstanding balance.
      if (remainingBalance <= 0.005) {
        bill.balance_due = 0;
        bill.status = BillStatus.PAID;
      } else {
        bill.balance_due = remainingBalance;
        bill.status =
          Number(bill.amount_paid || 0) > 0
            ? BillStatus.PARTIALLY_PAID
            : BillStatus.POSTED;
      }

      await manager.save(VendorBill, bill);

      note.status = 'POSTED';
      note.journal_entry_id = journal.id;

      const postedNote = await manager.save(VendorDebitNote, note);
      const vendor = await manager.findOne(Vendor, {
        where: { id: postedNote.vendor_id },
      });

      if (!vendor) {
        throw new NotFoundException('Vendor not found');
      }

      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: 'POST_VENDOR_DEBIT_NOTE',
          entity_type: 'VENDOR_DEBIT_NOTE',
          entity_id: postedNote.id,
          old_values: { status: previousStatus },
          new_values: {
            id: postedNote.id,
            note_number: postedNote.note_number,
            vendor_id: postedNote.vendor_id,
            vendor_name: vendor.name,
            bill_id: postedNote.bill_id,
            total_amount: Number(postedNote.total_amount),
            journal_entry_id: postedNote.journal_entry_id,
            previous_status: previousStatus,
            status: postedNote.status,
            user_name: actor.name ?? null,
            user_role: actor.role ?? null,
          },
        },
        manager,
      );

      return { postedNote, auditLog };
    });
    const { postedNote, auditLog } = result;

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Vendor Debit Note Posted',
      message: `Debit note ${postedNote.note_number} has been posted successfully.`,
      type: 'DEBIT_NOTE_POSTED',
      module: 'vendor-debit-notes',
      related_record_id: postedNote.id,
      event_key: `audit:${auditLog.id}:notification`,
    });

    return postedNote;
  }
}
