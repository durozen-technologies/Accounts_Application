'use client';

import React, { useEffect, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate } from '../../lib/format';
import type { jsPDF as JsPdfType } from 'jspdf';
import type { UserOptions as AutoTableUserOptions } from 'jspdf-autotable';
import api, { getApiErrorMessage } from '../../lib/api';
import {
  Users,
  Play,
  FileText,
  Send,
  Eye,
  PlusCircle,
  Pencil,
  X,
  CreditCard,
  Printer,
} from 'lucide-react';

type EmployeeEditRecord = {
  id: string;
  name: string;
  department: string;
  designation: string;
  joining_date: string | Date;
  basic_salary: number | string;
  hra: number | string;
  allowances: number | string;
};

type EmployeeStatusRecord = Pick<EmployeeEditRecord, 'id' | 'name'> & {
  status: 'ACTIVE' | 'INACTIVE' | 'TERMINATED';
};

type EmployeeDetailsRecord = {
  employee_code: string | null;
  name: string;
  department: string;
  designation: string;
  joining_date: string | Date | null;
  status: 'ACTIVE' | 'INACTIVE' | 'TERMINATED';
  basic_salary: number | string | null;
  hra: number | string | null;
  allowances: number | string | null;
};

type EmployeeUpdateError = {
  response?: {
    data?: {
      error?: {
        message?: string | string[];
      };
    };
  };
};

type PayslipEmployee = {
  employee_code?: string | null;
  name?: string | null;
  department?: string | null;
  designation?: string | null;
};

type PayslipItem = {
  employee?: PayslipEmployee | null;
  month?: number | string | null;
  year?: number | string | null;
  basic?: number | string | null;
  hra?: number | string | null;
  allowances?: number | string | null;
  gross?: number | string | null;
  pf?: number | string | null;
  tds?: number | string | null;
  total_deductions?: number | string | null;
  net_pay?: number | string | null;
  status?: string | null;
};

type PayslipsResponse = {
  run?: {
    id?: string;
    payroll_month?: number | string | null;
    payroll_year?: number | string | null;
    status?: string | null;
    total_gross?: number | string | null;
    total_deductions?: number | string | null;
    total_net_pay?: number | string | null;
  } | null;
  company?: Record<string, unknown> | null;
  payslips?: PayslipItem[];
};

const isPayslipsResponse = (value: unknown): value is PayslipsResponse => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Array.isArray(record.payslips);
};

const escapeHtml = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isEmployeeDetailsRecord = (
  value: unknown,
): value is EmployeeDetailsRecord => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  const isAmount = (amount: unknown) =>
    amount === null ||
    (typeof amount === 'number' && Number.isFinite(amount)) ||
    (typeof amount === 'string' &&
      amount.trim() !== '' &&
      Number.isFinite(Number(amount)));

  return (
    (typeof record.employee_code === 'string' ||
      record.employee_code === null) &&
    typeof record.name === 'string' &&
    typeof record.department === 'string' &&
    typeof record.designation === 'string' &&
    (typeof record.joining_date === 'string' ||
      record.joining_date instanceof Date ||
      record.joining_date === null) &&
    (record.status === 'ACTIVE' ||
      record.status === 'INACTIVE' ||
      record.status === 'TERMINATED') &&
    isAmount(record.basic_salary) &&
    isAmount(record.hra) &&
    isAmount(record.allowances)
  );
};

type PdfDocument = JsPdfType & {
  lastAutoTable?: { finalY: number };
};
type JsPdfConstructor = new (options?: {
  orientation?: 'portrait' | 'landscape' | 'p' | 'l';
  unit?: 'pt' | 'px' | 'in' | 'mm' | 'cm' | 'ex' | 'em' | 'pc';
  format?: string | number[];
}) => PdfDocument;
type AutoTableFn = (doc: PdfDocument, options: AutoTableUserOptions) => void;

interface PayrollRunItem {
  id: string;
  payroll_run_id: string;
  basic: number | string;
  hra: number | string;
  allowances: number | string;
  gross_earnings: number | string;
  pf_deduction: number | string;
  net_pay: number | string;
  payment_status: string;
  employee?: {
    id?: string;
    name?: string;
    employee_code?: string;
    bank_name?: string | null;
    bank_account_number?: string | null;
  } | null;
}

interface PayrollRunRecord {
  id: string;
  payroll_month: number;
  payroll_year: number;
  total_gross: number | string;
  total_deductions: number | string;
  total_net_pay: number | string;
  status: string;
  items?: PayrollRunItem[];
}

interface PayrollEmployeeRecord {
  id: string;
  employee_code?: string;
  name: string;
  department: string;
  designation: string;
  joining_date: string | Date;
  status: 'ACTIVE' | 'INACTIVE' | 'TERMINATED';
  basic_salary: number | string;
  hra: number | string;
  allowances: number | string;
}

interface PayrollBankAccount {
  id: string;
  account_name: string;
  account_type?: string;
  current_balance?: number | string;
}

export default function PayrollPage() {
  const [payrollRuns, setPayrollRuns] = useState<PayrollRunRecord[]>([]);
  const [employees, setEmployees] = useState<PayrollEmployeeRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PayrollBankAccount[]>([]);
  const [, setLoading] = useState(true);
  const [selectedRun, setSelectedRun] = useState<PayrollRunRecord | null>(null);
  const [selectedEmployee, setSelectedEmployee] =
    useState<EmployeeEditRecord | null>(null);
  const [employeeDetails, setEmployeeDetails] =
    useState<EmployeeDetailsRecord | null>(null);
  const [employeeDetailsLoadingId, setEmployeeDetailsLoadingId] = useState<
    string | null
  >(null);
  const [employeeDetailsError, setEmployeeDetailsError] = useState<
    string | null
  >(null);
  const [isEmployeeDetailsModalOpen, setIsEmployeeDetailsModalOpen] =
    useState(false);
  const [isPayslipsModalOpen, setIsPayslipsModalOpen] = useState(false);
  const [payslipsLoadingRunId, setPayslipsLoadingRunId] = useState<string | null>(null);
  const [payslipsError, setPayslipsError] = useState<string | null>(null);
  const [payslipsData, setPayslipsData] = useState<PayslipsResponse | null>(null);
  const [payslipsRunLabel, setPayslipsRunLabel] = useState<string>('');
  const [selectedPayslipItem, setSelectedPayslipItem] = useState<PayslipItem | null>(null);
  const [payslipPdfLoadingKey, setPayslipPdfLoadingKey] = useState<string | null>(null);
  const [isUpdatingEmployee, setIsUpdatingEmployee] = useState(false);
  const [updatingEmployeeStatusId, setUpdatingEmployeeStatusId] = useState<
    string | null
  >(null);
  const [editEmployeeForm, setEditEmployeeForm] = useState({
    name: '',
    department: '',
    designation: '',
    joining_date: '',
    basic_salary: '',
    hra: '',
    allowances: '',
  });

  // New employee modal
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empDept, setEmpDept] = useState('Engineering');
  const [empDesignation, setEmpDesignation] = useState('Software Engineer');
  const [basicSalary, setBasicSalary] = useState('50000');
  const [hra, setHra] = useState('20000');
  const [allowances, setAllowances] = useState('10000');

  // Disburse salary modal
  const [payingItem, setPayingItem] = useState<PayrollRunItem | null>(null);
  const [disburseAccountId, setDisburseAccountId] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [runRes, empRes, bankRes] = await Promise.all([
        api.get('/payroll'),
        api.get('/employees'),
        api.get('/cash-bank/accounts'),
      ]);
      setPayrollRuns(runRes.data?.data || []);
      setEmployees(empRes.data?.data || []);
      const banks = bankRes.data?.data || [];
      setBankAccounts(banks);
      if (banks.length > 0) setDisburseAccountId(banks[0].id);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, []);

  const handleCalculatePayroll = async () => {
    const month = new Date().getMonth() + 1;
    const year = new Date().getFullYear();
    if (!confirm(`Calculate payroll for Month ${month} / ${year}?`)) return;

    try {
      await api.post('/payroll/calculate', { month, year });
      alert('Payroll calculated successfully!');
      loadData();
    } catch (err: unknown) {
      alert(getApiErrorMessage(err, 'Failed to calculate payroll'));
    }
  };

  const handlePostPayroll = async (runId: string) => {
    if (!confirm('Approve and post payroll journal entry to General Ledger?')) return;
    try {
      await api.post(`/payroll/${runId}/post`);
      alert('Payroll journal posted to ledger! Salary liability created.');
      loadData();
      if (selectedRun && selectedRun.id === runId) {
        const updated = await api.get(`/payroll/${runId}`);
        setSelectedRun(updated.data?.data || null);
      }
    } catch (err: unknown) {
      alert(getApiErrorMessage(err, 'Failed to post payroll'));
    }
  };

  const handleDisburseSalary = async () => {
    if (!payingItem || !disburseAccountId) return;
    try {
      await api.post(`/payroll/${payingItem.payroll_run_id}/payments`, {
        item_id: payingItem.id,
        bank_account_id: disburseAccountId,
        payment_mode: 'BANK_TRANSFER',
      });
      alert('Salary payment disbursed and debited from bank account!');
      setPayingItem(null);
      loadData();
      if (selectedRun) {
        const updated = await api.get(`/payroll/${selectedRun.id}`);
        setSelectedRun(updated.data?.data || null);
      }
    } catch (err: unknown) {
      alert(getApiErrorMessage(err, 'Failed to disburse salary'));
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/employees', {
        name: empName,
        department: empDept,
        designation: empDesignation,
        basic_salary: Number(basicSalary),
        hra: Number(hra),
        allowances: Number(allowances),
        joining_date: new Date(),
      });
      alert('Employee created successfully!');
      setShowEmpModal(false);
      setEmpName('');
      loadData();
    } catch (err: unknown) {
      alert(getApiErrorMessage(err, 'Failed to create employee'));
    }
  };

  const handleOpenEditEmployee = (employee: EmployeeEditRecord) => {
    setEditEmployeeForm({
      name: employee.name ?? '',
      department: employee.department ?? '',
      designation: employee.designation ?? '',
      joining_date: employee.joining_date
        ? String(employee.joining_date).slice(0, 10)
        : '',
      basic_salary: String(employee.basic_salary ?? ''),
      hra: String(employee.hra ?? ''),
      allowances: String(employee.allowances ?? ''),
    });
    setSelectedEmployee(employee);
  };

  const handleViewEmployeeDetails = async (employeeId: string) => {
    if (employeeDetailsLoadingId) return;

    setIsEmployeeDetailsModalOpen(true);
    setEmployeeDetails(null);
    setEmployeeDetailsError(null);
    setEmployeeDetailsLoadingId(employeeId);

    try {
      const response = await api.get(`/employees/${employeeId}`);
      const details: unknown = response.data?.data;
      if (!isEmployeeDetailsRecord(details)) {
        throw new Error('Employee details response was invalid.');
      }
      setEmployeeDetails(details);
    } catch (error: unknown) {
      console.error(error);
      const message = (error as EmployeeUpdateError).response?.data?.error
        ?.message;
      setEmployeeDetailsError(
        (Array.isArray(message) ? message.join(', ') : message) ||
          'Employee details could not be loaded. Please try again.',
      );
    } finally {
      setEmployeeDetailsLoadingId(null);
    }
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee || isUpdatingEmployee) return;

    setIsUpdatingEmployee(true);
    try {
      await api.put(`/employees/${selectedEmployee.id}`, {
        name: editEmployeeForm.name,
        department: editEmployeeForm.department,
        designation: editEmployeeForm.designation,
        joining_date: editEmployeeForm.joining_date,
        basic_salary: Number(editEmployeeForm.basic_salary),
        hra: Number(editEmployeeForm.hra),
        allowances: Number(editEmployeeForm.allowances),
      });
      alert('Employee updated successfully!');
      setSelectedEmployee(null);
      await loadData();
    } catch (err: unknown) {
      const message = (err as EmployeeUpdateError).response?.data?.error?.message;
      alert(
        (Array.isArray(message) ? message.join(', ') : message) ||
          'Failed to update employee',
      );
    } finally {
      setIsUpdatingEmployee(false);
    }
  };

  const handleEmployeeStatusChange = async (
    employee: EmployeeStatusRecord,
  ) => {
    if (employee.status !== 'ACTIVE' && employee.status !== 'INACTIVE') return;

    const nextStatus = employee.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const action = nextStatus === 'INACTIVE' ? 'deactivate' : 'reactivate';
    const confirmation =
      nextStatus === 'INACTIVE'
        ? `Deactivate ${employee.name}? They will be excluded from future payroll calculations. Existing payroll records will be preserved.`
        : `Reactivate ${employee.name}? They may be included in future payroll calculations. Existing payroll records will be preserved.`;

    if (!confirm(confirmation)) return;

    setUpdatingEmployeeStatusId(employee.id);
    try {
      await api.put(`/employees/${employee.id}`, { status: nextStatus });
      alert(
        `Employee ${nextStatus === 'INACTIVE' ? 'deactivated' : 'reactivated'} successfully!`,
      );
      await loadData();
    } catch (err: unknown) {
      const message = (err as EmployeeUpdateError).response?.data?.error?.message;
      alert(
        (Array.isArray(message) ? message.join(', ') : message) ||
          `Failed to ${action} employee`,
      );
    } finally {
      setUpdatingEmployeeStatusId(null);
    }
  };


  const getCompanyName = (company: Record<string, unknown> | null | undefined) =>
    String(
      company?.legal_name ?? company?.name ?? company?.company_name ?? '',
    ).trim();

  const getCompanyAddress = (company: Record<string, unknown> | null | undefined) =>
    [company?.address, company?.city, company?.state, company?.pincode]
      .filter((value) => value !== null && value !== undefined && String(value).trim() !== '')
      .map((value) => String(value))
      .join(', ');

  const getPayslipPeriod = (run: PayslipsResponse['run'], item?: PayslipItem | null) => {
    const month = item?.month ?? run?.payroll_month ?? '-';
    const year = item?.year ?? run?.payroll_year ?? '-';
    return `${month} / ${year}`;
  };

  const toAmount = (value: unknown) => {
    const num = Number(value ?? 0);
    return Number.isFinite(num) ? num : 0;
  };

  const formatPdfAmount = (value: unknown) => {
    const num = toAmount(value);
    return `Rs. ${num.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const getPayslipKey = (item: PayslipItem, index: number) => {
    const code = item.employee?.employee_code ?? item.employee?.name ?? 'employee';
    return `${code}-${index}`;
  };

  const handleViewPayslips = async (run: PayrollRunRecord) => {
    if (!run?.id || payslipsLoadingRunId) return;

    const label = `Month ${run.payroll_month ?? '-'} / ${run.payroll_year ?? '-'}`;
    setPayslipsRunLabel(label);
    setIsPayslipsModalOpen(true);
    setPayslipsData(null);
    setPayslipsError(null);
    setSelectedPayslipItem(null);
    setPayslipsLoadingRunId(run.id);

    try {
      const response = await api.get(`/payroll/${run.id}/payslips`);
      const data: unknown = response.data?.data;
      if (!isPayslipsResponse(data)) {
        throw new Error(
          'Payslip information is incomplete or unavailable for a safe display.',
        );
      }
      setPayslipsData(data);
    } catch (err: unknown) {
      console.error(err);
      const message = (err as EmployeeUpdateError).response?.data?.error
        ?.message;
      const fallback =
        err instanceof Error && err.message
          ? err.message
          : 'Payslips could not be loaded. Please try again.';
      setPayslipsError(
        (Array.isArray(message) ? message.join(', ') : message) || fallback,
      );
    } finally {
      setPayslipsLoadingRunId(null);
    }
  };

  const openPrintWindow = (title: string, bodyHtml: string) => {
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      @page { size: A4 portrait; margin: 12mm; }
      body { font-family: Arial, sans-serif; color: #17223a; margin: 0; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      h2 { font-size: 14px; margin: 0 0 8px; }
      p { margin: 2px 0; font-size: 12px; color: #4b5563; }
      .meta { margin: 10px 0 14px; font-size: 12px; color: #17223a; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; margin: 10px 0 14px; }
      .box { border: 1px solid #d8dee8; border-radius: 8px; padding: 10px; break-inside: avoid; }
      table { width: 100%; border-collapse: collapse; font-size: 11px; }
      th, td { border: 1px solid #d8dee8; padding: 6px 8px; text-align: left; vertical-align: top; }
      th { background: #f6f8fb; }
      .num { text-align: right; }
      .section { margin-top: 14px; break-inside: avoid; }
      .total-row td { font-weight: 700; background: #f6f8fb; }
      .page-break { page-break-after: always; break-after: page; }
      .muted { color: #6b7280; font-size: 11px; margin-top: 10px; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; page-break-inside: avoid; }
    </style>
  </head>
  <body>${bodyHtml}</body>
</html>`;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('Unable to open the print window. Please allow pop-ups and try again.');
      return;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 250);
  };

  const buildIndividualPayslipHtml = (item: PayslipItem) => {
    const run = payslipsData?.run ?? {};
    const company = (payslipsData?.company ?? {}) as Record<string, unknown>;
    const employee = item.employee ?? {};
    const companyName = getCompanyName(company);
    const companyAddress = getCompanyAddress(company);
    const period = getPayslipPeriod(run, item);
    const earnings = [
      ['Basic', item.basic],
      ['HRA', item.hra],
      ['Allowances', item.allowances],
      ['Gross Earnings', item.gross],
    ];
    const deductions = [
      ['PF', item.pf],
      ['TDS', item.tds],
      ['Total Deductions', item.total_deductions],
    ];
    return `
      <h1>Payslip</h1>
      <p><strong>${escapeHtml(companyName)}</strong></p>
      ${companyAddress ? `<p>${escapeHtml(companyAddress)}</p>` : ''}
      <div class="meta">
        <div><strong>Payroll Period:</strong> ${escapeHtml(period)}</div>
        <div><strong>Run Status:</strong> ${escapeHtml(run.status ?? '-')}</div>
      </div>
      <div class="grid">
        <div class="box">
          <h2>Employee Details</h2>
          <p><strong>Employee Code:</strong> ${escapeHtml(employee.employee_code ?? '-')}</p>
          <p><strong>Name:</strong> ${escapeHtml(employee.name ?? '-')}</p>
          <p><strong>Department:</strong> ${escapeHtml(employee.department ?? '-')}</p>
          <p><strong>Designation:</strong> ${escapeHtml(employee.designation ?? '-')}</p>
        </div>
        <div class="box">
          <h2>Payment Summary</h2>
          <p><strong>Payment Status:</strong> ${escapeHtml(item.status ?? '-')}</p>
          <p><strong>Net Pay:</strong> ${escapeHtml(formatINR(item.net_pay ?? 0))}</p>
        </div>
      </div>
      <div class="section">
        <h2>Earnings</h2>
        <table>
          <thead><tr><th>Component</th><th class="num">Amount</th></tr></thead>
          <tbody>${earnings.map(([label, value], i) => `<tr class="${i === earnings.length - 1 ? 'total-row' : ''}"><td>${escapeHtml(label as string)}</td><td class="num">${escapeHtml(formatINR(value ?? 0))}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="section">
        <h2>Deductions</h2>
        <table>
          <thead><tr><th>Component</th><th class="num">Amount</th></tr></thead>
          <tbody>${deductions.map(([label, value], i) => `<tr class="${i === deductions.length - 1 ? 'total-row' : ''}"><td>${escapeHtml(label as string)}</td><td class="num">${escapeHtml(formatINR(value ?? 0))}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="section">
        <table>
          <tbody><tr class="total-row"><td>Net Pay</td><td class="num">${escapeHtml(formatINR(item.net_pay ?? 0))}</td></tr></tbody>
        </table>
      </div>
      <p class="muted">This payslip excludes sensitive employee identity and bank details.</p>`;
  };

  const handlePrintIndividualPayslip = (item: PayslipItem) => {
    if (!payslipsData) return;
    const employee = item.employee ?? {};
    const period = getPayslipPeriod(payslipsData.run, item);
    openPrintWindow(
      `Payslip - ${employee.employee_code || employee.name || 'Employee'} - ${period}`,
      buildIndividualPayslipHtml(item),
    );
  };

  const handlePrintAllPayslips = () => {
    if (!payslipsData || !Array.isArray(payslipsData.payslips)) return;
    const run = payslipsData.run ?? {};
    const company = (payslipsData.company ?? {}) as Record<string, unknown>;
    const companyName = getCompanyName(company);
    const companyAddress = getCompanyAddress(company);
    const period = getPayslipPeriod(run);
    const payslips = payslipsData.payslips;

    const rows = payslips
      .map((item) => {
        const employee = item.employee ?? {};
        return `<tr>
          <td>${escapeHtml(employee.employee_code ?? '-')}</td>
          <td>${escapeHtml(employee.name ?? '-')}</td>
          <td>${escapeHtml(employee.department ?? '-')}</td>
          <td>${escapeHtml(employee.designation ?? '-')}</td>
          <td class="num">${escapeHtml(formatINR(item.basic ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.hra ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.allowances ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.gross ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.pf ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.tds ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.total_deductions ?? 0))}</td>
          <td class="num">${escapeHtml(formatINR(item.net_pay ?? 0))}</td>
          <td>${escapeHtml(item.status ?? '-')}</td>
        </tr>`;
      })
      .join('');

    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Payslips - ${escapeHtml(period)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: Arial, sans-serif; color: #17223a; margin: 0; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      p { margin: 2px 0; font-size: 12px; color: #4b5563; }
      .meta { margin: 10px 0 14px; font-size: 12px; color: #17223a; }
      table { width: 100%; border-collapse: collapse; font-size: 10px; table-layout: fixed; }
      th, td { border: 1px solid #d8dee8; padding: 5px 6px; text-align: left; vertical-align: top; word-wrap: break-word; }
      th { background: #f6f8fb; }
      .num { text-align: right; white-space: nowrap; }
      .empty { padding: 24px; text-align: center; color: #6b7280; border: 1px solid #d8dee8; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; page-break-inside: avoid; }
    </style>
  </head>
  <body>
    <h1>Payslips</h1>
    <p><strong>${escapeHtml(companyName)}</strong></p>
    ${companyAddress ? `<p>${escapeHtml(companyAddress)}</p>` : ''}
    <div class="meta">
      <div><strong>Payroll Period:</strong> ${escapeHtml(period)}</div>
      <div><strong>Run Status:</strong> ${escapeHtml(run.status ?? '-')}</div>
      <div><strong>Employees:</strong> ${escapeHtml(String(payslips.length))}</div>
    </div>
    ${payslips.length === 0 ? '<div class="empty">No payslips are available for this payroll run.</div>' : `<table>
      <thead>
        <tr>
          <th style="width:10%">Employee Code</th><th style="width:12%">Name</th><th style="width:10%">Department</th><th style="width:10%">Designation</th>
          <th style="width:7%" class="num">Basic</th><th style="width:7%" class="num">HRA</th><th style="width:7%" class="num">Allowances</th><th style="width:7%" class="num">Gross</th>
          <th style="width:6%" class="num">PF</th><th style="width:6%" class="num">TDS</th><th style="width:8%" class="num">Total Ded.</th><th style="width:7%" class="num">Net Pay</th><th style="width:6%">Status</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`}
  </body>
</html>`;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('Unable to open the print window. Please allow pop-ups and try again.');
      return;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 250);
  };

  const loadPdfLibs = async () => {
    const jsPdfModule = (await import('jspdf')) as {
      jsPDF?: JsPdfConstructor;
      default?: JsPdfConstructor;
    };
    const JsPdfCtor = jsPdfModule.jsPDF ?? jsPdfModule.default;
    const autoTableModule = (await import('jspdf-autotable')) as {
      default?: AutoTableFn;
      autoTable?: AutoTableFn;
    };
    const autoTableFn = autoTableModule.default ?? autoTableModule.autoTable;
    if (!JsPdfCtor || !autoTableFn) {
      throw new Error('PDF libraries could not be loaded.');
    }
    return { JsPdfCtor, autoTableFn };
  };

  const addPdfHeader = (
    doc: PdfDocument,
    companyName: string,
    companyAddress: string,
    title: string,
    metaLines: string[],
  ) => {
    const pageWidth = doc.internal.pageSize.getWidth();
    let y = 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(companyName || 'Payslip', 14, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    if (companyAddress) {
      const addr = doc.splitTextToSize(companyAddress, pageWidth - 28);
      doc.text(addr, 14, y);
      y += addr.length * 4.5;
    }
    y += 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(title, 14, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    metaLines.forEach((line) => {
      doc.text(line, 14, y);
      y += 4.5;
    });
    return y + 2;
  };

  const handleDownloadIndividualPayslipPdf = async (item: PayslipItem, index: number) => {
    if (!payslipsData) return;
    const key = `single-${getPayslipKey(item, index)}`;
    setPayslipPdfLoadingKey(key);
    try {
      const { JsPdfCtor, autoTableFn } = await loadPdfLibs();
      const doc = new JsPdfCtor({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const run = payslipsData.run ?? {};
      const company = (payslipsData.company ?? {}) as Record<string, unknown>;
      const employee = item.employee ?? {};
      const companyName = getCompanyName(company);
      const companyAddress = getCompanyAddress(company);
      const period = getPayslipPeriod(run, item);
      let y = addPdfHeader(doc, companyName, companyAddress, 'Employee Payslip', [
        `Payroll Period: ${period}`,
        `Run Status: ${run.status ?? '-'}`,
        `Generated: ${new Date().toLocaleString()}`,
      ]);

      autoTableFn(doc, {
        startY: y,
        head: [['Employee Details', 'Value']],
        body: [
          ['Employee Code', String(employee.employee_code ?? '-')],
          ['Name', String(employee.name ?? '-')],
          ['Department', String(employee.department ?? '-')],
          ['Designation', String(employee.designation ?? '-')],
          ['Payment Status', String(item.status ?? '-')],
        ],
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' },
        headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58] },
        columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 'auto' } },
        margin: { left: 14, right: 14 },
        pageBreak: 'avoid',
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      autoTableFn(doc, {
        startY: y,
        head: [['Earnings', 'Amount']],
        body: [
          ['Basic', formatPdfAmount(item.basic)],
          ['HRA', formatPdfAmount(item.hra)],
          ['Allowances', formatPdfAmount(item.allowances)],
          ['Gross Earnings', formatPdfAmount(item.gross)],
        ],
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.5 },
        headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58] },
        columnStyles: { 1: { halign: 'right', cellWidth: 45 } },
        margin: { left: 14, right: 14 },
        pageBreak: 'avoid',
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      autoTableFn(doc, {
        startY: y,
        head: [['Deductions', 'Amount']],
        body: [
          ['PF', formatPdfAmount(item.pf)],
          ['TDS', formatPdfAmount(item.tds)],
          ['Total Deductions', formatPdfAmount(item.total_deductions)],
        ],
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.5 },
        headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58] },
        columnStyles: { 1: { halign: 'right', cellWidth: 45 } },
        margin: { left: 14, right: 14 },
        pageBreak: 'avoid',
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      autoTableFn(doc, {
        startY: y,
        head: [['Summary', 'Amount']],
        body: [['Net Pay', formatPdfAmount(item.net_pay)]],
        theme: 'grid',
        styles: { fontSize: 10, cellPadding: 3, fontStyle: 'bold' },
        headStyles: { fillColor: [23, 62, 72], textColor: [255, 255, 255] },
        columnStyles: { 1: { halign: 'right', cellWidth: 45 } },
        margin: { left: 14, right: 14 },
        pageBreak: 'avoid',
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 6;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100);
      doc.text('Sensitive employee identity and bank details are not displayed.', 14, y);

      const code = String(employee.employee_code || employee.name || 'employee').replace(/[^a-zA-Z0-9_-]+/g, '-');
      doc.save(`payslip-${code}-${String(run.payroll_month ?? 'm')}-${String(run.payroll_year ?? 'y')}.pdf`);
    } catch (err) {
      console.error(err);
      alert('Payslip PDF could not be generated. Please try again.');
    } finally {
      setPayslipPdfLoadingKey(null);
    }
  };

  const handleDownloadAllPayslipsPdf = async () => {
    if (!payslipsData || !Array.isArray(payslipsData.payslips)) return;
    setPayslipPdfLoadingKey('all');
    try {
      const { JsPdfCtor, autoTableFn } = await loadPdfLibs();
      const run = payslipsData.run ?? {};
      const company = (payslipsData.company ?? {}) as Record<string, unknown>;
      const companyName = getCompanyName(company);
      const companyAddress = getCompanyAddress(company);
      const period = getPayslipPeriod(run);
      const payslips = payslipsData.payslips;
      const doc = new JsPdfCtor({ orientation: 'landscape', unit: 'mm', format: 'a4' });

      const y = addPdfHeader(doc, companyName, companyAddress, 'Payroll Payslips (All Employees)', [
        `Payroll Period: ${period}`,
        `Run Status: ${run.status ?? '-'}`,
        `Employees: ${payslips.length}`,
        `Generated: ${new Date().toLocaleString()}`,
      ]);

      if (payslips.length === 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.text('No payslips are available for this payroll run.', 14, y + 4);
      } else {
        autoTableFn(doc, {
          startY: y,
          head: [[
            'Employee Code', 'Name', 'Department', 'Designation',
            'Basic', 'HRA', 'Allowances', 'Gross', 'PF', 'TDS', 'Total Deductions', 'Net Pay', 'Status',
          ]],
          body: payslips.map((item) => {
            const employee = item.employee ?? {};
            return [
              String(employee.employee_code ?? '-'),
              String(employee.name ?? '-'),
              String(employee.department ?? '-'),
              String(employee.designation ?? '-'),
              formatPdfAmount(item.basic),
              formatPdfAmount(item.hra),
              formatPdfAmount(item.allowances),
              formatPdfAmount(item.gross),
              formatPdfAmount(item.pf),
              formatPdfAmount(item.tds),
              formatPdfAmount(item.total_deductions),
              formatPdfAmount(item.net_pay),
              String(item.status ?? '-'),
            ];
          }),
          theme: 'grid',
          styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak', valign: 'middle' },
          headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58], fontStyle: 'bold' },
          columnStyles: {
            4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' },
            8: { halign: 'right' }, 9: { halign: 'right' }, 10: { halign: 'right' }, 11: { halign: 'right' },
          },
          margin: { left: 10, right: 10, top: 12, bottom: 12 },
          rowPageBreak: 'avoid',
          showHead: 'everyPage',
        });
      }

      doc.save(`payslips-all-${String(run.payroll_month ?? 'm')}-${String(run.payroll_year ?? 'y')}.pdf`);
    } catch (err) {
      console.error(err);
      alert('Whole payroll payslips PDF could not be generated. Please try again.');
    } finally {
      setPayslipPdfLoadingKey(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="HUMAN CAPITAL & PAYROLL"
          title="Employees & Monthly Payroll"
          subtitle="Manage salary structures, monthly payroll runs & statutory deduction journals"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          {/* Header Controls */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-[#17223a]">Monthly Payroll Runs</h2>
              <p className="text-xs text-[#758195]">Gross salary, PF deductions & net payout control</p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setShowEmpModal(true)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-[#e8edf3] text-[#17223a] text-xs font-semibold hover:bg-[#f6f8fb] shadow-xs transition-colors"
              >
                <PlusCircle className="h-4 w-4 text-[#758195]" />
                <span>Add Employee</span>
              </button>
              <button
                onClick={handleCalculatePayroll}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] shadow-xs transition-colors"
              >
                <Play className="h-4 w-4" />
                <span>Calculate Current Month</span>
              </button>
            </div>
          </div>

          {/* Payroll Runs List */}
          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="py-3.5 px-4">Period</th>
                    <th className="py-3.5 px-4">Total Employees</th>
                    <th className="py-3.5 px-4 text-right">Total Gross Salary</th>
                    <th className="py-3.5 px-4 text-right">PF & Deductions</th>
                    <th className="py-3.5 px-4 text-right">Net Payable</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {payrollRuns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#758195]">
                        No payroll runs calculated yet. Click &quot;Calculate Current Month&quot; to generate.
                      </td>
                    </tr>
                  ) : (
                    payrollRuns.map((run) => (
                      <tr key={run.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-[#17223a]">
                          Month {run.payroll_month} / {run.payroll_year}
                        </td>
                        <td className="py-3.5 px-4 text-[#758195] font-medium">
                          {run.items?.length || 0} Employees
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-[#17223a]">
                          {formatINR(run.total_gross)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-[#d75a67]">
                          {formatINR(run.total_deductions)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#173e48]">
                          {formatINR(run.total_net_pay)}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                              run.status === 'POSTED' || run.status === 'PAID'
                                ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                : 'bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20'
                            }`}
                          >
                            {run.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              onClick={() => setSelectedRun(run)}
                              className="px-2.5 py-1 bg-[#f6f8fb] hover:bg-[#edf6f4] border border-[#e8edf3] rounded-md text-[#17223a] font-semibold text-[10px] flex items-center gap-1 transition-colors"
                            >
                              <Eye className="h-3 w-3" /> View Items
                            </button>
                            <button
                              onClick={() => void handleViewPayslips(run)}
                              disabled={payslipsLoadingRunId === run.id}
                              className="px-2.5 py-1 bg-[#f6f8fb] hover:bg-[#edf6f4] border border-[#e8edf3] rounded-md text-[#17223a] font-semibold text-[10px] flex items-center gap-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <FileText className="h-3 w-3" />
                              {payslipsLoadingRunId === run.id ? 'Loading...' : 'Payslips'}
                            </button>
                            {run.status === 'CALCULATED' && (
                              <button
                                onClick={() => handlePostPayroll(run.id)}
                                className="px-2.5 py-1 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md font-bold text-[10px] flex items-center gap-1 transition-colors"
                              >
                                <Send className="h-3 w-3" /> Post Journal
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Employee Directory Section */}
          <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-bold text-[#17223a] flex items-center gap-2">
                <Users className="h-4 w-4 text-[#173e48]" />
                Employee Master Directory ({employees.length})
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {employees.map((emp) => (
                <div
                  key={emp.id}
                  className="p-4 rounded-xl border border-[#e8edf3] bg-[#f6f8fb]/50 hover:bg-[#f6f8fb] transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold text-[#173e48]">
                      {emp.employee_code}
                    </span>
                    <span className="text-[10px] font-semibold text-[#1b9e76] bg-[#edf6f4] border border-[#1b9e76]/20 px-2 py-0.5 rounded-full">
                      {emp.status}
                    </span>
                  </div>
                  <div className="font-bold text-sm text-[#17223a] mt-1">{emp.name}</div>
                  <div className="text-xs text-[#758195]">
                    {emp.designation} • {emp.department}
                  </div>
                  <div className="mt-3 pt-2 border-t border-[#e8edf3] flex justify-between text-xs">
                    <span className="text-[#758195]">Gross Monthly:</span>
                    <span className="font-bold text-[#17223a]">
                      {formatINR(Number(emp.basic_salary) + Number(emp.hra) + Number(emp.allowances))}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenEditEmployee(emp)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-[#173e48] hover:text-[#214e58]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={employeeDetailsLoadingId !== null}
                      onClick={() => void handleViewEmployeeDetails(emp.id)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-[#173e48] hover:text-[#214e58] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {employeeDetailsLoadingId === emp.id
                        ? 'Loading...'
                        : 'View Details'}
                    </button>
                    {emp.status === 'ACTIVE' && (
                      <button
                        type="button"
                        disabled={updatingEmployeeStatusId === emp.id}
                        onClick={() => handleEmployeeStatusChange(emp)}
                        className="text-xs font-semibold text-[#d75a67] hover:text-[#b84855] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {updatingEmployeeStatusId === emp.id
                          ? 'Deactivating...'
                          : 'Deactivate'}
                      </button>
                    )}
                    {emp.status === 'INACTIVE' && (
                      <button
                        type="button"
                        disabled={updatingEmployeeStatusId === emp.id}
                        onClick={() => handleEmployeeStatusChange(emp)}
                        className="text-xs font-semibold text-[#1b9e76] hover:text-[#16815f] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {updatingEmployeeStatusId === emp.id
                          ? 'Reactivating...'
                          : 'Reactivate'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* View Payroll Run Details Modal */}
        {selectedRun && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-4xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Payroll Sheet: Month {selectedRun.payroll_month} / {selectedRun.payroll_year}
                  </h3>
                  <p className="text-xs text-[#758195]">Status: {selectedRun.status}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleViewPayslips(selectedRun)}
                    disabled={payslipsLoadingRunId === selectedRun.id}
                    className="px-2.5 py-1.5 bg-[#f6f8fb] hover:bg-[#edf6f4] border border-[#e8edf3] rounded-md text-[#17223a] font-semibold text-[10px] flex items-center gap-1 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {payslipsLoadingRunId === selectedRun.id ? 'Loading...' : 'Payslips'}
                  </button>
                  <button
                    onClick={() => setSelectedRun(null)}
                    className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg transition-colors"
                    aria-label="Close payroll run details"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div className="border border-[#e8edf3] rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                    <tr>
                      <th className="p-3">Employee</th>
                      <th className="p-3 text-right">Basic</th>
                      <th className="p-3 text-right">HRA & Allowances</th>
                      <th className="p-3 text-right">Gross Earnings</th>
                      <th className="p-3 text-right">PF Deduction (12%)</th>
                      <th className="p-3 text-right font-bold text-[#173e48]">Net Pay</th>
                      <th className="p-3 text-center">Payment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {(selectedRun.items || []).map((itm) => (
                      <tr key={itm.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                        <td className="p-3 font-medium text-[#17223a]">
                          {itm.employee?.name}
                          <div className="text-[10px] text-[#758195] font-mono">
                            {itm.employee?.employee_code}
                          </div>
                        </td>
                        <td className="p-3 text-right text-[#17223a]">{formatINR(itm.basic)}</td>
                        <td className="p-3 text-right text-[#758195]">
                          {formatINR(Number(itm.hra) + Number(itm.allowances))}
                        </td>
                        <td className="p-3 text-right font-medium text-[#17223a]">{formatINR(itm.gross_earnings)}</td>
                        <td className="p-3 text-right text-[#d75a67]">-{formatINR(itm.pf_deduction)}</td>
                        <td className="p-3 text-right font-bold text-[#173e48]">
                          {formatINR(itm.net_pay)}
                        </td>
                        <td className="p-3 text-center">
                          {itm.payment_status === 'PAID' ? (
                            <span className="text-[#1b9e76] font-bold text-[10px] bg-[#edf6f4] border border-[#1b9e76]/20 px-2 py-0.5 rounded-full">
                              Disbursed
                            </span>
                          ) : (
                            <button
                              onClick={() => {
                                setPayingItem(itm);
                              }}
                              className="px-2.5 py-1 bg-[#173e48] hover:bg-[#214e58] text-white rounded text-[10px] font-bold transition-colors"
                            >
                              Disburse
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Payslips Modal */}
        {isPayslipsModalOpen && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-6xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="flex flex-col gap-3 pb-3 border-b border-[#e8edf3] sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#17223a] flex items-center gap-2">
                    <FileText className="h-4 w-4 text-[#173e48]" />
                    Payslips: {payslipsData?.run?.payroll_month ?? payslipsRunLabel.split(' / ')[0] ?? '-'} / {payslipsData?.run?.payroll_year ?? payslipsRunLabel.split(' / ')[1] ?? '-'}
                  </h3>
                  <p className="text-xs text-[#758195]">
                    Run Status: {payslipsData?.run?.status ?? '?'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleDownloadAllPayslipsPdf(); }}
                    disabled={
                      Boolean(payslipsLoadingRunId) ||
                      Boolean(payslipsError) ||
                      !payslipsData ||
                      !Array.isArray(payslipsData.payslips) ||
                      payslipsData.payslips.length === 0 ||
                      payslipPdfLoadingKey !== null
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#173e48] text-[#173e48] hover:bg-[#edf6f4] text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {payslipPdfLoadingKey === 'all' ? 'Downloading PDF...' : 'Download All PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintAllPayslips}
                    disabled={
                      Boolean(payslipsLoadingRunId) ||
                      Boolean(payslipsError) ||
                      !payslipsData ||
                      !Array.isArray(payslipsData.payslips)
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPayslipsModalOpen(false);
                      setPayslipsError(null);
                      setSelectedPayslipItem(null);
                    }}
                    className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg transition-colors"
                    aria-label="Close payslips"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {payslipsLoadingRunId && (
                <p className="py-10 text-center text-sm text-[#758195]" role="status">
                  Loading payslips...
                </p>
              )}

              {!payslipsLoadingRunId && payslipsError && (
                <div
                  className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] p-4 text-sm text-[#a63b48]"
                  role="alert"
                >
                  <p className="font-semibold">Payslips could not be displayed.</p>
                  <p className="mt-1">{payslipsError}</p>
                </div>
              )}

              {!payslipsLoadingRunId && !payslipsError && payslipsData && (
                <>
                  {Array.isArray(payslipsData.payslips) && payslipsData.payslips.length === 0 ? (
                    <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-8 text-center">
                      <p className="text-sm font-semibold text-[#17223a]">No payslips are available for this payroll run.</p>
                      <p className="mt-1 text-xs text-[#758195]">There are no employee payroll items to display.</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#e8edf3] bg-[#f6f8fb] p-4 text-xs sm:grid-cols-3">
                        <div>
                          <p className="font-semibold text-[#758195]">Company</p>
                          <p className="mt-1 font-medium text-[#17223a]">
                            {String(
                              payslipsData.company?.legal_name ??
                                payslipsData.company?.name ??
                                payslipsData.company?.company_name ??
                                '',
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="font-semibold text-[#758195]">Payroll Period</p>
                          <p className="mt-1 font-medium text-[#17223a]">
                            {payslipsData.run?.payroll_month ?? '-'} / {payslipsData.run?.payroll_year ?? '-'}
                          </p>
                        </div>
                        <div>
                          <p className="font-semibold text-[#758195]">Run Totals (Net Pay)</p>
                          <p className="mt-1 font-medium text-[#17223a]">
                            {payslipsData.run?.total_net_pay != null
                              ? formatINR(payslipsData.run.total_net_pay)
                              : '?'}
                          </p>
                        </div>
                      </div>

                      {selectedPayslipItem && (
                        <div className="rounded-xl border border-[#173e48]/20 bg-[#edf6f4]/30 p-4 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h4 className="text-sm font-bold text-[#17223a]">Individual Payslip</h4>
                              <p className="text-xs text-[#758195]">
                                {selectedPayslipItem.employee?.name ?? '-'} ({selectedPayslipItem.employee?.employee_code ?? '-'}) ? {getPayslipPeriod(payslipsData.run, selectedPayslipItem)}
                              </p>
                            </div>
                            <button type="button" onClick={() => setSelectedPayslipItem(null)} className="text-xs font-semibold text-[#173e48] hover:text-[#214e58]">Close View</button>
                          </div>
                          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                            <div className="rounded-lg border border-[#e8edf3] bg-white p-3"><p className="font-semibold text-[#758195]">Employee</p><p className="mt-1 font-medium text-[#17223a]">{selectedPayslipItem.employee?.name ?? '-'} ({selectedPayslipItem.employee?.employee_code ?? '-'})</p><p className="text-[#758195]">{selectedPayslipItem.employee?.department ?? '-'} ? {selectedPayslipItem.employee?.designation ?? '-'}</p></div>
                            <div className="rounded-lg border border-[#e8edf3] bg-white p-3"><p className="font-semibold text-[#758195]">Earnings</p><p className="mt-1 text-[#17223a]">Basic: {formatINR(selectedPayslipItem.basic ?? 0)}</p><p className="text-[#17223a]">HRA: {formatINR(selectedPayslipItem.hra ?? 0)}</p><p className="text-[#17223a]">Allowances: {formatINR(selectedPayslipItem.allowances ?? 0)}</p><p className="font-semibold text-[#17223a]">Gross: {formatINR(selectedPayslipItem.gross ?? 0)}</p></div>
                            <div className="rounded-lg border border-[#e8edf3] bg-white p-3"><p className="font-semibold text-[#758195]">Deductions</p><p className="mt-1 text-[#17223a]">PF: {formatINR(selectedPayslipItem.pf ?? 0)}</p><p className="text-[#17223a]">TDS: {formatINR(selectedPayslipItem.tds ?? 0)}</p><p className="font-semibold text-[#17223a]">Total: {formatINR(selectedPayslipItem.total_deductions ?? 0)}</p></div>
                            <div className="rounded-lg border border-[#e8edf3] bg-white p-3"><p className="font-semibold text-[#758195]">Net Pay & Status</p><p className="mt-1 text-base font-bold text-[#173e48]">{formatINR(selectedPayslipItem.net_pay ?? 0)}</p><p className="text-[#17223a]">Payment Status: {selectedPayslipItem.status ?? '-'}</p></div>
                          </div>
                          <p className="text-[11px] text-[#758195]">Sensitive employee identity and bank details are not displayed.</p>
                        </div>
                      )}

                      <div className="border border-[#e8edf3] rounded-xl overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                              <tr>
                                <th className="p-3">Employee</th>
                                <th className="p-3">Department / Designation</th>
                                <th className="p-3 text-right">Basic</th>
                                <th className="p-3 text-right">HRA</th>
                                <th className="p-3 text-right">Allowances</th>
                                <th className="p-3 text-right">Gross</th>
                                <th className="p-3 text-right">PF</th>
                                <th className="p-3 text-right">TDS</th>
                                <th className="p-3 text-right">Total Deductions</th>
                                <th className="p-3 text-right font-bold text-[#173e48]">Net Pay</th>
                                <th className="p-3 text-center">Payment Status</th>
                                <th className="p-3 text-center">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#e8edf3]">
                              {(payslipsData.payslips ?? []).map((item, index) => {
                                const employee = item.employee ?? {};
                                const key = getPayslipKey(item, index);
                                const pdfBusy = payslipPdfLoadingKey === `single-${key}`;
                                return (
                                  <tr key={`${employee.employee_code ?? employee.name ?? 'payslip'}-${index}`} className="hover:bg-[#edf6f4]/40 transition-colors">
                                    <td className="p-3 font-medium text-[#17223a]">
                                      <div>{employee.name ?? '?'}</div>
                                      <div className="text-[10px] text-[#758195] font-mono">{employee.employee_code ?? '?'}</div>
                                    </td>
                                    <td className="p-3 text-[#758195]">
                                      <div>{employee.department ?? '?'}</div>
                                      <div className="text-[10px]">{employee.designation ?? '?'}</div>
                                    </td>
                                    <td className="p-3 text-right text-[#17223a]">{formatINR(item.basic ?? 0)}</td>
                                    <td className="p-3 text-right text-[#17223a]">{formatINR(item.hra ?? 0)}</td>
                                    <td className="p-3 text-right text-[#17223a]">{formatINR(item.allowances ?? 0)}</td>
                                    <td className="p-3 text-right font-medium text-[#17223a]">{formatINR(item.gross ?? 0)}</td>
                                    <td className="p-3 text-right text-[#d75a67]">{formatINR(item.pf ?? 0)}</td>
                                    <td className="p-3 text-right text-[#d75a67]">{formatINR(item.tds ?? 0)}</td>
                                    <td className="p-3 text-right text-[#d75a67]">{formatINR(item.total_deductions ?? 0)}</td>
                                    <td className="p-3 text-right font-bold text-[#173e48]">{formatINR(item.net_pay ?? 0)}</td>
                                    <td className="p-3 text-center">
                                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#f6f8fb] border border-[#e8edf3] text-[#17223a]">
                                        {item.status ?? '?'}
                                      </span>
                                    </td>
                                    <td className="p-3">
                                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                                        <button type="button" onClick={() => setSelectedPayslipItem(item)} className="px-2 py-1 rounded-md border border-[#e8edf3] bg-white text-[#17223a] font-semibold hover:bg-[#f6f8fb]">View</button>
                                        <button type="button" onClick={() => { void handleDownloadIndividualPayslipPdf(item, index); }} disabled={payslipPdfLoadingKey !== null} className="px-2 py-1 rounded-md border border-[#173e48] text-[#173e48] font-semibold hover:bg-[#edf6f4] disabled:cursor-not-allowed disabled:opacity-60">{pdfBusy ? 'PDF...' : 'PDF'}</button>
                                        <button type="button" onClick={() => handlePrintIndividualPayslip(item)} disabled={payslipPdfLoadingKey === 'all'} className="px-2 py-1 rounded-md bg-[#173e48] text-white font-semibold hover:bg-[#214e58] disabled:cursor-not-allowed disabled:opacity-60">Print</button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#758195]">
                        Sensitive employee identity and bank details are not displayed.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Individual payslip view is shown inside Payslips modal when selected */}

        {/* Disburse Salary Payment Modal */}
        {payingItem && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <h3 className="font-bold text-sm text-[#17223a] flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[#173e48]" />
                Disburse Salary to {payingItem.employee?.name}
              </h3>
              <div className="p-3 bg-[#f6f8fb] rounded-xl text-xs space-y-1.5 border border-[#e8edf3]">
                <div className="flex justify-between">
                  <span className="text-[#758195]">Employee:</span>
                  <span className="font-semibold text-[#17223a]">{payingItem.employee?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#758195]">Bank Account:</span>
                  <span className="font-mono text-[#17223a]">
                    {payingItem.employee?.bank_name} - {payingItem.employee?.bank_account_number}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-[#173e48] pt-1.5 border-t border-[#e8edf3]">
                  <span>Net Salary Amount:</span>
                  <span>{formatINR(payingItem.net_pay)}</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#17223a] mb-1">
                  Pay From Company Account *
                </label>
                <select
                  value={disburseAccountId}
                  onChange={(e) => setDisburseAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-xs font-medium text-[#17223a]"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.account_name} ({formatINR(b.current_balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingItem(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] text-xs font-semibold hover:bg-[#edf6f4]/50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDisburseSalary}
                  className="px-4 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-bold transition-colors shadow-xs"
                >
                  Confirm Payout
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Employee Details Modal */}
        {isEmployeeDetailsModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a2025]/50 p-4 backdrop-blur-xs">
            <div className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl border border-[#e8edf3] bg-white p-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#e8edf3] pb-2">
                <h3 className="text-sm font-bold text-[#17223a]">
                  Employee Details
                </h3>
                <button
                  type="button"
                  onClick={() => setIsEmployeeDetailsModalOpen(false)}
                  className="text-[#758195] transition-colors hover:text-[#17223a]"
                  aria-label="Close employee details"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {employeeDetailsLoadingId && (
                <p className="py-6 text-center text-sm text-[#758195]" role="status">
                  Loading employee details...
                </p>
              )}
              {employeeDetailsError && (
                <p
                  className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] p-3 text-sm text-[#a63b48]"
                  role="alert"
                >
                  {employeeDetailsError}
                </p>
              )}
              {employeeDetails && !employeeDetailsLoadingId && (
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-semibold text-[#758195]">Employee Code</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.employee_code || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Name</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Department</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.department}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Designation</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.designation}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Joining Date</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {formatDate(employeeDetails.joining_date)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Status</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.status}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Basic Salary</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.basic_salary === null
                        ? '-'
                        : formatINR(employeeDetails.basic_salary)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">HRA</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.hra === null
                        ? '-'
                        : formatINR(employeeDetails.hra)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[#758195]">Allowances</dt>
                    <dd className="mt-1 font-medium text-[#17223a]">
                      {employeeDetails.allowances === null
                        ? '-'
                        : formatINR(employeeDetails.allowances)}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </div>
        )}

        {/* Edit Employee Modal */}
        {selectedEmployee && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-2 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a]">Edit Employee</h3>
                <button
                  type="button"
                  disabled={isUpdatingEmployee}
                  onClick={() => setSelectedEmployee(null)}
                  className="text-[#758195] hover:text-[#17223a] transition-colors disabled:opacity-50"
                  aria-label="Close edit employee modal"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleUpdateEmployee} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={editEmployeeForm.name}
                    onChange={(e) =>
                      setEditEmployeeForm({ ...editEmployeeForm, name: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Department *</label>
                    <input
                      type="text"
                      required
                      value={editEmployeeForm.department}
                      onChange={(e) =>
                        setEditEmployeeForm({ ...editEmployeeForm, department: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Designation *</label>
                    <input
                      type="text"
                      required
                      value={editEmployeeForm.designation}
                      onChange={(e) =>
                        setEditEmployeeForm({ ...editEmployeeForm, designation: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Joining Date *</label>
                  <input
                    type="date"
                    required
                    value={editEmployeeForm.joining_date}
                    onChange={(e) =>
                      setEditEmployeeForm({ ...editEmployeeForm, joining_date: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Basic (₹) *</label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      value={editEmployeeForm.basic_salary}
                      onChange={(e) =>
                        setEditEmployeeForm({ ...editEmployeeForm, basic_salary: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden font-bold text-[#173e48]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">HRA (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editEmployeeForm.hra}
                      onChange={(e) =>
                        setEditEmployeeForm({ ...editEmployeeForm, hra: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Allowances (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editEmployeeForm.allowances}
                      onChange={(e) =>
                        setEditEmployeeForm({ ...editEmployeeForm, allowances: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={isUpdatingEmployee}
                    onClick={() => setSelectedEmployee(null)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingEmployee}
                    className="px-4 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white font-bold transition-colors shadow-xs disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isUpdatingEmployee ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Add Employee Modal */}
        {showEmpModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-2 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a]">Add New Employee</h3>
                <button onClick={() => setShowEmpModal(false)} className="text-[#758195] hover:text-[#17223a] transition-colors">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreateEmployee} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Department</label>
                    <input
                      type="text"
                      value={empDept}
                      onChange={(e) => setEmpDept(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Designation</label>
                    <input
                      type="text"
                      value={empDesignation}
                      onChange={(e) => setEmpDesignation(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Basic (₹)</label>
                    <input
                      type="number"
                      required
                      value={basicSalary}
                      onChange={(e) => setBasicSalary(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden font-bold text-[#173e48]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">HRA (₹)</label>
                    <input
                      type="number"
                      value={hra}
                      onChange={(e) => setHra(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Allowances (₹)</label>
                    <input
                      type="number"
                      value={allowances}
                      onChange={(e) => setAllowances(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEmpModal(false)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white font-bold transition-colors shadow-xs"
                  >
                    Save Employee
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
