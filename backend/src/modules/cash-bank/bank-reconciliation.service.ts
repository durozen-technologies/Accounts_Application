import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { CashBankAccount } from './entities/cash-bank-account.entity';
import { BankStatement, BankStatementStatus } from './entities/bank-statement.entity';
import { BankStatementLine, BankStatementLineStatus } from './entities/bank-statement-line.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { AccountingService } from '../accounting/accounting.service';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { AccountType } from '../../shared/enums/account-type.enum';
import { BankStatementCsvMapping, CsvColumnSelector } from './dto/bank-statement-import.dto';

type ParsedRow = { date: Date; description: string; reference: string | null; debit: number; credit: number; balance: number | null };
type ParsedCsv = { headers: string[]; suggestedMapping: BankStatementCsvMapping; mapping: BankStatementCsvMapping; rows: ParsedRow[] };

function dateOnly(value: Date | string): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

@Injectable()
export class BankReconciliationService {
  constructor(
    @InjectRepository(CashBankAccount) private readonly accounts: Repository<CashBankAccount>,
    @InjectRepository(BankStatement) private readonly statements: Repository<BankStatement>,
    @InjectRepository(BankStatementLine) private readonly lines: Repository<BankStatementLine>,
    private readonly dataSource: DataSource,
    private readonly accountingService: AccountingService,
  ) {}

  private normalizeHeader(value: string): string {
    return value.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  private parseCsvCells(csv: string): { headers: string[]; rows: string[][] } {
    if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > 5 * 1024 * 1024) {
      throw new BadRequestException('CSV file is required and must not exceed 5 MB');
    }
    const rows = csv.split(/\r?\n/).filter((row) => row.trim());
    if (rows.length < 2) throw new BadRequestException('CSV must contain a header and at least one row');
    const parse = (row: string) => {
      const result: string[] = []; let value = ''; let quoted = false;
      for (let i = 0; i < row.length; i += 1) {
        const ch = row[i];
        if (ch === '"' && row[i + 1] === '"') { value += '"'; i += 1; }
        else if (ch === '"') quoted = !quoted;
        else if (ch === ',' && !quoted) { result.push(value.trim()); value = ''; }
        else value += ch;
      }
      result.push(value.trim()); return result;
    };
    return { headers: parse(rows[0]), rows: rows.slice(1).map(parse) };
  }

  private findSuggestedIndex(headers: string[], ...names: string[]): number | undefined {
    const index = headers.map((header) => this.normalizeHeader(header)).findIndex((header) => names.includes(header));
    return index >= 0 ? index : undefined;
  }

  private detectMapping(headers: string[]): BankStatementCsvMapping {
    const debit = this.findSuggestedIndex(headers, 'debit', 'withdrawal', 'debitamount');
    const credit = this.findSuggestedIndex(headers, 'credit', 'deposit', 'creditamount');
    return {
      date: this.findSuggestedIndex(headers, 'date', 'transactiondate') ?? -1,
      description: this.findSuggestedIndex(headers, 'description', 'narration', 'particulars') ?? -1,
      debit: debit ?? null,
      credit: credit ?? null,
      amount: this.findSuggestedIndex(headers, 'amount', 'transactionamount', 'amt') ?? null,
      direction: this.findSuggestedIndex(headers, 'direction', 'debitcredit', 'drcr', 'transactiontype') ?? null,
      balance: this.findSuggestedIndex(headers, 'balance', 'closingbalance') ?? null,
      reference: this.findSuggestedIndex(headers, 'reference', 'referencenumber', 'refno', 'chequeno') ?? null,
    };
  }

  private resolveColumn(headers: string[], selector: CsvColumnSelector, field: string): number {
    if (typeof selector === 'number') {
      if (!Number.isInteger(selector) || selector < 0 || selector >= headers.length) throw new BadRequestException(`Mapping column for ${field} is out of range`);
      return selector;
    }
    const normalized = this.normalizeHeader(selector);
    const matches = headers.map((header, index) => ({ header: this.normalizeHeader(header), index })).filter((item) => item.header === normalized);
    if (matches.length === 0) throw new BadRequestException(`Mapping column for ${field} was not found`);
    if (matches.length > 1) throw new BadRequestException(`Mapping column for ${field} is ambiguous`);
    return matches[0].index;
  }

  private validateMapping(headers: string[], supplied?: BankStatementCsvMapping): BankStatementCsvMapping {
    const source = supplied || this.detectMapping(headers);
    const fields = ['date', 'description', 'debit', 'credit', 'amount', 'direction', 'balance', 'reference'] as const;
    const resolved: Record<string, number | null> = {};
    const used = new Map<number, string>();
    for (const field of fields) {
      const selector = source[field];
      if (selector === undefined || selector === null) { resolved[field] = null; continue; }
      const index = this.resolveColumn(headers, selector, field);
      if (used.has(index)) throw new BadRequestException(`Mapping columns for ${used.get(index)} and ${field} must be different`);
      used.set(index, field);
      resolved[field] = index;
    }
    if (resolved.date === null || resolved.description === null) throw new BadRequestException('Mapping must include date and description columns');
    const hasDebitCredit = resolved.debit !== null || resolved.credit !== null;
    const hasAmountDirection = resolved.amount !== null || resolved.direction !== null;
    if (hasDebitCredit && hasAmountDirection) throw new BadRequestException('Mapping must use either debit/credit or amount/direction columns, not both');
    if (hasDebitCredit && (resolved.debit === null || resolved.credit === null)) throw new BadRequestException('Mapping must include both debit and credit columns');
    if (hasAmountDirection && (resolved.amount === null || resolved.direction === null)) throw new BadRequestException('Mapping must include both amount and direction columns');
    if (!hasDebitCredit && !hasAmountDirection) throw new BadRequestException('Mapping must include debit and credit or amount and direction columns');
    return resolved as unknown as BankStatementCsvMapping;
  }

  private parseMappedMoney(value: string | undefined, rowNumber: number, field: string, required: boolean): number {
    if (value === undefined) throw new BadRequestException(`Invalid bank statement row ${rowNumber}: missing ${field}`);
    const cleaned = value.replace(/[₹â‚¹,\s]/g, '');
    if (!cleaned && !required) return 0;
    const number = Number(cleaned);
    if (!Number.isFinite(number)) throw new BadRequestException(`Invalid bank statement row ${rowNumber}: invalid ${field}`);
    return number;
  }

  private parseDirection(value: string | undefined, rowNumber: number): 'DEBIT' | 'CREDIT' {
    const normalized = value?.trim().toLowerCase().replace(/[\s_-]/g, '');
    if (['debit', 'dr', 'withdrawal', 'out'].includes(normalized || '')) return 'DEBIT';
    if (['credit', 'cr', 'deposit', 'in'].includes(normalized || '')) return 'CREDIT';
    throw new BadRequestException(`Invalid bank statement row ${rowNumber}: direction must be Debit, Credit, Dr, or Cr`);
  }

  private parseCsvDocument(csv: string, suppliedMapping?: BankStatementCsvMapping): ParsedCsv {
    const cells = this.parseCsvCells(csv);
    const suggestedMapping = this.detectMapping(cells.headers);
    const mapping = this.validateMapping(cells.headers, suppliedMapping);
    const rows = cells.rows.map((row, offset) => {
      const rowNumber = offset + 2;
      const cell = (field: keyof BankStatementCsvMapping) => {
        const index = mapping[field] as number | null | undefined;
        return index === null || index === undefined ? undefined : row[index];
      };
      const date = new Date(cell('date') || '');
      const description = cell('description')?.trim();
      let debit = 0;
      let credit = 0;
      if (mapping.amount !== null && mapping.direction !== null) {
        const amount = this.parseMappedMoney(cell('amount'), rowNumber, 'amount', true);
        if (amount <= 0) throw new BadRequestException(`Invalid bank statement row ${rowNumber}: amount must be greater than zero`);
        if (this.parseDirection(cell('direction'), rowNumber) === 'DEBIT') debit = amount;
        else credit = amount;
      } else {
        debit = this.parseMappedMoney(cell('debit'), rowNumber, 'debit', false);
        credit = this.parseMappedMoney(cell('credit'), rowNumber, 'credit', false);
      }
      const balanceValue = cell('balance');
      const balance = balanceValue === undefined || !balanceValue.trim() ? null : this.parseMappedMoney(balanceValue, rowNumber, 'balance', true);
      const reference = cell('reference')?.trim() || null;
      if (!description || Number.isNaN(date.getTime()) || debit < 0 || credit < 0 || (debit > 0 && credit > 0) || (debit === 0 && credit === 0)) throw new BadRequestException(`Invalid bank statement row ${rowNumber}`);
      return { date, description, reference, debit, credit, balance };
    });
    return { headers: cells.headers, suggestedMapping, mapping, rows };
  }

  private parseCsv(csv: string): ParsedRow[] {
    if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > 5 * 1024 * 1024) {
      throw new BadRequestException('CSV file is required and must not exceed 5 MB');
    }
    const rows = csv.split(/\r?\n/).filter((row) => row.trim());
    if (rows.length < 2) throw new BadRequestException('CSV must contain a header and at least one row');
    const parse = (row: string) => {
      const result: string[] = []; let value = ''; let quoted = false;
      for (let i = 0; i < row.length; i += 1) {
        const ch = row[i];
        if (ch === '"' && row[i + 1] === '"') { value += '"'; i += 1; }
        else if (ch === '"') quoted = !quoted;
        else if (ch === ',' && !quoted) { result.push(value.trim()); value = ''; }
        else value += ch;
      }
      result.push(value.trim()); return result;
    };
    const headers = parse(rows[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const index = (...names: string[]) => names.map((n) => headers.indexOf(n)).find((i) => i >= 0) ?? -1;
    const dateIndex = index('date', 'transactiondate');
    const descriptionIndex = index('description', 'narration', 'particulars');
    const debitIndex = index('debit', 'withdrawal', 'debitamount');
    const creditIndex = index('credit', 'deposit', 'creditamount');
    const balanceIndex = index('balance', 'closingbalance');
    const referenceIndex = index('reference', 'referencenumber', 'refno', 'chequeno');
    if (dateIndex < 0 || descriptionIndex < 0 || debitIndex < 0 || creditIndex < 0) {
      throw new BadRequestException('CSV must include date, description, debit and credit columns');
    }
    const moneyValue = (value: string) => value ? Number(value.replace(/[₹,\s]/g, '')) : 0;
    return rows.slice(1).map((row, offset) => {
      const cells = parse(row); const date = new Date(cells[dateIndex]);
      const debit = moneyValue(cells[debitIndex]); const credit = moneyValue(cells[creditIndex]);
      const description = cells[descriptionIndex]?.trim();
      const balance = balanceIndex >= 0 && cells[balanceIndex] ? moneyValue(cells[balanceIndex]) : null;
      if (!description || Number.isNaN(date.getTime()) || !Number.isFinite(debit) || !Number.isFinite(credit) || (balance !== null && !Number.isFinite(balance)) || debit < 0 || credit < 0 || (debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
        throw new BadRequestException(`Invalid bank statement row ${offset + 2}`);
      }
      return { date, description, reference: referenceIndex >= 0 ? cells[referenceIndex]?.trim() || null : null, debit, credit, balance };
    });
  }

  async previewCsv(csv: string, mapping?: BankStatementCsvMapping) {
    const document = this.parseCsvDocument(csv, mapping);
    return {
      headers: document.headers,
      suggested_mapping: document.suggestedMapping,
      mapping: document.mapping,
      rows: document.rows.map((row) => ({
        date: row.date.toISOString().slice(0, 10),
        description: row.description,
        reference: row.reference,
        debit: row.debit,
        credit: row.credit,
        balance: row.balance,
      })),
    };
  }

  async importCsv(bankAccountId: string, csv: string, userId: string, openingBalance: number, closingBalance: number, mapping?: BankStatementCsvMapping) {
    const account = await this.accounts.findOne({ where: { id: bankAccountId, is_active: true } });
    if (!account) throw new NotFoundException('Active bank account not found');
    if (account.account_type === CashBankAccountType.CASH || account.account_type === CashBankAccountType.PETTY_CASH) throw new BadRequestException('Bank statements can only be imported for bank accounts');
    if (!Number.isFinite(openingBalance) || !Number.isFinite(closingBalance)) throw new BadRequestException('Statement balances are required');
    const parsed = this.parseCsvDocument(csv, mapping).rows;
    const expectedClosing = Number((openingBalance + parsed.reduce((sum, row) => sum + row.credit - row.debit, 0)).toFixed(2));
    if (expectedClosing !== Number(closingBalance.toFixed(2))) {
      throw new BadRequestException(`Statement balance does not reconcile; expected closing balance is ${expectedClosing.toFixed(2)}`);
    }
    return this.dataSource.transaction(async (manager) => {
      const statement = manager.create(BankStatement, { bank_account_id: bankAccountId, period_start: parsed[0].date, period_end: parsed[parsed.length - 1].date, opening_balance: openingBalance, closing_balance: closingBalance, imported_by_id: userId, status: BankStatementStatus.IMPORTED });
      await manager.save(statement);
      const entities = parsed.map((row) => manager.create(BankStatementLine, { statement_id: statement.id, transaction_date: row.date, description: row.description, reference_number: row.reference, debit: row.debit, credit: row.credit, balance: row.balance, source_hash: createHash('sha256').update([bankAccountId, row.date.toISOString().slice(0, 10), row.description, row.reference ?? '', row.debit, row.credit, row.balance ?? ''].join('|')).digest('hex'), status: BankStatementLineStatus.UNMATCHED }));
      try {
        await manager.save(entities);
      } catch (error) {
        if (error instanceof QueryFailedError && (error as any).driverError?.code === '23505') {
          throw new ConflictException('A statement line from this import already exists');
        }
        throw error;
      }
      return this.getStatement(statement.id, manager);
    });
  }

  async getStatement(id: string, manager = this.dataSource.manager) {
    const statement = await manager.getRepository(BankStatement).findOne({ where: { id }, relations: ['bank_account', 'lines', 'lines.matched_journal_line', 'lines.matched_journal_line.journal_entry'] });
    if (!statement) throw new NotFoundException('Bank statement not found');
    return statement;
  }

  async listStatements(bankAccountId: string) { return this.statements.find({ where: { bank_account_id: bankAccountId }, relations: ['lines'], order: { period_end: 'DESC' } }); }

  async match(lineId: string, journalLineId: string) {
    return this.dataSource.transaction(async (manager) => {
      const lineRepo = manager.getRepository(BankStatementLine);
      const line = await lineRepo.createQueryBuilder('line').setLock('pessimistic_write').where('line.id = :id', { id: lineId }).getOne();
      if (!line) throw new NotFoundException('Statement line not found');
      if (line.status === BankStatementLineStatus.MATCHED) throw new ConflictException('Statement line is already matched');
      const journalLine = await manager.getRepository(JournalEntryLine)
        .createQueryBuilder('line')
        .innerJoinAndSelect('line.journal_entry', 'entry')
        .where('line.id = :id', { id: journalLineId })
        .getOne();
      if (!journalLine || journalLine.journal_entry?.status !== JournalStatus.POSTED) throw new BadRequestException('Only a posted journal line can be matched');
      const statement = await manager.getRepository(BankStatement)
        .createQueryBuilder('statement')
        .setLock('pessimistic_write')
        .where('statement.id = :id', { id: line.statement_id })
        .innerJoinAndSelect('statement.bank_account', 'bank_account')
        .getOne();
      if (!statement) throw new NotFoundException('Bank statement not found');
      if (statement.status === BankStatementStatus.RECONCILED) throw new ConflictException('Reconciled bank statements cannot be modified');
      if (journalLine.account_id !== statement.bank_account.ledger_account_id) throw new BadRequestException('Journal line does not belong to this bank account');
      const sameDirectionAmount = line.debit > 0 ? Number(journalLine.credit) : Number(journalLine.debit);
      const statementAmount = line.debit > 0 ? Number(line.debit) : Number(line.credit);
      if (dateOnly(line.transaction_date) !== dateOnly(journalLine.journal_entry!.posting_date) || sameDirectionAmount !== statementAmount) throw new BadRequestException('Date, amount, or direction does not match');
      const duplicate = await lineRepo.findOne({ where: { matched_journal_line_id: journalLineId } });
      if (duplicate) throw new ConflictException('Journal line is already matched to another statement line');
      line.status = BankStatementLineStatus.MATCHED; line.matched_journal_line_id = journalLineId; line.matched_at = new Date();
      try {
        await lineRepo.save(line);
      } catch (error) {
        if (error instanceof QueryFailedError && (error as any).driverError?.code === '23505') {
          throw new ConflictException('Journal line is already matched to another statement line');
        }
        throw error;
      }
      return this.getStatement(statement.id, manager);
    });
  }

  async candidates(lineId: string) {
    const line = await this.lines.findOne({ where: { id: lineId }, relations: ['statement', 'statement.bank_account'] });
    if (!line) throw new NotFoundException('Statement line not found');
    if (line.status === BankStatementLineStatus.MATCHED) return [];
    const amount = line.debit > 0 ? Number(line.debit) : Number(line.credit);
    const qb = this.dataSource.getRepository(JournalEntryLine).createQueryBuilder('line')
      .leftJoinAndSelect('line.journal_entry', 'entry')
      .innerJoin(BankStatementLine, 'statement_line', 'statement_line.id = :statementLineId', { statementLineId: lineId })
      .innerJoin(BankStatement, 'statement', 'statement.id = statement_line.statement_id')
      .innerJoin(CashBankAccount, 'bank_account', 'bank_account.id = statement.bank_account_id')
      .where('line.account_id = bank_account.ledger_account_id')
      .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
      .andWhere('entry.posting_date = statement_line.transaction_date')
      .andWhere(line.debit > 0 ? 'line.credit = :amount' : 'line.debit = :amount', { amount })
      .andWhere('NOT EXISTS (SELECT 1 FROM bank_statement_lines used WHERE used.matched_journal_line_id = line.id)')
      .orderBy('entry.entry_number', 'ASC');
    return qb.getMany();
  }

  async unmatch(lineId: string) {
    return this.dataSource.transaction(async (manager) => {
      const line = await manager.getRepository(BankStatementLine)
        .createQueryBuilder('line')
        .setLock('pessimistic_write')
        .where('line.id = :id', { id: lineId })
        .getOne();
      if (!line) throw new NotFoundException('Statement line not found');
      const statement = await manager.getRepository(BankStatement)
        .createQueryBuilder('statement')
        .setLock('pessimistic_write')
        .where('statement.id = :id', { id: line.statement_id })
        .getOne();
      if (!statement) throw new NotFoundException('Bank statement not found');
      if (statement.status === BankStatementStatus.RECONCILED) throw new ConflictException('Reconciled bank statements cannot be modified');
      if (line.status !== BankStatementLineStatus.MATCHED) return line;
      line.status = BankStatementLineStatus.UNMATCHED;
      line.matched_journal_line_id = null;
      line.matched_at = null;
      return manager.getRepository(BankStatementLine).save(line);
    });
  }

  async reconcile(statementId: string) {
    return this.dataSource.transaction(async (manager) => {
      const statement = await manager.getRepository(BankStatement)
        .createQueryBuilder('statement')
        .setLock('pessimistic_write')
        .where('statement.id = :id', { id: statementId })
        .getOne();
      if (!statement) throw new NotFoundException('Bank statement not found');
      if (statement.status === BankStatementStatus.RECONCILED) {
        throw new ConflictException('Bank statement is already reconciled');
      }

      const openingBalance = Number(statement.opening_balance);
      const closingBalance = Number(statement.closing_balance);
      if (!Number.isFinite(openingBalance) || !Number.isFinite(closingBalance)) {
        throw new BadRequestException('Statement opening and closing balances must be finite numbers');
      }
      if (new Date(statement.period_start) > new Date(statement.period_end)) {
        throw new BadRequestException('Statement period is invalid');
      }

      const statementLines = await manager.getRepository(BankStatementLine).find({
        where: { statement_id: statement.id },
      });
      for (const line of statementLines) {
        const debit = Number(line.debit);
        const credit = Number(line.credit);
        const date = new Date(line.transaction_date);
        if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0 || (debit > 0 && credit > 0)) {
          throw new BadRequestException(`Statement line ${line.id} has an invalid debit/credit amount`);
        }
        if (Number.isNaN(date.getTime()) || date < new Date(statement.period_start) || date > new Date(statement.period_end)) {
          throw new BadRequestException(`Statement line ${line.id} is outside the statement period`);
        }
      }

      const account = await manager.getRepository(CashBankAccount).findOne({
        where: { id: statement.bank_account_id },
        relations: ['ledger_account'],
      });
      if (!account) throw new NotFoundException('Cash/Bank account not found');
      if (!account.ledger_account || account.ledger_account.account_type !== AccountType.ASSET) {
        throw new BadRequestException('Cash/Bank account must be linked to an asset ledger account');
      }

      const totalCredits = statementLines.reduce((sum, line) => sum + Number(line.credit), 0);
      const totalDebits = statementLines.reduce((sum, line) => sum + Number(line.debit), 0);
      const arithmeticDifference = Number((closingBalance - (openingBalance + totalCredits - totalDebits)).toFixed(2));
      if (arithmeticDifference !== 0) {
        throw new BadRequestException(`Statement balance does not reconcile; arithmetic difference is ${arithmeticDifference.toFixed(2)}`);
      }

      const ledger = await this.accountingService.getLedger(
        account.ledger_account_id,
        dateOnly(statement.period_start),
        dateOnly(statement.period_end),
      );
      const ledgerLineIds = ledger.transactions.map((transaction) => transaction.id);
      const postedJournalLineIds = new Set<string>();
      if (ledgerLineIds.length > 0) {
        const postedLines = await manager.getRepository(JournalEntryLine)
          .createQueryBuilder('line')
          .leftJoin('line.journal_entry', 'entry')
          .where('line.id IN (:...ids)', { ids: ledgerLineIds })
          .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
          .select('line.id', 'id')
          .getRawMany();
        postedLines.forEach((row: { id: string }) => postedJournalLineIds.add(row.id));
      }
      const matchedJournalLineIds = new Set(
        statementLines
          .map((line) => line.matched_journal_line_id)
          .filter((id): id is string => Boolean(id)),
      );
      const unmatchedStatementNet = statementLines
        .filter((line) => line.status !== BankStatementLineStatus.MATCHED)
        .reduce((sum, line) => sum + Number(line.credit) - Number(line.debit), 0);
      const outstandingBookTransactions = ledger.transactions
        .filter((transaction) => postedJournalLineIds.has(transaction.id))
        .filter((transaction) => !matchedJournalLineIds.has(transaction.id));
      const outstandingBookNet = outstandingBookTransactions.reduce(
        (sum, transaction) => sum + Number(transaction.debit) - Number(transaction.credit),
        0,
      );
      const openingDifference = Number((Number(ledger.brought_forward_balance || 0) - openingBalance).toFixed(2));
      const adjustedStatementBalance = Number((closingBalance - unmatchedStatementNet + outstandingBookNet + openingDifference).toFixed(2));
      const bookClosingBalance = Number(Number(ledger.closing_balance || 0).toFixed(2));
      const difference = Number((bookClosingBalance - adjustedStatementBalance).toFixed(2));
      if (difference !== 0) {
        throw new BadRequestException(`Bank statement does not reconcile with the posted ledger; difference is ${difference.toFixed(2)}`);
      }

      statement.status = BankStatementStatus.RECONCILED;
      await manager.getRepository(BankStatement).save(statement);
      return {
        statement_id: statement.id,
        status: statement.status,
        statement_closing_balance: closingBalance,
        book_opening_balance: Number(ledger.brought_forward_balance || 0),
        book_closing_balance: bookClosingBalance,
        adjusted_statement_balance: adjustedStatementBalance,
        arithmetic_difference: arithmeticDifference,
        difference,
        matched_count: statementLines.filter((line) => line.status === BankStatementLineStatus.MATCHED).length,
        unmatched_statement: {
          count: statementLines.filter((line) => line.status !== BankStatementLineStatus.MATCHED).length,
          net: Number(unmatchedStatementNet.toFixed(2)),
        },
        outstanding_book: {
          count: outstandingBookTransactions.length,
          net: Number(outstandingBookNet.toFixed(2)),
        },
        opening_difference: openingDifference,
      };
    });
  }
}
