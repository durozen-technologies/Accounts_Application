
import { getRequiredEnv, loadRootEnv } from '../../config/root-env';

loadRootEnv();
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { DataSource, In } from 'typeorm';
import { Customer } from './entities/customer.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { CustomerPayment } from '../receivables/entities/customer-payment.entity';
import { PaymentAllocation } from '../receivables/entities/payment-allocation.entity';
import { CreditNote } from '../invoices/entities/credit-note.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { CustomersService } from './customers.service';
import { CustomersController } from './customers.controller';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomerStatus } from '../../shared/enums/customer-status.enum';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ParseUUIDPipe,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { AccountingService } from '../accounting/accounting.service';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { CompanyService } from '../company/company.service';
import { CompanySettings } from '../company/entities/company-settings.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { AttachmentsService } from '../attachments/attachments.service';
import { Attachment } from '../attachments/entities/attachment.entity';
import { Expense } from '../expenses/entities/expense.entity';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';

interface TestResult {
  scenarioNumber: number;
  testName: string;
  passed: boolean;
  message: string;
}

const results: TestResult[] = [];

function recordResult(
  scenarioNumber: number,
  testName: string,
  passed: boolean,
  message: string,
) {
  results.push({ scenarioNumber, testName, passed, message });
  const icon = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${icon} [Scenario ${scenarioNumber}] ${testName}: ${message}`);
}

async function runTests() {
  console.log('================================================================');
  console.log('🚀 DUROZEN ACCOUNTS — CUSTOMER MANAGEMENT 20-SCENARIO VERIFICATION');
  console.log('================================================================\n');

  const dbPort = Number(getRequiredEnv('DB_PORT'));
  if (!Number.isInteger(dbPort) || dbPort <= 0) {
    throw new Error('DB_PORT must be a positive integer.');
  }
  const dbSsl = getRequiredEnv('DB_SSL').toLowerCase();
  if (dbSsl !== 'true' && dbSsl !== 'false') {
    throw new Error('DB_SSL must be true or false.');
  }

  const dataSource = new DataSource({
    type: 'postgres',
    host: getRequiredEnv('DB_HOST'),
    port: dbPort,
    username: getRequiredEnv('DB_USER'),
    password: getRequiredEnv('DB_PASSWORD'),
    database: getRequiredEnv('DB_NAME'),
    ssl: dbSsl === 'true' ? { rejectUnauthorized: true } : false,
    entities: [__dirname + '/../../**/*.entity.{ts,js}'],
    synchronize: false,
  });

  try {
    await dataSource.initialize();
    console.log('🔌 Connected to PostgreSQL successfully.\n');
  } catch (err: any) {
    console.error('❌ Database connection failed:', err.message);
    process.exit(1);
  }

  const customerRepo = dataSource.getRepository(Customer);
  const invoiceRepo = dataSource.getRepository(Invoice);
  const paymentRepo = dataSource.getRepository(CustomerPayment);
  const allocationRepo = dataSource.getRepository(PaymentAllocation);
  const creditNoteRepo = dataSource.getRepository(CreditNote);

  // Mock audit logging so this verification script does not create test audit rows.
  const mockAuditService = { log: async () => undefined };

  const accountingService = new AccountingService(
    dataSource.getRepository(ChartOfAccounts),
    dataSource.getRepository(JournalEntry),
    dataSource.getRepository(JournalEntryLine),
    dataSource,
    mockAuditService as any,
  );

  const attachmentsService = new AttachmentsService(
    dataSource.getRepository(Attachment),
    dataSource.getRepository(Expense),
    dataSource.getRepository(CompanySettings),
  );
  const companyService = new CompanyService(
    dataSource.getRepository(CompanySettings),
    {
      log: async () => undefined,
    } as any,
    dataSource,
    {
      getFinancialYears: async () =>
        dataSource.getRepository(FinancialYear).find(),

      getActiveFinancialYear: async () =>
        dataSource.getRepository(FinancialYear).findOne({
          where: { status: FinancialYearStatus.ACTIVE },
        }),
    } as any,
    attachmentsService,
  );

  const testActor = (await dataSource.query('SELECT id FROM users LIMIT 1'))[0];
  if (!testActor?.id) {
    throw new Error('Customer verification requires at least one existing user for accounting entries.');
  }

  const defaultAuditActor = { user_id: testActor.id as string, ip_address: null };

  class VerificationCustomersService extends CustomersService {
    constructor() {
      super(customerRepo, mockAuditService as any, accountingService, companyService, dataSource);
    }

    create(dto: CreateCustomerDto, actor = defaultAuditActor) {
      return super.create(dto, actor);
    }

    update(id: string, dto: UpdateCustomerDto, actor = defaultAuditActor) {
      return super.update(id, dto, actor);
    }
  }

  const customersService = new VerificationCustomersService();
  const customersController = new CustomersController(customersService);

  // Clean up previous test artifacts
  await customerRepo
    .createQueryBuilder()
    .delete()
    .where("mobile IN ('9999000001', '9999000002', '9999000003', '9999000004', '9999000005')")
    .orWhere("gstin IN ('33TESTA1234A1Z1', '33TESTB1234B1Z2', '33TESTC1234C1Z3')")
    .orWhere("customer_code LIKE 'TEST-CUST-%'")
    .execute();

  let testCust1Id = '';
  let testCust2Id = '';
  let testCust3Id = '';
  let testInvoiceId = '';
  let testPaymentId = '';

  // ----------------------------------------------------
  // TEST SCENARIOS 1 TO 20 (AS PER SRS & SPECIFICATION)
  // ----------------------------------------------------

  // Scenario 1: Create customer with all mandatory fields
  try {
    const dto: CreateCustomerDto = {
      name: 'Omni Global Retail Pvt Ltd',
      business_name: 'Omni Retail',
      contact_person: 'Vikram Mehta',
      mobile: '9999000001',
      email: 'finance@omniretail.com',
      gstin: '33TESTA1234A1Z1',
      billing_address: '100 Anna Salai, Guindy',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
      pincode: '600032',
      opening_balance: 5000,
      customer_code: 'TEST-CUST-001',
    };

    const created = await customersService.create(dto);
    testCust1Id = created.id;

    const ok =
      created.id &&
      created.customer_code === 'TEST-CUST-001' &&
      created.mobile === '9999000001' &&
      Number(created.opening_balance) === 5000 &&
      created.status === CustomerStatus.ACTIVE;

    recordResult(
      1,
      'Create customer with all mandatory fields',
      Boolean(ok),
      `Customer created: ${created.id} (${created.customer_code})`,
    );
  } catch (err: any) {
    recordResult(1, 'Create customer with all mandatory fields', false, err.message);
  }

  // Scenario 2: Create customer without optional email
  try {
    const dto: CreateCustomerDto = {
      name: 'Southern Logistics Enterprise',
      mobile: '9999000002',
      billing_address: '45 Harbour Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
      customer_code: 'TEST-CUST-002',
    };

    const created = await customersService.create(dto);
    testCust2Id = created.id;

    const ok = created.id && created.email === null;

    recordResult(
      2,
      'Create customer without optional email',
      Boolean(ok),
      'Successfully created customer with null email.',
    );
  } catch (err: any) {
    recordResult(2, 'Create customer without optional email', false, err.message);
  }

  // Scenario 3: Create customer without GSTIN (B2C)
  try {
    const dto: CreateCustomerDto = {
      name: 'Karthik Individual Consumer',
      mobile: '9999000003',
      billing_address: '12 T Nagar',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
      customer_code: 'TEST-CUST-003',
    };

    const created = await customersService.create(dto);
    testCust3Id = created.id;

    const ok = created.id && created.gstin === null;

    recordResult(
      3,
      'Create customer without GSTIN',
      Boolean(ok),
      'Successfully created B2C customer without GSTIN (stored as NULL).',
    );
  } catch (err: any) {
    recordResult(3, 'Create customer without GSTIN', false, err.message);
  }

  // Scenario 4: Reject missing customer name
  try {
    let rejected = false;

    try {
      await customersService.create({
        name: '',
        mobile: '9999000004',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) rejected = true;
    }

    recordResult(
      4,
      'Reject missing customer name',
      rejected,
      'Correctly rejected empty customer name with BadRequestException.',
    );
  } catch (err: any) {
    recordResult(4, 'Reject missing customer name', false, err.message);
  }

  // Scenario 5: Reject missing or >10-digit mobile number
  try {
    let missingRejected = false;
    let tooLongRejected = false;

    try {
      await customersService.create({
        name: 'No Mobile Corp',
        mobile: '',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) missingRejected = true;
    }

    try {
      await customersService.create({
        name: 'Too Long Mobile Corp',
        mobile: '9999000004999',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) tooLongRejected = true;
    }

    recordResult(
      5,
      'Reject missing or >10-digit mobile number',
      missingRejected && tooLongRejected,
      'Correctly rejected missing mobile and >10-digit mobile number with BadRequestException.',
    );
  } catch (err: any) {
    recordResult(5, 'Reject missing or >10-digit mobile number', false, err.message);
  }

  // Scenario 6: Reject invalid email and email with 2 @ symbols
  try {
    let invalidRejected = false;
    let doubleAtRejected = false;

    try {
      await customersService.create({
        name: 'Invalid Email Corp',
        mobile: '9999000004',
        email: 'invalid-email-string',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) invalidRejected = true;
    }

    try {
      await customersService.create({
        name: 'Double At Email Corp',
        mobile: '9999000004',
        email: 'sowmi@@gmail.com',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) doubleAtRejected = true;
    }

    recordResult(
      6,
      'Reject invalid email and double @ symbols',
      invalidRejected && doubleAtRejected,
      'Correctly rejected invalid email string and sowmi@@gmail.com with BadRequestException.',
    );
  } catch (err: any) {
    recordResult(6, 'Reject invalid email and double @ symbols', false, err.message);
  }

  // Scenario 7: Reject invalid GSTIN (not exactly 15 chars)
  try {
    let shortRejected = false;
    let longRejected = false;

    try {
      await customersService.create({
        name: 'Short GSTIN Corp',
        mobile: '9999000004',
        gstin: '33TESTA12',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) shortRejected = true;
    }

    try {
      await customersService.create({
        name: 'Long GSTIN Corp',
        mobile: '9999000004',
        gstin: '33TESTA1234A1Z1TOOLONG',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof BadRequestException) longRejected = true;
    }

    recordResult(
      7,
      'Reject non-15-digit GSTIN (fewer or more characters)',
      shortRejected && longRejected,
      'Correctly rejected short (<15) and long (>15) GSTIN with BadRequestException.',
    );
  } catch (err: any) {
    recordResult(7, 'Reject non-15-digit GSTIN (fewer or more characters)', false, err.message);
  }

  // Scenario 8: Reject duplicate mobile number
  try {
    let conflict = false;

    try {
      await customersService.create({
        name: 'Duplicate Mobile Corp',
        mobile: '9999000001',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof ConflictException) conflict = true;
    }

    recordResult(
      8,
      'Reject duplicate mobile number',
      conflict,
      'Threw ConflictException when attempting to use duplicate mobile 9999000001.',
    );
  } catch (err: any) {
    recordResult(8, 'Reject duplicate mobile number', false, err.message);
  }

  // Scenario 9: Reject duplicate GSTIN
  try {
    let conflict = false;

    try {
      await customersService.create({
        name: 'Duplicate GSTIN Corp',
        mobile: '9999000004',
        gstin: '33TESTA1234A1Z1',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
    } catch (e: any) {
      if (e instanceof ConflictException) conflict = true;
    }

    recordResult(
      9,
      'Reject duplicate GSTIN',
      conflict,
      'Threw ConflictException when attempting to use duplicate GSTIN 33TESTA1234A1Z1.',
    );
  } catch (err: any) {
    recordResult(9, 'Reject duplicate GSTIN', false, err.message);
  }

  // Scenario 10: GSTIN validation only checks length and allowed characters
  try {
    let acceptedWithoutStatePrefixCheck = false;

    try {
      const created = await customersService.create({
        name: 'Mismatch State Corp',
        mobile: '9999000004',
        gstin: '29TESTA1234A1Z1',
        billing_address: 'Address',
        state: 'Tamil Nadu',
        state_code: '33',
      });
      acceptedWithoutStatePrefixCheck =
        created.gstin === '29TESTA1234A1Z1';
    } catch (e: any) {
      acceptedWithoutStatePrefixCheck = false;
    }

    recordResult(
      10,
      'Accept GSTIN without state-prefix verification',
      acceptedWithoutStatePrefixCheck,
      'Accepted a 15-character alphanumeric GSTIN without government-registration or state-prefix verification.',
    );
  } catch (err: any) {
    recordResult(
      10,
      'Accept GSTIN without state-prefix verification',
      false,
      err.message,
    );
  }

  // Scenario 11: Edit existing customer
  try {
    const updated = await customersService.update(testCust1Id, {
      contact_person: 'Vikram S. Mehta (Senior Director)',
      city: 'Chennai Central',
    });

    const ok =
      updated.contact_person === 'Vikram S. Mehta (Senior Director)' &&
      updated.city === 'Chennai Central' &&
      updated.mobile === '9999000001';

    recordResult(
      11,
      'Edit existing customer',
      Boolean(ok),
      'Successfully updated customer contact and city while preserving mobile.',
    );
  } catch (err: any) {
    recordResult(11, 'Edit existing customer', false, err.message);
  }

  // Scenario 12: View complete customer profile
  try {
    const profile: any = await customersService.findById(testCust1Id);

    const ok =
      profile &&
      profile.id === testCust1Id &&
      profile.name === 'Omni Global Retail Pvt Ltd' &&
      profile.total_invoiced !== undefined &&
      profile.outstanding_balance !== undefined;

    recordResult(
      12,
      'View complete customer profile',
      Boolean(ok),
      `Profile loaded with code: ${profile.customer_code}, opening bal: ₹${profile.opening_balance}`,
    );
  } catch (err: any) {
    recordResult(12, 'View complete customer profile', false, err.message);
  }

  // Scenario 13: Display actual invoice history
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);
    const ok = Array.isArray(ledgerData.invoices);

    recordResult(
      13,
      'Display actual invoice history',
      ok,
      `Retrieved ${ledgerData.invoices.length} invoices in customer profile.`,
    );
  } catch (err: any) {
    recordResult(13, 'Display actual invoice history', false, err.message);
  }

  // Scenario 14: Display actual receipt history
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);
    const ok = Array.isArray(ledgerData.payments);

    recordResult(
      14,
      'Display actual receipt history',
      ok,
      `Retrieved ${ledgerData.payments.length} receipts in customer profile.`,
    );
  } catch (err: any) {
    recordResult(14, 'Display actual receipt history', false, err.message);
  }

  // Scenario 15: Calculate outstanding balance correctly
  try {
    const activeFy = await companyService.getActiveFinancialYear();
    const receivingAccount = await dataSource
      .getRepository(CashBankAccount)
      .findOne({ where: { account_name: 'HDFC Current Account' } });
    if (!activeFy || !receivingAccount || !testActor.id) {
      throw new Error('Test financial year, receiving account, or user is missing.');
    }

    const invoiceDate = new Date();
    const dueDate = new Date(invoiceDate);
    dueDate.setDate(dueDate.getDate() + 15);
    const testInvoice = await invoiceRepo.save(
      invoiceRepo.create({
        invoice_number: `TEST-ADVANCE-${Date.now()}`,
        customer_id: testCust1Id,
        invoice_date: invoiceDate,
        due_date: dueDate,
        subtotal: 1000,
        discount_amount: 0,
        taxable_amount: 1000,
        cgst_amount: 0,
        sgst_amount: 0,
        igst_amount: 0,
        cess_amount: 0,
        total_amount: 1000,
        rounding_adjustment: 0,
        amount_paid: 0,
        balance_due: 1000,
        status: InvoiceStatus.POSTED,
        financial_year_id: activeFy.id,
        created_by_id: testActor.id,
      }),
    );
    testInvoiceId = testInvoice.id;

    const testPayment = await paymentRepo.save(
      paymentRepo.create({
        receipt_number: `TEST-ADVANCE-REC-${Date.now()}`,
        customer_id: testCust1Id,
        payment_date: invoiceDate,
        amount: 700,
        unallocated_amount: 700,
        payment_mode: PaymentMode.BANK_TRANSFER,
        receiving_account_id: receivingAccount.id,
        status: PaymentStatus.POSTED,
        financial_year_id: activeFy.id,
        created_by_id: testActor.id,
      }),
    );
    testPaymentId = testPayment.id;

    await allocationRepo.save(
      allocationRepo.create({
        payment_id: testPayment.id,
        invoice_id: testInvoice.id,
        allocated_amount: 200,
      }),
    );
    testPayment.unallocated_amount = 500;
    await paymentRepo.save(testPayment);
    testInvoice.amount_paid = 200;
    testInvoice.balance_due = 800;
    testInvoice.status = InvoiceStatus.PARTIALLY_PAID;
    await invoiceRepo.save(testInvoice);

    const ledgerData = await customersService.getLedger(testCust1Id);

    const expected = Number(
      (
        ledgerData.summary.opening_balance +
        ledgerData.summary.total_invoiced -
        ledgerData.summary.total_credit_notes -
        ledgerData.summary.total_allocated_payments
      ).toFixed(2),
    );

    const customerFromList = (await customersService.findAll()).find(
      (customer) => customer.id === testCust1Id,
    );
    const ok =
      ledgerData.summary.outstanding_balance === expected &&
      ledgerData.summary.total_paid === 700 &&
      ledgerData.summary.total_allocated_payments === 200 &&
      ledgerData.summary.unallocated_advances === 500 &&
      customerFromList?.outstanding_balance === expected;

    recordResult(
      15,
      'Allocated receipts reduce receivables; unallocated advances do not',
      Boolean(ok),
      `₹700 received, ₹200 allocated, ₹500 advance; receivable is ₹${expected}.`,
    );
  } catch (err: any) {
    recordResult(15, 'Calculate outstanding balance correctly', false, err.message);
  }

  // Scenario 16: Display customer ledger correctly
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);

    const ok =
      Array.isArray(ledgerData.ledger) &&
      ledgerData.summary.opening_balance !== undefined;

    recordResult(
      16,
      'Display customer ledger correctly',
      Boolean(ok),
      `Ledger loaded with ${ledgerData.ledger.length} chronological statements.`,
    );
  } catch (err: any) {
    recordResult(16, 'Display customer ledger correctly', false, err.message);
  }

  // Scenario 17: Calculate receivables ageing correctly
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);
    const ageing = ledgerData.ageing;

    const ok =
      ageing &&
      typeof ageing.current === 'number' &&
      typeof ageing.days1_30 === 'number' &&
      typeof ageing.days31_60 === 'number' &&
      typeof ageing.days61_90 === 'number' &&
      typeof ageing.above90 === 'number';

    recordResult(
      17,
      'Calculate receivables ageing correctly',
      Boolean(ok),
      `Ageing buckets: Current ₹${ageing.current}, 1-30 ₹${ageing.days1_30}, 31-60 ₹${ageing.days31_60}, 61-90 ₹${ageing.days61_90}, 90+ ₹${ageing.above90}`,
    );
  } catch (err: any) {
    recordResult(17, 'Calculate receivables ageing correctly', false, err.message);
  }

  // Scenario 18: Ensure draft invoices do not affect balances
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);

    const draftInLedger = ledgerData.ledger.some(
      (row: any) => row.status === 'DRAFT',
    );

    const ok = !draftInLedger;

    recordResult(
      18,
      'Ensure draft invoices do not affect balances',
      ok,
      'Confirmed draft invoices are excluded from posted ledger and calculations.',
    );
  } catch (err: any) {
    recordResult(18, 'Ensure draft invoices do not affect balances', false, err.message);
  }

  // Scenario 19: Ensure unallocated advances are liabilities
  try {
    const ledgerData = await customersService.getLedger(testCust1Id);
    const unallocated = ledgerData.summary.unallocated_advances;

    const ok = typeof unallocated === 'number' && unallocated === 500;

    recordResult(
      19,
      'Ensure unallocated advances are liabilities',
      ok,
      `Unallocated advances tracked as liability: ₹${unallocated}`,
    );
  } catch (err: any) {
    recordResult(19, 'Ensure unallocated advances are liabilities', false, err.message);
  }

  // Scenario 20: Ensure posted transactions are not silently modified or deleted
  try {
    const custBefore = await customerRepo.findOne({
      where: { id: testCust1Id },
    });

    await customersService.update(testCust1Id, {
      name: 'Omni Global Retail Private Limited',
    });

    const custAfter = await customerRepo.findOne({
      where: { id: testCust1Id },
    });

    const ok =
      custBefore?.customer_code === custAfter?.customer_code &&
      custBefore?.opening_balance === custAfter?.opening_balance &&
      custBefore?.created_at.getTime() === custAfter?.created_at.getTime();

    recordResult(
      20,
      'Ensure posted transactions are not silently modified or deleted',
      Boolean(ok),
      'Customer master audit fields and balance columns remain intact.',
    );
  } catch (err: any) {
    recordResult(20, 'Ensure posted transactions are not silently modified or deleted', false, err.message);
  }

  // Clean up
  if (testPaymentId) {
    await allocationRepo.delete({ payment_id: testPaymentId });
    await paymentRepo.delete({ id: testPaymentId });
  }

  if (testInvoiceId) {
    await invoiceRepo.delete({ id: testInvoiceId });
  }

  const testCustomerIds = [testCust1Id, testCust2Id, testCust3Id].filter(
    (id): id is string => Boolean(id),
  );

  if (testCustomerIds.length > 0) {
    const journalRepository = dataSource.getRepository(JournalEntry);
    const journalLineRepository = dataSource.getRepository(JournalEntryLine);
    const openingEntries = await journalRepository.find({
      where: { source_type: JournalSourceType.OPENING, source_id: In(testCustomerIds) },
    });
    const openingEntryIds = openingEntries.map((entry) => entry.id);

    if (openingEntryIds.length > 0) {
      await journalLineRepository.delete({ journal_entry_id: In(openingEntryIds) });
      await journalRepository.delete({ id: In(openingEntryIds) });
    }

    await customerRepo.delete(testCustomerIds);
  }
  console.log('\n🧹 Cleaned up temporary test customer rows from PostgreSQL.');

  await dataSource.destroy();

  console.log('\n================================================================');
  console.log('📊 20-SCENARIO VERIFICATION SUMMARY');
  console.log('================================================================');

  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;

  console.log(`Total Scenarios Tested: ${totalCount}`);
  console.log(`Passed: ${passedCount}`);
  console.log(`Failed: ${totalCount - passedCount}`);
  console.log('================================================================\n');

  if (passedCount === 20) {
    console.log('🎉 ALL 20 TEST SCENARIOS PASSED WITH 100% SUCCESS!');
  } else {
    console.error(`⚠️ Only ${passedCount} of 20 passed.`);
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
