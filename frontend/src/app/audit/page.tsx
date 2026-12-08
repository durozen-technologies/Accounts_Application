
'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useSearchParams } from 'next/navigation';

import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

import api from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAuthStore } from '../../store/auth.store';
import Header from '../../components/Header';
import Sidebar from '../../components/Sidebar';

// ==========================================
// TYPES
// ==========================================

interface AuditUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface AuditRecord {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
  user: AuditUser | null;
}

interface Pagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface AuditResponse {
  data: AuditRecord[];
  actions?: string[];
  pagination: Pagination;
}

const getNewValue = (record: AuditRecord, key: string): string | null => {
  const value = record.new_values?.[key];

  if (value === null || value === undefined || value === '') {
    return null;
  }

  return typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
    ? String(value)
    : null;
};

// ==========================================
// AUDIT VALUE FORMATTERS
// ==========================================

const entityCodeFields: Record<string, string[]> = {
  VENDOR: ['vendor_code'],
  CUSTOMER: ['customer_code'],
  EMPLOYEE: ['employee_code'],
  INVOICE: ['invoice_number', 'invoice_no'],
  SALES_INVOICE: ['invoice_number', 'invoice_no'],
  RECEIPT: ['receipt_number', 'receipt_no'],
  CUSTOMER_RECEIPT: ['receipt_number', 'receipt_no'],
  VENDOR_PAYMENT: ['payment_number', 'payment_no'],
  VENDOR_DEBIT_NOTE: ['note_number'],
  EXPENSE: ['expense_number', 'expense_code'],
  EXPENSE_PAYMENT: ['payment_number', 'payment_no'],
  PAYROLL: ['payroll_number', 'payroll_code'],
  PAYROLL_RUN: ['payroll_number', 'run_number'],
  EMPLOYEE_PAYROLL: ['payroll_reference_number', 'payroll_run_id'],
  PAYROLL_ITEM: ['item_code'],
  MONTHLY_PAYROLL: ['payroll_number', 'run_number'],
  SALARY_PAYMENT: ['payment_number', 'payment_no'],
  JOURNAL_ENTRY: ['journal_number', 'entry_number'],
  ACCOUNT: ['account_code', 'code'],
  CHART_OF_ACCOUNT: ['account_code', 'code'],
  CREDIT_NOTE: ['credit_note_number', 'credit_note_no'],
  PAYABLE: ['payable_number', 'bill_number'],
  GST_TAX_RATE: ['tax_name'],
};

const entityCodeLabels: Record<string, string> = {
  vendor_code: 'Vendor Code',
  customer_code: 'Customer Code',
  employee_code: 'Employee Code',
  invoice_number: 'Invoice Number',
  invoice_no: 'Invoice Number',
  receipt_number: 'Receipt Number',
  receipt_no: 'Receipt Number',
  payment_number: 'Payment Number',
  payment_no: 'Payment Number',
  note_number: 'Debit Note Number',
  expense_number: 'Expense Number',
  expense_code: 'Expense Code',
  payroll_number: 'Payroll Number',
  payroll_code: 'Payroll Code',
  payroll_reference_number: 'Payroll Reference',
  payroll_run_id: 'Payroll Run ID',
  run_number: 'Run Number',
  item_code: 'Item Code',
  journal_number: 'Journal Number',
  entry_number: 'Entry Number',
  account_code: 'Account Code',
  code: 'Code',
  credit_note_number: 'Credit Note Number',
  credit_note_no: 'Credit Note Number',
  payable_number: 'Payable Number',
  bill_number: 'Bill Number',
  tax_name: 'Tax Name',
};

function formatAuditLabel(key: string): string {
  const labels: Record<string, string> = {
    id: 'ID',
    vendor_code: 'Vendor Code',
    customer_code: 'Customer Code',
    employee_code: 'Employee Code',
    invoice_number: 'Invoice Number',
    invoice_no: 'Invoice Number',
    receipt_number: 'Receipt Number',
    receipt_no: 'Receipt Number',
    payment_number: 'Payment Number',
    payment_no: 'Payment Number',
    gstin: 'GSTIN',
    pan: 'PAN',
    ifsc: 'IFSC Code',
    bank_verification_status: 'Bank Verification Status',
    opening_balance: 'Opening Balance',
    note_number: 'Debit Note Number',
    created_at: 'Created At',
    updated_at: 'Updated At',
    payroll_period: 'Payroll Period',
    payroll_reference_number: 'Payroll Reference Number',
    payroll_run_id: 'Payroll Run ID',
    payment_amount: 'Payment Amount',
    reversal_reason: 'Reversal Reason',
    user_name: 'User Name',
    user_role: 'User Role',
    operation_result: 'Operation Result',
    tax_name: 'Tax Name',
tax_type: 'Tax Type',
rate: 'Tax Rate',
hsn_sac: 'HSN / SAC',
effective_from: 'Effective From',
effective_to: 'Effective To',
is_active: 'Active Status',
  };

  if (labels[key]) return labels[key];

  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (typeof value === 'object') {
    return JSON.stringify(value);
  }

  return String(value);
}

function getEntityCode(
  record: AuditRecord,
): { label: string; value: string } | null {
  const fields = entityCodeFields[record.entity_type];

  if (!fields) return null;

  for (const field of fields) {
    const newValue = record.new_values?.[field];
    const oldValue = record.old_values?.[field];

    const value = newValue ?? oldValue;

    if (
      value !== null &&
      value !== undefined &&
      value !== ''
    ) {
      return {
        label: entityCodeLabels[field] || formatAuditLabel(field),
        value: String(value),
      };
    }
  }

  return null;
}

interface UserOption {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface UserApiRecord {
  id?: string;
  name?: string | null;
  full_name?: string | null;
  email?: string | null;
  role?: string | null;
}

interface AuditFilters {
  action?: string;
  entityType?: string;
  userId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}

type AuditModule =
  | 'customers'
  | 'vendors'
  | 'expenses'
  | 'invoices'
  | 'employees'
  | 'payroll'
  | 'reports'
  | 'accounting'
  | 'journals'
  | 'chart_of_accounts'
  | 'general_ledger'
  | 'gst'
  | 'all';

type AccountingAuditTab =
  | 'TRIAL_BALANCE'
  | 'LEDGER'
  | 'JOURNALS'
  | 'COA'
  | 'AUDIT';

interface AuditPageContentProps {
  selectedModule: AuditModule;
  accountingTab?: AccountingAuditTab;
  source: string;
}

const initialPagination: Pagination = {
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 0,
};

// ==========================================
// MODULE ENTITY TYPES
// ==========================================

const moduleEntityTypes: Record<AuditModule, string[]> = {
  customers: [
    'CUSTOMER',
    'CUSTOMER_RECEIPT',
    'RECEIPT',
  ],
  vendors: [
    'VENDOR',
    'VENDOR_PAYMENT',
    'VENDOR_PAYMENT_ALLOCATION',
    'PAYABLE',
    'VENDOR_DEBIT_NOTE',
  ],
  expenses: [
    'EXPENSE',
    'EXPENSE_PAYMENT',
  ],
  invoices: [
    'INVOICE',
    'SALES_INVOICE',
  ],
  employees: [
    'EMPLOYEE',
  ],
  payroll: [
    'EMPLOYEE_PAYROLL',
    'PAYROLL',
    'PAYROLL_ITEM',
    'MONTHLY_PAYROLL',
    'PAYROLL_RUN',
    'SALARY_PAYMENT',
  ],
  reports: [
    'FINANCIAL_REPORT',
  ],
  accounting: [
    'ACCOUNT',
    'JOURNAL_ENTRY',
    'CHART_OF_ACCOUNT',
    'REVERSAL_PERMISSION',
    'GENERAL_LEDGER',
  ],
  journals: [
    'JOURNAL_ENTRY',
    'REVERSAL_PERMISSION',
  ],
  chart_of_accounts: [
    'CHART_OF_ACCOUNT',
  ],
  general_ledger: [
    'GENERAL_LEDGER',
  ],
  gst: [
  'GST_TAX_RATE',
],
  all: [],
};

const moduleLabels: Record<AuditModule, string> = {
  customers: 'Customer Management',
  vendors: 'Vendor Management',
  expenses: 'Expense Management',
  invoices: 'Sales & Invoices',
  employees: 'Employee Management',
  payroll: 'Monthly Payroll',
  reports: 'Executive Financial Reports',
  accounting: 'Accounting Engine & General Ledger',
  journals: 'Journal Entries',
  chart_of_accounts: 'Chart of Accounts',
  general_ledger: 'General Ledger',
  gst: 'GST Management',
  all: 'All System Activities',
};

const accountingTabLabels: Record<AccountingAuditTab, string> = {
  TRIAL_BALANCE: 'Trial Balance',
  LEDGER: 'General Ledger',
  JOURNALS: 'Journal Register',
  COA: 'Chart of Accounts',
  AUDIT: 'Accounting Audit',
};

const actionGroups = [
  {
    label: 'Authentication & User Management',
    actions: [
      'LOGIN',
      'LOGOUT',
      'LOGIN_FAILED',
      'TOKEN_REFRESH',
      'PASSWORD_CHANGE',
      'ACCOUNTANT_PASSWORD_RESET',
      'ACCOUNTANT_DEACTIVATED',
      'ACCOUNTANT_REACTIVATED',
      'CEO_PASSWORD_RESET_VIA_CLI',
    ],
  },
  {
    label: 'Customer Management',
    actions: [
      'CREATE_CUSTOMER',
      'UPDATE_CUSTOMER',
      'DELETE_CUSTOMER',
      'VERIFY_CUSTOMER',
    ],
  },
  {
    label: 'Receivables & Customer Receipts',
    actions: [
      'CREATE_RECEIPT',
      'UPDATE_RECEIPT',
      'DELETE_RECEIPT',
      'ALLOCATE_ADVANCE',
      'REVERSE_RECEIPT',
      'POST_RECEIPT',
      'CANCEL_RECEIPT',
    ],
  },
  {
    label: 'Vendor Management',
    actions: [
      'CREATE_VENDOR',
      'UPDATE_VENDOR',
      'DELETE_VENDOR',
      'VERIFY_VENDOR_BANK_DETAILS',
    ],
  },
  {
    label: 'Vendor Payables & Disbursements',
    actions: [
      'CREATE_VENDOR_PAYMENT',
      'APPLY_VENDOR_ADVANCE',
      'REVERSE_VENDOR_PAYMENT',
    ],
  },
  {
    label: 'Vendor Debit Notes',
    actions: [
      'CREATE_VENDOR_DEBIT_NOTE',
      'POST_VENDOR_DEBIT_NOTE',
    ],
  },
  {
    label: 'Expense Management',
    actions: [
      'CREATE_EXPENSE',
      'UPDATE_EXPENSE',
      'POST_EXPENSE',
      'REVERSE_EXPENSE',
      'DELETE_EXPENSE',
      'CREATE_EXPENSE_PAYMENT',
      'REVERSE_EXPENSE_PAYMENT',
    ],
  },
  {
    label: 'Sales & Invoices Management',
    actions: [
      'CREATE',
      'UPDATE',
      'DELETE',
      'STATUS_CHANGE',
      'CANCEL',
      'INVOICE_DRAFT_CREATED',
      'INVOICE_DRAFT_UPDATED',
      'INVOICE_DRAFT_DELETED',
      'INVOICE_POSTED',
      'INVOICE_CANCELLED',
      'INVOICE_PAYMENT_RECORDED',
      'CREDIT_NOTE_ISSUED',
    ],
  },
  {
    label: 'Accounting Engine & General Ledger',
    actions: [
      'CREATE',
      'POST',
      'REVERSE',
      'CREATE_REVERSAL',
      'REVERSAL_PERMISSION_GRANTED',
      'REVERSAL_PERMISSION_REVOKED',
      'VIEW',
    ],
  },
  {
    label: 'Employee Management',
    actions: [
      'CREATE_EMPLOYEE',
      'UPDATE_EMPLOYEE',
      'EMPLOYEE_ACTIVATED',
      'EMPLOYEE_DEACTIVATED',
      'UPDATE_EMPLOYEE_COMPENSATION',
      'UPDATE_EMPLOYEE_SENSITIVE_INFO',
    ],
  },
  {
    label: 'Monthly Payroll',
    actions: [
      'CREATE_PAYROLL',
      'SAVE_PAYROLL_DRAFT',
      'CREATE_PAYROLL_RUN',
      'CALCULATE_PAYROLL',
      'RECALCULATE_PAYROLL',
      'PAYROLL_APPROVED',
      'POST_PAYROLL',
      'REVERSE_EMPLOYEE_PAYROLL',
      'RECORD_PAYROLL_PAYMENT',
      'RECORD_PARTIAL_PAYROLL_PAYMENT',
      'MARK_PAYROLL_AS_PAID',
      'RECORD_SALARY_PAYMENT',
      'CREATE_SALARY_ADVANCE',
      'APPROVE_SALARY_ADVANCE',
      'REJECT_SALARY_ADVANCE',
      'ACTIVATE_SALARY_ADVANCE',
      'CANCEL_SALARY_ADVANCE',
      'COMPLETE_SALARY_ADVANCE',
      'ENABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
      'DISABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
    ],
  },
  {
    label: 'Financial Reports',
    actions: [
      'GENERATE_REPORT',
      'EXPORT_REPORT',
    ],
  },
  {
  label: 'GST Tax Rate Management',
  actions: [
    'CREATE_TAX_RATE',
    'UPDATE_TAX_RATE',
  ],
},
];

const moduleActions: Record<AuditModule, string[]> = {
  customers: [
    'CREATE_CUSTOMER',
    'UPDATE_CUSTOMER',
    'DELETE_CUSTOMER',
    'VERIFY_CUSTOMER',
    'CREATE_RECEIPT',
    'UPDATE_RECEIPT',
    'DELETE_RECEIPT',
    'ALLOCATE_ADVANCE',
    'REVERSE_RECEIPT',
    'POST_RECEIPT',
    'CANCEL_RECEIPT',
  ],
  vendors: [
    'CREATE_VENDOR',
    'UPDATE_VENDOR',
    'DELETE_VENDOR',
    'VERIFY_VENDOR_BANK_DETAILS',
    'CREATE_VENDOR_PAYMENT',
    'APPLY_VENDOR_ADVANCE',
    'REVERSE_VENDOR_PAYMENT',
    'CREATE_VENDOR_DEBIT_NOTE',
    'POST_VENDOR_DEBIT_NOTE',
  ],
  expenses: [
    'CREATE_EXPENSE',
    'UPDATE_EXPENSE',
    'POST_EXPENSE',
    'REVERSE_EXPENSE',
    'DELETE_EXPENSE',
    'CREATE_EXPENSE_PAYMENT',
    'REVERSE_EXPENSE_PAYMENT',
  ],
  invoices: [
    'CREATE',
    'UPDATE',
    'DELETE',
    'STATUS_CHANGE',
    'CANCEL',
    'INVOICE_DRAFT_CREATED',
    'INVOICE_DRAFT_UPDATED',
    'INVOICE_DRAFT_DELETED',
    'INVOICE_POSTED',
    'INVOICE_CANCELLED',
    'INVOICE_PAYMENT_RECORDED',
    'CREDIT_NOTE_ISSUED',
  ],
  employees: [
    'CREATE_EMPLOYEE',
    'UPDATE_EMPLOYEE',
    'EMPLOYEE_ACTIVATED',
    'EMPLOYEE_DEACTIVATED',
    'UPDATE_EMPLOYEE_COMPENSATION',
    'UPDATE_EMPLOYEE_SENSITIVE_INFO',
  ],
  payroll: [
    'CREATE_PAYROLL',
    'SAVE_PAYROLL_DRAFT',
    'CREATE_PAYROLL_RUN',
    'CALCULATE_PAYROLL',
    'RECALCULATE_PAYROLL',
    'PAYROLL_APPROVED',
    'POST_PAYROLL',
    'REVERSE_EMPLOYEE_PAYROLL',
    'RECORD_PAYROLL_PAYMENT',
    'RECORD_PARTIAL_PAYROLL_PAYMENT',
    'MARK_PAYROLL_AS_PAID',
    'RECORD_SALARY_PAYMENT',
    'CREATE_SALARY_ADVANCE',
    'APPROVE_SALARY_ADVANCE',
    'REJECT_SALARY_ADVANCE',
    'ACTIVATE_SALARY_ADVANCE',
    'CANCEL_SALARY_ADVANCE',
    'COMPLETE_SALARY_ADVANCE',
    'ENABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
    'DISABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
  ],
  reports: [
    'GENERATE_REPORT',
    'EXPORT_REPORT',
  ],
  journals: [
    'POST',
    'REVERSE',
    'CREATE_REVERSAL',
    'REVERSAL_PERMISSION_GRANTED',
    'REVERSAL_PERMISSION_REVOKED',
  ],
  accounting: [
    'CREATE',
    'POST',
    'REVERSE',
    'CREATE_REVERSAL',
    'REVERSAL_PERMISSION_GRANTED',
    'REVERSAL_PERMISSION_REVOKED',
    'VIEW',
  ],
  chart_of_accounts: [
    'CREATE',
  ],
  general_ledger: [
    'VIEW',
  ],
  gst: [
  'CREATE_TAX_RATE',
  'UPDATE_TAX_RATE',
],
  all: [],
};

const entityTypes = [
  'AUTH',
  'USER',
  'VENDOR',
  'CUSTOMER',
  'RECEIPT',
  'CUSTOMER_RECEIPT',
  'INVOICE',
  'SALES_INVOICE',
  'VENDOR_PAYMENT',
  'VENDOR_PAYMENT_ALLOCATION',
  'VENDOR_DEBIT_NOTE',
  'PAYABLE',
  'EXPENSE',
  'EXPENSE_PAYMENT',
  'EMPLOYEE',
  'EMPLOYEE_PAYROLL',
  'PAYROLL',
  'PAYROLL_RUN',
  'PAYROLL_ITEM',
  'MONTHLY_PAYROLL',
  'SALARY_PAYMENT',
  'FINANCIAL_REPORT',
  'ACCOUNT',
  'JOURNAL_ENTRY',
  'CHART_OF_ACCOUNT',
  'GENERAL_LEDGER',
  'GST_TAX_RATE',
];

const validModules: AuditModule[] = [
  'customers',
  'vendors',
  'expenses',
  'invoices',
  'employees',
  'payroll',
  'reports',
  'accounting',
  'journals',
  'chart_of_accounts',
  'general_ledger',
    'gst',
  'all',
];

const validAccountingTabs: AccountingAuditTab[] = [
  'TRIAL_BALANCE',
  'LEDGER',
  'JOURNALS',
  'COA',
  'AUDIT',
];

// ==========================================
// HELPERS
// ==========================================

function getAuditModule(value: string | null): AuditModule {
  if (value && validModules.includes(value as AuditModule)) {
    return value as AuditModule;
  }

  return 'all';
}

function getAccountingTab(
  value: string | null,
): AccountingAuditTab | undefined {
  const normalized = (value || '').toUpperCase();

  if (
    validAccountingTabs.includes(
      normalized as AccountingAuditTab,
    )
  ) {
    return normalized as AccountingAuditTab;
  }

  return undefined;
}

function getApiUsers(payload: unknown): UserApiRecord[] {
  if (Array.isArray(payload)) {
    return payload as UserApiRecord[];
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    'data' in payload &&
    Array.isArray(payload.data)
  ) {
    return payload.data as UserApiRecord[];
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    'users' in payload &&
    Array.isArray(payload.users)
  ) {
    return payload.users as UserApiRecord[];
  }

  throw new Error('Users response has an invalid structure.');
}

function formatAuditDate(value: string): string {
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getRoleLabel(role: string): string {
  if (role === 'CEO' || role === 'ADMIN') {
    return 'Admin';
  }

  if (role === 'ACCOUNTANT') {
    return 'Accountant';
  }

  return role;
}

function getActionStyle(value: string): string {
  if (
    value.includes('FAILED') ||
    value.includes('REVERSE') ||
    value.includes('DELETE')
  ) {
    return 'bg-red-50 text-red-700 border-red-100';
  }

  if (
    value.includes('CREATE') ||
    value.includes('LOGIN') ||
    value.includes('REACTIVATED') ||
    value.includes('POST') ||
    value.includes('CALCULATE') ||
    value.includes('GENERATE') ||
    value.includes('EXPORT')
  ) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-100';
  }

  if (
    value.includes('UPDATE') ||
    value.includes('RESET') ||
    value.includes('DEACTIVATED')
  ) {
    return 'bg-amber-50 text-amber-700 border-amber-100';
  }

  return 'bg-blue-50 text-blue-700 border-blue-100';
}

// ==========================================
// MAIN PAGE
// ==========================================

export default function AuditPage() {
  const searchParams = useSearchParams();

  const requestedModule = searchParams.get('module');
  const requestedTab = searchParams.get('tab');
  const requestedSource = searchParams.get('source');

  const selectedModule = getAuditModule(requestedModule);
  const accountingTab = getAccountingTab(requestedTab);
  const source = requestedSource || '';

  const contextKey = [
    selectedModule,
    accountingTab || '',
    source,
  ].join('|');

  return (
    <AuditPageContent
      key={contextKey}
      selectedModule={selectedModule}
      accountingTab={accountingTab}
      source={source}
    />
  );
}

// ==========================================
// AUDIT PAGE CONTENT
// ==========================================

function AuditPageContent({
  selectedModule,
  accountingTab,
  source,
}: AuditPageContentProps) {
  const currentModuleLabel = moduleLabels[selectedModule];

  const sourceLabel = useMemo(() => {
    if (selectedModule === 'accounting' && accountingTab) {
      return accountingTabLabels[accountingTab];
    }

    if (!source) {
      return currentModuleLabel;
    }

    const parts = source
      .split('/')
      .filter(Boolean)
      .map((part) =>
        part
          .replace(/[-_]/g, ' ')
          .replace(/\b\w/g, (letter) => letter.toUpperCase()),
      );

    return parts.join(' / ') || currentModuleLabel;
  }, [
    selectedModule,
    accountingTab,
    source,
    currentModuleLabel,
  ]);

  const {
    user,
    isLoading: authLoading,
    checkAuth,
  } = useAuthStore();

  // ==========================================
  // STATE
  // ==========================================

  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [pagination, setPagination] =
    useState<Pagination>(initialPagination);

  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [userId, setUserId] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [usersError, setUsersError] = useState('');

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');

  const [selectedRecord, setSelectedRecord] =
    useState<AuditRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const isAuthorized =
    user?.role === 'CEO' || user?.role === 'ACCOUNTANT';

  const allowedEntityTypes = moduleEntityTypes[selectedModule];

  useEffect(() => {
    if (!authLoading && !user) {
      void checkAuth();
    }
  }, [authLoading, user, checkAuth]);

  // ==========================================
  // LOAD USERS
  // ==========================================

  useEffect(() => {
    let cancelled = false;

    const fetchUsers = async () => {
      if (user?.role !== 'CEO') {
        return;
      }

      setUsersError('');
      try {
        const response = await api.get('/users');

        if (cancelled) return;

        const userList = getApiUsers(response.data?.data);

        interface RawAuditUser {
          id?: string;
          name?: string;
          full_name?: string;
          email?: string;
          role?: string;
        }

        const formattedUsers: UserOption[] = (userList as RawAuditUser[])
          .filter(
            (item) =>
              Boolean(item.id) &&
              ['CEO', 'ADMIN', 'ACCOUNTANT'].includes(
                String(item.role || '').toUpperCase(),
              ),
          )
          .map((item) => ({
            id: item.id || '',
            name:
              item.name ||
              item.full_name ||
              item.email ||
              'Unknown User',
            email: item.email || '',
            role: String(item.role || '').toUpperCase(),
          }));

        setUsers(formattedUsers);
      } catch (err) {
        if (!cancelled) {
          console.error(
            'Failed to load users for audit filter:',
            err,
          );
          setUsersError('User filter options could not be loaded.');
        }
      }
    };

    void fetchUsers();

    return () => {
      cancelled = true;
    };
  }, [user?.role]);

  // ==========================================
  // FETCH AUDIT LOGS
  // ==========================================

  const fetchAuditLogs = useCallback(
    async (
      page = 1,
      filters?: AuditFilters,
    ) => {
      await Promise.resolve();

      setLoading(true);
      setError('');

      try {
        const params: Record<string, string | number> = {
          page,
          limit: filters?.limit ?? pagination.limit,
          module: selectedModule,
        };

        if (selectedModule === 'accounting' && accountingTab) {
          params.tab = accountingTab;
        }

        if (source) {
          params.source = source;
        }

        const selectedAction = filters?.action ?? action;
        const selectedEntityType = filters?.entityType ?? entityType;
        const selectedUserId = filters?.userId ?? userId;
        const selectedStartDate = filters?.startDate ?? startDate;
        const selectedEndDate = filters?.endDate ?? endDate;

        if (selectedAction) {
          params.action = selectedAction;
        }

        if (selectedEntityType) {
          if (
            selectedModule === 'all' ||
            allowedEntityTypes.includes(selectedEntityType)
          ) {
            params.entityType = selectedEntityType;
          }
        }

        if (user?.role === 'CEO' && selectedUserId) {
          params.userId = selectedUserId;
        }

        if (selectedStartDate) {
          params.startDate = selectedStartDate;
        }

        if (selectedEndDate) {
          params.endDate = selectedEndDate;
        }

        const response = await api.get('/audit', { params });

        const result = response.data?.data as
          | AuditResponse
          | undefined;

        if (
          !result ||
          !Array.isArray(result.data) ||
          (result.actions !== undefined && !Array.isArray(result.actions)) ||
          !result.pagination ||
          ![
            result.pagination.total,
            result.pagination.page,
            result.pagination.limit,
            result.pagination.totalPages,
          ].every((value) => Number.isFinite(Number(value)))
        ) {
          throw new Error('Audit log response has an invalid structure.');
        }

        setRecords(result.data);

        setAvailableActions(
          [...new Set((result.actions ?? []).filter(Boolean))].sort(),
        );

        setPagination((previous) => ({
          ...previous,
          ...result.pagination,
          page,
        }));
      } catch (err) {
        console.error('Failed to load audit logs:', err);

        setError(
          'Unable to load audit logs. Please try again.',
        );
      } finally {
        setLoading(false);
      }
    },
    [
      pagination.limit,
      selectedModule,
      accountingTab,
      source,
      action,
      entityType,
      userId,
      startDate,
      endDate,
      user,
      allowedEntityTypes,
    ],
  );

  // ==========================================
  // LOAD AUDIT RECORDS
  // ==========================================

  useEffect(() => {
    if (authLoading || !user || !isAuthorized) {
      return;
    }

    let active = true;
    void Promise.resolve().then(() => {
      if (active) void fetchAuditLogs(1);
    });
    return () => {
      active = false;
    };
  }, [authLoading, user, isAuthorized, fetchAuditLogs]);

  const filteredRecords = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) {
      return records;
    }

    return records.filter((record) =>
      [
        record.action,
        record.entity_type,
        record.entity_id,
        record.user?.name,
        record.user?.email,
        getNewValue(record, 'email'),
        getNewValue(record, 'reason'),
      ]
        .filter(Boolean)
        .some((value) =>
          String(value).toLowerCase().includes(term),
        ),
    );
  }, [records, search]);

  // ==========================================
  // FILTER ACTIONS
  // ==========================================

  const resetFilters = () => {
    setAction('');
    setEntityType('');
    setUserId('');
    setStartDate('');
    setEndDate('');
    setSearch('');

    void fetchAuditLogs(1, {
      action: '',
      entityType: '',
      userId: '',
      startDate: '',
      endDate: '',
    });
  };

  const applyFilters = () => {
    void fetchAuditLogs(1);
  };

  const changePage = (page: number) => {
    if (
      page < 1 ||
      page > pagination.totalPages ||
      loading
    ) {
      return;
    }

    void fetchAuditLogs(page);
  };

  // ==========================================
  // ACCESS CONTROL
  // ==========================================

  if (authLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-2 text-xs font-medium text-[#758195]">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Verifying access...
        </div>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <ShieldCheck className="mx-auto mb-3 h-8 w-8 text-red-500" />

          <h2 className="text-sm font-bold text-[#17223a]">
            Access Restricted
          </h2>

          <p className="mt-1 text-xs text-[#758195]">
            You do not have permission to view Audit Logs.
          </p>
        </div>
      </div>
    );
  }

  // ==========================================
  // UI
  // ==========================================

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="min-w-0 flex-1">
        <Header
          eyebrow="Security & Administration"
          title="Audit Logs"
          subtitle={
            user.role === 'CEO'
              ? 'Monitor activities related to the selected module and page'
              : 'Monitor your own activities related to the selected module and page'
          }
        />

        <div className="mx-auto max-w-[1600px] space-y-5 p-3 sm:p-5 lg:p-7">

          {/* PAGE HEADING */}

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#173e48]" />

                <h2 className="text-base font-bold text-[#17223a]">
                  {sourceLabel} Activity
                </h2>
              </div>

              <p className="mt-1 text-xs text-[#758195]">
                {selectedModule === 'all'
                  ? user.role === 'CEO'
                    ? 'Review all user activities and system events.'
                    : 'Review your own activities and system events.'
                  : `Review ${sourceLabel} activities and events.`}
              </p>

              {selectedModule === 'accounting' && accountingTab && (
                <p className="mt-1 text-[10px] font-semibold text-[#176b4b]">
                  Accounting tab: {accountingTabLabels[accountingTab]}
                </p>
              )}
            </div>

            <button
              onClick={() => void fetchAuditLogs(pagination.page)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dfe5ed] bg-white px-3 py-2 text-xs font-semibold text-[#334155] shadow-sm transition hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>
          </div>

          {/* SUMMARY */}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Total Events
                </p>

                <Activity className="h-4 w-4 text-[#2769d7]" />
              </div>

              <p className="mt-2 text-2xl font-bold text-[#17223a]">
                {pagination.total.toLocaleString('en-IN')}
              </p>

              <p className="mt-1 text-[10px] text-[#8993a5]">
                {user.role === 'CEO'
                  ? 'Matching audit records'
                  : 'Your matching activity records'}
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Current Page
                </p>

                <CalendarDays className="h-4 w-4 text-[#1b9e76]" />
              </div>

              <p className="mt-2 text-2xl font-bold text-[#17223a]">
                {pagination.page}

                <span className="ml-1 text-sm font-medium text-[#8993a5]">
                  / {pagination.totalPages || 1}
                </span>
              </p>

              <p className="mt-1 text-[10px] text-[#8993a5]">
                Paginated results
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Records Per Page
                </p>

                <Clock className="h-4 w-4 text-[#d5ad78]" />
              </div>

              <select
                value={pagination.limit}
                onChange={(event) => {
                  const limit = Number(event.target.value);

                  setPagination((previous) => ({
                    ...previous,
                    limit,
                    page: 1,
                  }));

                  void fetchAuditLogs(1, { limit });
                }}
                className="mt-2 rounded-md border border-[#e8edf3] bg-white px-2 py-1.5 text-xs font-bold text-[#17223a] outline-none focus:border-[#2769d7]"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>

              <p className="mt-1 text-[10px] text-[#8993a5]">
                Entries displayed per page
              </p>
            </div>
          </div>

          {/* FILTERS */}

          <section className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-[#173e48]" />

                <h3 className="text-xs font-bold text-[#17223a]">
                  Filter Audit Records
                </h3>
              </div>

              <button
                onClick={resetFilters}
                className="flex items-center gap-1 text-[10px] font-semibold text-[#2769d7] hover:underline"
              >
                <X className="h-3 w-3" />
                Clear filters
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">

              {/* ACTION */}

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Action
                </label>

                <select
                  value={action}
                  onChange={(event) => setAction(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                >
                  <option value="">All Actions</option>

                  {actionGroups
                    .filter((group) => {
                      return group.actions.some(
                        (item) =>
                          availableActions.includes(item) &&
                          (selectedModule === 'all' ||
                            moduleActions[selectedModule].includes(item)),
                      );
                    })
                    .map((group) => {
                      const actions = group.actions.filter(
                        (item) =>
                          availableActions.includes(item) &&
                          (selectedModule === 'all' ||
                            moduleActions[selectedModule].includes(item)),
                      );

                      return (
                        <optgroup key={group.label} label={group.label}>
                          {actions.map((item) => (
                            <option
                              key={`${group.label}-${item}`}
                              value={item}
                            >
                              {item}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  {availableActions
                    .filter(
                      (item) =>
                        !actionGroups.some(
                          (group) =>
                            group.actions.includes(item) &&
                            (selectedModule === 'all' ||
                              moduleActions[selectedModule].includes(item)),
                        ),
                    )
                    .map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                </select>

                {!loading && availableActions.length === 0 && (
                  <p className="mt-1 text-[9px] text-[#8993a5]">
                    No actions available for this selection.
                  </p>
                )}
              </div>

              {/* ENTITY */}

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Entity Type
                </label>

                <select
                  value={entityType}
                  onChange={(event) => setEntityType(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                >
                  <option value="">All Entities</option>

                  {(selectedModule === 'all'
                    ? entityTypes
                    : allowedEntityTypes
                  ).map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                {usersError && (
                  <p role="alert" className="mt-1 text-[10px] text-red-600">
                    {usersError}
                  </p>
                )}
              </div>

              {/* USER */}

              {user.role === 'CEO' && (
                <div>
                  <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                    User
                  </label>

                  <select
                    value={userId}
                    onChange={(event) => setUserId(event.target.value)}
                    className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                  >
                    <option value="">All Users</option>

                    {users.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({getRoleLabel(item.role)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* START DATE */}

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Start Date
                </label>

                <input
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(event) => setStartDate(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>

              {/* END DATE */}

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  End Date
                </label>

                <input
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(event) => setEndDate(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8993a5]" />

                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search current page by action, entity or user..."
                  className="w-full rounded-lg border border-[#e8edf3] py-2 pl-9 pr-3 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>

              <button
                onClick={applyFilters}
                disabled={loading}
                className="rounded-lg bg-[#173e48] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#245762] disabled:opacity-50"
              >
                Apply Filters
              </button>
            </div>
          </section>

          {/* AUDIT TABLE */}

          <section className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#edf0f4] px-4 py-3">
              <div>
                <h3 className="text-xs font-bold text-[#17223a]">
                  Audit Activity
                </h3>

                <p className="mt-0.5 text-[10px] text-[#8993a5]">
                  Latest system events first
                </p>
              </div>

              <span className="rounded-full bg-[#edf6f4] px-2.5 py-1 text-[10px] font-semibold text-[#173e48]">
                {filteredRecords.length} records shown
              </span>
            </div>

            {error && (
              <div className="m-4 rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">
                {error}

                <button
                  onClick={() => void fetchAuditLogs(pagination.page)}
                  className="ml-2 font-bold underline"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left">
                <thead className="bg-[#f8fafc]">
                  <tr className="border-b border-[#edf0f4]">
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                      Date & Time
                    </th>

                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                      User
                    </th>

                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                      Action
                    </th>

                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                      Entity
                    </th>

                    <th className="px-4 py-3 text-right text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                      Details
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#edf0f4]">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-12 text-center text-xs text-[#8993a5]"
                      >
                        <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin" />
                        Loading audit records...
                      </td>
                    </tr>
                  ) : filteredRecords.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-12 text-center text-xs text-[#8993a5]"
                      >
                        No audit records found.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((record) => {
                      const failedLoginEmail = record.action === 'LOGIN_FAILED'
                        ? getNewValue(record, 'email')
                        : null;
                      const failedLoginReason = record.action === 'LOGIN_FAILED'
                        ? getNewValue(record, 'reason')
                        : null;

                      return (
                        <tr key={record.id} className="transition hover:bg-[#fafbfd]">
                          <td className="whitespace-nowrap px-4 py-3 text-[10px] font-medium text-[#526078]">
                            {formatAuditDate(record.created_at)}
                          </td>

                          <td className="px-4 py-3">
                            <p className="text-xs font-semibold text-[#17223a]">
                              {record.user?.name || 'Unknown User'}
                            </p>

                            <p className="mt-0.5 text-[10px] text-[#8993a5]">
                              {failedLoginEmail || record.user?.email || 'No user account'}
                            </p>

                            {(record.user?.role || getNewValue(record, 'user_role')) && (
                              <p className="mt-0.5 text-[9px] font-semibold uppercase text-[#758195]">
                                {record.user?.role || getNewValue(record, 'user_role')}
                              </p>
                            )}

                            {failedLoginReason && (
                              <p className="mt-1 text-[9px] font-semibold text-red-600">
                                {failedLoginReason}
                              </p>
                            )}
                          </td>

                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-md border px-2 py-1 text-[9px] font-bold ${getActionStyle(record.action)}`}
                            >
                              {record.action}
                            </span>
                          </td>

                          <td className="px-4 py-3">
                            <p className="text-xs font-semibold text-[#526078]">
                              {record.entity_type}
                            </p>

                            <p className="mt-0.5 max-w-[150px] truncate text-[9px] text-[#8993a5]">
                              {record.entity_id || '—'}
                            </p>
                          </td>

                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => setSelectedRecord(record)}
                              title="View audit details"
                              className="inline-flex items-center gap-1 rounded-md border border-[#dfe5ed] px-2.5 py-1.5 text-[10px] font-semibold text-[#2769d7] hover:bg-blue-50"
                            >
                              <Eye className="h-3 w-3" />
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* PAGINATION */}

            <div className="flex flex-col items-center justify-between gap-3 border-t border-[#edf0f4] px-4 py-3 sm:flex-row">
              <p className="text-[10px] text-[#758195]">
                Page {pagination.page} of {pagination.totalPages || 1}
                {' · '}
                {pagination.total} total records
              </p>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => changePage(pagination.page - 1)}
                  disabled={loading || pagination.page <= 1}
                  className="flex items-center gap-1 rounded-md border border-[#dfe5ed] px-3 py-2 text-[10px] font-semibold text-[#526078] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3 w-3" />
                  Previous
                </button>

                <button
                  onClick={() => changePage(pagination.page + 1)}
                  disabled={
                    loading ||
                    pagination.page >= pagination.totalPages
                  }
                  className="flex items-center gap-1 rounded-md border border-[#dfe5ed] px-3 py-2 text-[10px] font-semibold text-[#526078] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* AUDIT DETAIL MODAL */}

      {selectedRecord && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3 backdrop-blur-sm"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-detail-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            {/* MODAL HEADER */}

            <div className="sticky top-0 flex items-center justify-between border-b border-[#edf0f4] bg-white px-5 py-4">
              <div>
                <h3
                  id="audit-detail-title"
                  className="text-sm font-bold text-[#17223a]"
                >
                  Audit Record Details
                </h3>

                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <p className="text-[10px] text-[#8993a5]">
                    Complete event information
                  </p>

                  <span className="text-[10px] text-[#c0c7d2]">|</span>

                  {/* <p className="text-[10px] font-semibold text-[#526078]">
                    User: {selectedRecord.user?.name || 'Unknown User'}
                  </p> */}

                  {selectedRecord.user?.role && (
                    <span className="rounded-md bg-[#edf6f4] px-2 py-0.5 text-[9px] font-bold text-[#173e48]">
                      {selectedRecord.user.role === 'CEO'
                        ? 'CEO Administrator'
                        : getRoleLabel(selectedRecord.user.role)}
                    </span>
                  )}
                </div>
              </div>

              <button
                onClick={() => setSelectedRecord(null)}
                aria-label="Close details"
                className="rounded-lg p-2 text-[#758195] hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {selectedRecord.action === 'LOGIN_FAILED' && (
                <section className="rounded-lg border border-red-100 bg-red-50 p-4">
                  <h4 className="text-xs font-bold text-red-800">
                    Failed Login Details
                  </h4>

                  <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">
                        Attempted Email
                      </dt>

                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {getNewValue(selectedRecord, 'email') || 'Not recorded'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">
                        Failure Reason
                      </dt>

                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {getNewValue(selectedRecord, 'reason') || 'Not recorded'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">
                        IP Address
                      </dt>

                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {selectedRecord.ip_address || 'Not recorded'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">
                        Date & Time
                      </dt>

                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {formatDate(selectedRecord.created_at)}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}

              {/* ACTION, ENTITY TYPE AND USER */}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    Action
                  </p>

                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.action}
                  </p>
                </div>

                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    Entity Type
                  </p>

                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.entity_type}
                  </p>

                  {(() => {
                    const entityCode = getEntityCode(selectedRecord);

                    if (!entityCode) return null;

                    return (
                      <div className="mt-2 border-t border-[#e8edf3] pt-2">
                        <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                          {entityCode.label}
                        </p>

                        <p className="mt-1 break-all text-xs font-bold text-[#173e48]">
                          {entityCode.value}
                        </p>
                      </div>
                    );
                  })()}
                </div>

                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    User
                  </p>

                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {getNewValue(selectedRecord, 'user_name') ||
                      selectedRecord.user?.name ||
                      'Unknown User'}
                  </p>

                  <p className="text-[10px] text-[#758195]">
                    {getNewValue(selectedRecord, 'user_role') ||
                      selectedRecord.user?.role ||
                      'Role unavailable'}
                  </p>
                  <p className="text-[10px] text-[#758195]">
                    {selectedRecord.user?.email || '—'}
                  </p>
                </div>
              </div>

              {selectedRecord.entity_type === 'EMPLOYEE_PAYROLL' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[#edf0f4] p-3">
                    <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                      Payroll Period
                    </p>
                    <p className="mt-1 text-xs font-semibold text-[#17223a]">
                      {getNewValue(selectedRecord, 'payroll_period') || '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#edf0f4] p-3">
                    <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                      Payroll Reference Number
                    </p>
                    <p className="mt-1 break-all text-xs font-semibold text-[#17223a]">
                      {getNewValue(selectedRecord, 'payroll_reference_number') ||
                        selectedRecord.entity_id ||
                        '—'}
                    </p>
                  </div>
                </div>
              )}

              {/* DATE & TIME, RECORD ID AND ENTITY ID - SAME ROW */}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0 rounded-lg border border-[#edf0f4] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    Date & Time
                  </p>

                  <p className="mt-1 break-words text-xs text-[#526078]">
                    {formatAuditDate(selectedRecord.created_at)}
                  </p>
                </div>

                <div className="min-w-0 rounded-lg border border-[#edf0f4] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    Record ID
                  </p>

                  <p className="mt-1 break-all font-mono text-[10px] text-[#526078]">
                    {selectedRecord.id}
                  </p>
                </div>

                <div className="min-w-0 rounded-lg border border-[#edf0f4] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">
                    Entity ID
                  </p>

                  <p className="mt-1 break-all font-mono text-[10px] text-[#526078]">
                    {selectedRecord.entity_id || '—'}
                  </p>
                </div>
              </div>

              {/* PREVIOUS VALUES AND NEW VALUES */}

              {(['old_values', 'new_values'] as const).map((key) => {
                const values = selectedRecord[key];

                // Hide the id field from the values display.
                const displayEntries = Object.entries(values || {}).filter(
                  ([field]) => field.toLowerCase() !== 'id',
                );

                return (
                  <div key={key}>
                    <p className="mb-2 text-[10px] font-bold uppercase text-[#8993a5]">
                      {key === 'old_values'
                        ? 'Previous Values'
                        : 'New Values'}
                    </p>

                    {displayEntries.length === 0 ? (
                      <div className="rounded-lg border border-[#edf0f4] bg-[#f8fafc] p-3 text-xs text-[#8993a5]">
                        No data recorded
                      </div>
                    ) : (
                      <div className="overflow-hidden rounded-lg border border-[#edf0f4]">
                        <div className="grid grid-cols-1 divide-y divide-[#edf0f4] sm:grid-cols-2 sm:divide-y-0">
                          {displayEntries.map(([field, value], index) => (
                            <div
                              key={field}
                              className={`min-w-0 p-3 ${
                                index % 2 === 0
                                  ? 'bg-white'
                                  : 'bg-[#f8fafc]'
                              }`}
                            >
                              <p className="text-[9px] font-bold uppercase tracking-wide text-[#8993a5]">
                                {formatAuditLabel(field)}
                              </p>

                              <p className="mt-1 break-all text-xs font-semibold text-[#17223a]">
                                {formatAuditValue(value)}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* IP address is hidden for UPDATE and VIEW actions */}
              {/* {!['UPDATE', 'VIEW'].includes(selectedRecord.action) && (
                <div>
                  <p className="mb-1 text-[10px] font-bold uppercase text-[#8993a5]">
                    IP Address
                  </p>

                  <p className="rounded-lg border border-[#edf0f4] p-3 text-xs text-[#526078]">
                    {selectedRecord.ip_address || '—'}
                  </p>
                </div>
              )} */}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
