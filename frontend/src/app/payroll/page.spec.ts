import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../../lib/api";
import { formatINR } from "../../lib/format";
import PayrollPage, {
  attachPayrollRunDayBreakdown,
  buildPayslipContentHtml,
  buildPayslipPrintDocumentHtml,
  EmployeeRowsPerPageSelect,
  formatPayslipAmountInWords,
  formatPayrollPeriod,
  paginateEmployeeRecords,
} from "./page";

const hookState = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  refs: [] as { current: unknown }[],
  refIndex: 0,
}));
const authState = vi.hoisted(() => ({
  role: "CEO" as string | null,
  reversalPagePermissions: null as Record<string, boolean> | null,
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");

  return {
    ...actual,
    useState: vi.fn((initial: unknown) => {
      const index = hookState.index++;
      const initialValue =
        typeof initial === "function" ? (initial as () => unknown)() : initial;
      const value =
        index < hookState.values.length
          ? hookState.values[index]
          : initialValue;
      if (index >= hookState.values.length) {
        hookState.values[index] = value;
      }

      return [
        value,
        vi.fn((next: unknown) => {
          hookState.values[index] =
            typeof next === "function"
              ? (next as (previous: unknown) => unknown)(
                  hookState.values[index],
                )
              : next;
        }),
      ];
    }),
    useRef: vi.fn((initial: unknown) => {
      const index = hookState.refIndex++;
      if (!hookState.refs[index]) {
        hookState.refs[index] = { current: initial };
      }
      return hookState.refs[index];
    }),
    useCallback: vi.fn((callback: (...args: never[]) => unknown) => callback),
    useEffect: vi.fn(),
  };
});

vi.mock("../../lib/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
  getApiErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
}));

vi.mock("../../store/auth.store", () => ({
  useAuthStore: vi.fn(
    (
      selector: (state: {
        user: {
          role: string;
          reversal_page_permissions?: Record<string, boolean> | null;
        } | null;
      }) => unknown,
    ) =>
      selector({
        user: authState.role
          ? {
              role: authState.role,
              reversal_page_permissions: authState.reversalPagePermissions,
            }
          : null,
      }),
  ),
}));

function findButton(
  node: React.ReactNode,
  label: string,
): React.ReactElement<{ onClick?: () => void }> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findButton(child, label);
      if (match) return match;
    }
    return undefined;
  }

  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return undefined;
  }

  const children = node.props.children;
  if (node.type === "button" && getText(children).includes(label)) {
    return node as React.ReactElement<{ onClick?: () => void }>;
  }

  return findButton(children, label);
}

function findButtonsExact(
  node: React.ReactNode,
  label: string,
): React.ReactElement<{ onClick?: () => void }>[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findButtonsExact(child, label));
  }
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return [];
  }
  const matches =
    node.type === "button" && getText(node.props.children).trim() === label
      ? [node as React.ReactElement<{ onClick?: () => void }>]
      : [];
  return [...matches, ...findButtonsExact(node.props.children, label)];
}

function findButtonByAriaLabel(
  node: React.ReactNode,
  label: string,
): React.ReactElement<{ onClick?: () => void }> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findButtonByAriaLabel(child, label);
      if (match) return match;
    }
    return undefined;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return undefined;
  }
  if (node.type === "button" && node.props["aria-label"] === label) {
    return node as React.ReactElement<{ onClick?: () => void }>;
  }
  return findButtonByAriaLabel(node.props.children as React.ReactNode, label);
}

function findTextarea(node: React.ReactNode):
  | React.ReactElement<{
      onChange?: (event: { target: { value: string } }) => void;
    }>
  | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findTextarea(child);
      if (match) return match;
    }
    return undefined;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) return undefined;
  if (node.type === "textarea") {
    return node as React.ReactElement<{
      onChange?: (event: { target: { value: string } }) => void;
    }>;
  }
  return findTextarea(node.props.children as React.ReactNode);
}

function findControlByAriaLabel(
  node: React.ReactNode,
  label: string,
):
  | React.ReactElement<{
      value?: string;
      children?: React.ReactNode;
      onChange?: (event: { target: { value: string } }) => void;
    }>
  | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findControlByAriaLabel(child, label);
      if (match) return match;
    }
    return undefined;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) return undefined;
  if (node.props["aria-label"] === label) {
    return node as React.ReactElement<{
      value?: string;
      children?: React.ReactNode;
      onChange?: (event: { target: { value: string } }) => void;
    }>;
  }
  return findControlByAriaLabel(node.props.children as React.ReactNode, label);
}

type EmployeeFormElement = React.ReactElement<{
  onSubmit?: (event: { preventDefault: () => void }) => unknown;
}>;

type EmployeeFormField = React.ReactElement<{
  type?: string;
  value?: string;
  onChange?: (event: { target: { value: string } }) => void;
}>;

function findFormContainingText(
  node: React.ReactNode,
  text: string,
): EmployeeFormElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findFormContainingText(child, text);
      if (match) return match;
    }
    return undefined;
  }
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return undefined;
  }
  if (node.type === "form" && getText(node).includes(text)) {
    return node as EmployeeFormElement;
  }
  return findFormContainingText(node.props.children, text);
}

function findEmployeeFormFields(node: React.ReactNode): EmployeeFormField[] {
  if (Array.isArray(node)) {
    return node.flatMap(findEmployeeFormFields);
  }
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return [];
  }
  const fields =
    node.type === "input" || node.type === "select"
      ? [node as EmployeeFormField]
      : [];
  return [...fields, ...findEmployeeFormFields(node.props.children)];
}

function getText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(getText).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return getText(node.props.children);
  }
  return "";
}

describe("Payslip PDF formatting", () => {
  it.each([
    [12, 2026, "December 2026"],
    ["01", "2027", "January 2027"],
  ])(
    "formats payroll month %s as a full month name",
    (month, year, expected) => {
      expect(formatPayrollPeriod(month, year)).toBe(expected);
    },
  );

  it.each([
    {
      attendance: "full attendance",
      active_days: 30,
      paid_inactive_days: 0,
      unpaid_inactive_days: 0,
      paidDays: 30,
      lopDays: 0,
    },
    {
      attendance: "LOP days",
      active_days: 28,
      paid_inactive_days: 0,
      unpaid_inactive_days: 2,
      paidDays: 28,
      lopDays: 2,
    },
  ])(
    "shows actual paid and LOP counts for $attendance",
    ({
      active_days,
      paid_inactive_days,
      unpaid_inactive_days,
      paidDays,
      lopDays,
    }) => {
      const html = buildPayslipContentHtml(
        {
          active_days,
          paid_inactive_days,
          unpaid_inactive_days,
          net_pay: 1000,
        },
        "December 2026",
      );

      expect(html).toContain(
        `<p><span>Paid Days</span><strong>${paidDays}</strong></p>`,
      );
      expect(html).toContain(
        `<p><span>LOP Days</span><strong>${lopDays}</strong></p>`,
      );
    },
  );

  it("uses payroll-run day breakdown when the payslip projection omits it", () => {
    const response = attachPayrollRunDayBreakdown({
      run: {
        payroll_month: 12,
        payroll_year: 2026,
        items: [
          {
            employee_id: "harini-id",
            active_days: 24,
            paid_inactive_days: 0,
            unpaid_inactive_days: 0,
          },
        ],
      },
      payslips: [
        {
          employee: { id: "harini-id", name: "Harini" },
          active_days: null,
          paid_inactive_days: null,
          unpaid_inactive_days: null,
          net_pay: 1000,
        },
      ],
    });
    const item = response.payslips?.[0];
    if (!item) throw new Error("Expected Harini's payslip");

    const html = buildPayslipContentHtml(item, "December 2026");

    expect(html).toContain("<p><span>Paid Days</span><strong>24</strong></p>");
    expect(html).toContain("<p><span>LOP Days</span><strong>0</strong></p>");
  });

  it("includes payslip salary details without payment transaction information", () => {
    const html = buildPayslipContentHtml(
      {
        employee: {
          employee_code: "EMP-0001",
          name: "Sample Employee",
          department: "Finance",
          designation: "Analyst",
          joining_date: "2020-05-01",
        },
        payment_date: "2026-12-15",
        active_days: 20,
        paid_inactive_days: 10,
        unpaid_inactive_days: 0,
        basic: 50000,
        hra: 10000,
        allowances: 4000,
        incentives: 1000,
        gross: 65000,
        deductions: 3000,
        lop_deduction: 0,
        advance_recovery: 2000,
        total_deductions: 5000,
        net_pay: 60000,
        status: "PAID",
        salary_payment_history: {
          employee_name: "Sample Employee",
          payroll_month: 12,
          payroll_year: 2026,
          net_payable_salary: 60000,
          total_paid_amount: 60000,
          remaining_amount: 0,
          payment_status: "PAID",
          payments: [
            {
              payment_date: "2026-12-15",
              amount: 60000,
              payment_mode: "BANK_TRANSFER",
              payment_reference: "PAY-1",
              account_name: null,
              refunded_amount: 0,
              net_paid_amount: 60000,
              status: "PAID",
            },
          ],
        },
      },
      "December 2026",
    );

    expect(html).toContain("Paid Days");
    expect(html).toContain(">30</strong>");
    expect(html).toContain("Date of Joining");
    expect(html).toContain("01 May 2020");
    expect(html).toContain("Pay Date");
    expect(html).toContain("15 December 2026");
    expect(html).toContain("LOP Days");
    expect(html).toContain("₹65,000.00");
    expect(html).toContain("Gross Earnings");
    expect(html).toContain("Total Deductions");
    expect(html).toContain("₹60,000.00");
    expect(html).toContain("15 December 2026");
    expect(html).toContain("December 2026");
    expect(html).toContain("Indian Rupees Sixty Thousand Only");
    expect(html).toContain("Amount In Words :");
    expect(html).not.toContain("Payment Information");
    expect(html).not.toContain("Actual Payment Date");
    expect(html).not.toContain("Total Paid Amount");
    expect(html).not.toContain("PAY-1");
  });

  it("uses the latest payment date for Pay Date without rendering payments", () => {
    const html = buildPayslipContentHtml(
      {
        salary_payment_history: {
          employee_name: "Sample Employee",
          payroll_month: 1,
          payroll_year: 2027,
          net_payable_salary: 1000,
          total_paid_amount: 1000,
          remaining_amount: 0,
          payment_status: "PAID",
          payments: [
            {
              payment_date: "2027-01-05",
              amount: 400,
              payment_mode: "BANK_TRANSFER",
              payment_reference: "PAY-1",
              account_name: null,
              refunded_amount: 0,
              net_paid_amount: 400,
              status: "PAID",
            },
            {
              payment_date: "2027-01-20",
              amount: 600,
              payment_mode: "CASH",
              payment_reference: "PAY-2",
              account_name: null,
              refunded_amount: 0,
              net_paid_amount: 600,
              status: "PAID",
            },
          ],
        },
      },
      "January 2027",
    );

    expect(html).toContain("20 January 2027");
    expect(html).toContain("Pay Date");
    expect(html).toContain("20 January 2027");
    expect(html).not.toContain("₹400.00");
    expect(html).not.toContain("₹600.00");
    expect(html).toContain("January 2027");
  });

  it("renders the payslip company logo with aspect-ratio-preserving sizing", () => {
    const html = buildPayslipPrintDocumentHtml(
      "Payslip",
      '<section class="employee-payslip"><!--COMPANY_PDF_HEADER--></section>',
      "December 2026",
      {
        companyName: "DUROZEN TECHNOLOGIES PVT. LTD.",
        details: ["Chennai"],
        logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        logoFormat: "PNG",
        pdfFooterText:
          "This is a system-generated document by Durozen | www.durozen.in",
      },
    );

    expect(html).toContain("object-fit: contain");
    expect(html).toContain("object-position: left center");
    expect(html).toContain("data:image/png;base64,iVBORw0KGgo=");
  });

  it("formats Indian currency words without duplicate currency terms", () => {
    expect(formatPayslipAmountInWords(179000)).toBe(
      "Indian Rupees One Lakh Seventy Nine Thousand Only",
    );
    expect(formatPayslipAmountInWords(1)).toBe("Indian Rupee One Only");
    expect(formatPayslipAmountInWords(1.5)).toBe(
      "Indian Rupee One and Fifty Paise Only",
    );
  });
});

describe("Employee list pagination", () => {
  const employees = Array.from({ length: 25 }, (_, index) => ({
    name: `Employee ${index + 1}`,
  }));
  const getSearchableValues = (employee: (typeof employees)[number]) => [
    employee.name,
  ];

  it("returns only the selected page and calculates the range", () => {
    const result = paginateEmployeeRecords(
      employees,
      2,
      10,
      "",
      getSearchableValues,
    );

    expect(result.pageRecords.map((employee) => employee.name)).toEqual(
      employees.slice(10, 20).map((employee) => employee.name),
    );
    expect(result.total).toBe(25);
    expect(result.totalPages).toBe(3);
    expect(result.currentPage).toBe(2);
    expect(result.start).toBe(11);
    expect(result.end).toBe(20);
  });

  it("searches the full list and clamps the page when the filtered list shrinks", () => {
    const result = paginateEmployeeRecords(
      employees,
      3,
      10,
      "employee 25",
      getSearchableValues,
    );

    expect(result.pageRecords).toEqual([{ name: "Employee 25" }]);
    expect(result.total).toBe(1);
    expect(result.totalPages).toBe(1);
    expect(result.currentPage).toBe(1);
    expect(result.pageRecordIndices).toEqual([24]);
    expect(result.start).toBe(1);
    expect(result.end).toBe(1);
  });

  it("returns no page for a search with no matching employees", () => {
    const result = paginateEmployeeRecords(
      employees,
      1,
      10,
      "not found",
      getSearchableValues,
    );

    expect(result.pageRecords).toEqual([]);
    expect(result.totalPages).toBe(0);
    expect(result.start).toBe(0);
    expect(result.end).toBe(0);
  });
});

type EmployeeDetailsPageOptions = {
  role?: string | null;
  reversalPagePermissions?: Record<string, boolean> | null;
  payrollMonth?: number;
  payrollYear?: number;
  employeeDetails?: unknown;
  employeeId?: string | null;
  sensitiveDetails?: unknown;
  employees?: unknown[];
  bankAccounts?: unknown[];
  payrollEligibility?: unknown;
  modalOpen?: boolean;
};

describe("Payroll employee rows-per-page control", () => {
  it.each(["Payroll Sheet", "Payslips"])(
    "%s keeps the existing options and reports the selected size",
    (label) => {
      const onPageSizeChange = vi.fn();
      const control = EmployeeRowsPerPageSelect({
        label,
        pageSize: 20,
        onPageSizeChange,
      });
      const select = findControlByAriaLabel(control, `${label} rows per page`);

      expect(select).toBeDefined();
      expect(
        React.Children.toArray(select?.props.children).map((option) =>
          React.isValidElement<{ value: number }>(option)
            ? option.props.value
            : null,
        ),
      ).toEqual([10, 20, 50, 100]);

      select?.props.onChange?.({ target: { value: "50" } });
      expect(onPageSizeChange).toHaveBeenCalledWith(50);
      select?.props.onChange?.({ target: { value: "25" } });
      expect(onPageSizeChange).toHaveBeenCalledTimes(1);
    },
  );
});

function renderPayrollPage(
  existingRuns: unknown[] = [],
  options: EmployeeDetailsPageOptions = {},
) {
  authState.role = options.role === undefined ? "CEO" : options.role;
  authState.reversalPagePermissions = options.reversalPagePermissions ?? null;
  hookState.values = [
    existingRuns,
    options.employees ?? [],
    options.bankAccounts ?? [],
    false,
    false,
    null,
    null,
    null,
    "",
    false,
    null,
    "",
    false,
    null,
    options.payrollMonth ?? 12,
    options.payrollYear ?? 2026,
    options.payrollEligibility ?? null,
    false,
    null,
    false,
    null,
    options.employeeDetails ?? null,
    null,
    false,
    null,
    [],
    "",
    false,
    null,
    "",
    "UNPAID",
    "",
    false,
    null,
    null,
    options.modalOpen ?? false,
    options.employeeId ?? null,
    options.sensitiveDetails ?? null,
    false,
    null,
  ];
  hookState.index = 0;
  hookState.refs = [];
  hookState.refIndex = 0;

  return PayrollPage();
}

function rerenderPayrollPage() {
  hookState.index = 0;
  hookState.refIndex = 0;
  return PayrollPage();
}

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("PayrollPage draft workflow", () => {
  const alertMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("alert", alertMock);
    vi.mocked(api.get).mockResolvedValue({
      data: { data: [] },
    } as never);
    vi.mocked(api.post).mockResolvedValue({
      data: {
        data: {
          id: "draft-id",
          payroll_month: 12,
          payroll_year: 2026,
          status: "DRAFT",
          items: [],
        },
      },
    } as never);
  });

  describe("PayrollPage salary payment workflow", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      vi.stubGlobal("alert", vi.fn());
      vi.stubGlobal("crypto", {
        randomUUID: vi
          .fn()
          .mockReturnValueOnce("salary-payment-key-0001")
          .mockReturnValueOnce("salary-payment-key-0002"),
      });
      vi.mocked(api.get).mockResolvedValue({
        data: { data: [] },
      } as never);
    });

    it("reuses the idempotency key when retrying an uncertain payment request", async () => {
      vi.mocked(api.post)
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          data: { data: { payment_status: "PAID" } },
        } as never);

      let page = renderPayrollPage(
        [
          {
            id: "run-id",
            payroll_month: 12,
            payroll_year: 2026,
            status: "POSTED",
            items: [
              {
                id: "item-id",
                payroll_run_id: "run-id",
                net_pay: 100,
                already_paid_amount: 0,
                remaining_payable: 100,
                payment_status: "PENDING",
                employee: { name: "Test Employee" },
              },
            ],
          },
        ],
        {
          bankAccounts: [
            {
              id: "bank-account-id",
              account_name: "Operating Bank",
              current_balance: 1000,
            },
          ],
        },
      );

      findButton(page, "View Items")?.props.onClick?.();
      page = rerenderPayrollPage();
      findButton(page, "Disburse")?.props.onClick?.();
      page = rerenderPayrollPage();
      const payoutButton = findButton(page, "Confirm Payout");
      expect(payoutButton).toBeDefined();

      await payoutButton?.props.onClick?.();
      await payoutButton?.props.onClick?.();

      expect(api.post).toHaveBeenCalledTimes(2);
      expect(api.post).toHaveBeenNthCalledWith(
        1,
        "/payroll/run-id/payments",
        {
          item_id: "item-id",
          bank_account_id: "bank-account-id",
          payment_mode: "BANK_TRANSFER",
          amount: 100,
        },
        { headers: { "Idempotency-Key": "salary-payment-key-0001" } },
      );
      expect(api.post).toHaveBeenNthCalledWith(
        2,
        "/payroll/run-id/payments",
        expect.any(Object),
        { headers: { "Idempotency-Key": "salary-payment-key-0001" } },
      );
    });
  });

  it("submits the selected month and year to the draft endpoint", async () => {
    const page = renderPayrollPage();
    const button = findButton(page, "Save Draft");

    expect(button).toBeDefined();
    button?.props.onClick?.();
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith("/payroll/draft", {
      month: 12,
      year: 2026,
    });
    expect(alertMock).toHaveBeenCalledWith(
      expect.stringContaining(
        "Payroll draft for December 2026 saved successfully",
      ),
    );
  });

  it("allows reopening a draft for the selected period", async () => {
    const page = renderPayrollPage([
      {
        id: "draft-id",
        payroll_month: 12,
        payroll_year: 2026,
        status: "DRAFT",
        items: [],
      },
    ]);
    const button = findButton(page, "Save Draft");

    button?.props.onClick?.();
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith("/payroll/draft", {
      month: 12,
      year: 2026,
    });
    expect(alertMock).toHaveBeenCalledWith(
      expect.stringContaining(
        "Payroll draft for December 2026 reopened successfully",
      ),
    );
  });

  it("does not send a draft request when another payroll status exists", async () => {
    const page = renderPayrollPage([
      {
        id: "approved-id",
        payroll_month: 12,
        payroll_year: 2026,
        status: "APPROVED",
        items: [],
      },
    ]);
    const button = findButton(page, "Save Draft");

    button?.props.onClick?.();
    await flushPromises();

    expect(api.post).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith(
      expect.stringContaining("status Approved already exists"),
    );
  });

  it("submits a required reason when reversing an eligible payroll run", async () => {
    let page = renderPayrollPage([
      {
        id: "posted-run",
        payroll_month: 12,
        payroll_year: 2026,
        status: "POSTED",
        total_gross: 100,
        total_deductions: 0,
        total_net_pay: 100,
        items: [],
      },
    ]);

    findButton(page, "Reverse")?.props.onClick?.();
    page = rerenderPayrollPage();
    const reasonField = findTextarea(page);
    expect(reasonField).toBeDefined();
    reasonField?.props.onChange?.({ target: { value: "Duplicate payroll" } });
    page = rerenderPayrollPage();
    await findButton(page, "Confirm Reversal")?.props.onClick?.();

    expect(api.post).toHaveBeenCalledWith("/payroll/posted-run/reverse", {
      reason: "Duplicate payroll",
    });
  });

  it("allows recalculating a posted payroll to add newly eligible employees", async () => {
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmMock);
    const page = renderPayrollPage(
      [
        {
          id: "posted-run",
          payroll_month: 12,
          payroll_year: 2026,
          status: "PARTIALLY_PAID",
          items: [],
        },
      ],
      {
        payrollEligibility: {
          eligible_employees: [],
          blocked_employees: [],
        },
      },
    );

    await findButton(page, "Calculate Payroll")?.props.onClick?.();

    expect(confirmMock).toHaveBeenCalledWith(
      expect.stringContaining("existing salaries and payment records"),
    );
    expect(api.post).toHaveBeenCalledWith("/payroll/calculate", {
      month: 12,
      year: 2026,
    });
  });

  it("submits an employee-level reversal with its own required reason", async () => {
    let page = renderPayrollPage(
      [
        {
          id: "posted-run",
          payroll_month: 12,
          payroll_year: 2026,
          status: "POSTED",
          items: [
            {
              id: "payroll-item",
              payroll_run_id: "posted-run",
              net_pay: 100,
              payment_status: "PENDING",
              employee: { name: "Test Employee" },
            },
          ],
        },
      ],
      {
        reversalPagePermissions: { EMPLOYEE_PAYROLL: true },
      },
    );

    findButton(page, "View Items")?.props.onClick?.();
    page = rerenderPayrollPage();
    const reverseItemButton = findButtonsExact(page, "Reverse").pop();
    expect(reverseItemButton).toBeDefined();
    reverseItemButton?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(findButton(page, "Confirm Employee Reversal")).toBeDefined();
    const reasonField = findTextarea(page);
    expect(reasonField).toBeDefined();
    reasonField?.props.onChange?.({
      target: { value: "Incorrect employee payroll" },
    });
    page = rerenderPayrollPage();
    await findButton(page, "Confirm Employee Reversal")?.props.onClick?.();

    expect(api.post).toHaveBeenCalledWith(
      "/payroll/posted-run/items/payroll-item/reverse",
      { reason: "Incorrect employee payroll" },
    );
  });

  it("shows Accountant payroll reversal when the permission is enabled", () => {
    const page = renderPayrollPage(
      [
        {
          id: "posted-run",
          payroll_month: 12,
          payroll_year: 2026,
          status: "POSTED",
          items: [],
        },
      ],
      {
        role: "ACCOUNTANT",
        reversalPagePermissions: { EMPLOYEE_PAYROLL: true },
      },
    );

    expect(findButton(page, "Reverse")).toBeDefined();
  });

  it("hides Accountant payroll reversal when the permission is disabled", () => {
    const page = renderPayrollPage(
      [
        {
          id: "posted-run",
          payroll_month: 12,
          payroll_year: 2026,
          status: "POSTED",
          items: [],
        },
      ],
      {
        role: "ACCOUNTANT",
        reversalPagePermissions: { EMPLOYEE_PAYROLL: false },
      },
    );

    expect(findButton(page, "Reverse")).toBeUndefined();
  });

  it("does not show an outstanding payable or disbursement after reversal", () => {
    let page = renderPayrollPage([
      {
        id: "reversed-run",
        payroll_month: 12,
        payroll_year: 2026,
        status: "REVERSED",
        total_gross: 100,
        total_deductions: 0,
        total_net_pay: 100,
        items: [
          {
            id: "reversed-item",
            payroll_run_id: "reversed-run",
            basic: 100,
            hra: 0,
            allowances: 0,
            gross_earnings: 100,
            pf_deduction: 0,
            total_deductions: 0,
            already_paid_amount: 40,
            remaining_payable: 60,
            net_pay: 100,
            payment_status: "PARTIALLY_PAID",
            employee: { name: "Test Employee" },
          },
        ],
      },
    ]);

    findButton(page, "View Items")?.props.onClick?.();
    page = rerenderPayrollPage();

    expect(findButton(page, "Disburse")).toBeUndefined();
    expect(getText(page)).toContain("Reversed");
    expect(getText(page)).toContain(formatINR(0));
  });

  it("renders selected-period payable days from the employment eligibility preview", () => {
    const page = renderPayrollPage(
      [
        {
          id: "november-draft",
          payroll_month: 11,
          payroll_year: 2026,
          status: "DRAFT",
          items: [],
        },
      ],
      {
        payrollMonth: 11,
        payrollYear: 2026,
        payrollEligibility: {
          month: 11,
          year: 2026,
          eligible_employees: [
            {
              id: "employee-id",
              employee_code: "EMP-0001",
              employee_id: "STAFF-001",
              name: "Test Employee",
              status: "INACTIVE",
              joining_date: "2026-01-01",
              basic_salary: 1000,
              hra: 100,
              allowances: 50,
              incentives: 0,
              deductions: 40,
              employment_days: 30,
              active_days: 19,
              paid_inactive_days: 0,
              unpaid_inactive_days: 11,
              payable_days: 19,
              calendar_days: 30,
            },
          ],
          blocked_employees: [],
        },
      },
    );

    expect(getText(page)).toContain(
      "Employees Included in Selected Payroll (1)",
    );
    expect(getText(page)).toContain("Employee ID: STAFF-001");
    expect(getText(page)).toContain("19 of 30 days payable");
    expect(getText(page)).toContain("Active Days19");
    expect(getText(page)).toContain("Paid Inactive Days0");
    expect(getText(page)).toContain("Unpaid Inactive Days11");
    expect(getText(page)).toContain(
      "LOP Deduction: Shown after Calculate Payroll",
    );
    expect(getText(page)).not.toContain("Prorated gross");
    expect(getText(page)).not.toContain(formatINR(728.33));
    expect(getText(page)).not.toContain(formatINR(0));
    expect(getText(page)).toContain("Test Employee");
  });

  it("shows persisted day breakdown and payable amount for a calculated run", () => {
    const page = renderPayrollPage([
      {
        id: "calculated-run",
        payroll_month: 11,
        payroll_year: 2026,
        status: "CALCULATED",
        total_gross: 855,
        total_deductions: 40,
        total_net_pay: 815,
        items: [
          {
            id: "payroll-item",
            employee: {
              name: "Test Employee",
              employee_code: "EMP-0001",
              employee_id: "STAFF-001",
            },
            active_days: 19,
            paid_inactive_days: 0,
            unpaid_inactive_days: 11,
            unpaid_salary_deduction: 495,
            basic: 633.33,
            hra: 126.67,
            allowances: 63.33,
            incentives: 31.67,
            gross_earnings: 855,
            other_deductions: 40,
            total_deductions: 40,
            advance_recovery: 0,
            net_pay: 815,
            payment_status: "PENDING",
          },
        ],
      },
    ]);

    findButton(page, "View Items")?.props.onClick?.();
    const detailsPage = rerenderPayrollPage();
    const text = getText(detailsPage);

    expect(text).toContain("Active Days");
    expect(text).toContain("Paid Inactive Days");
    expect(text).toContain("Unpaid Inactive Days");
    expect(text).toContain("LOP Deduction");
    expect(text).toContain("Final Net Payable Salary");
    expect(text).toContain("Total Deductions");
    expect(text).toContain("Employee ID: STAFF-001");
    expect(text).toContain(formatINR(495));
    expect(text).toContain(formatINR(815));
  });

  it("displays Employee ID in payroll payslip details", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "/payroll/run-id/payslips") {
        return {
          data: {
            data: {
              run: {
                id: "run-id",
                payroll_month: 12,
                payroll_year: 2026,
                status: "POSTED",
              },
              payslips: [
                {
                  employee: {
                    employee_code: "EMP-0001",
                    employee_id: "STAFF-001",
                    name: "Test Employee",
                  },
                  gross: 1000,
                  deductions: 40,
                  lop_deduction: 100,
                  advance_recovery: 25,
                  total_deductions: 165,
                  net_pay: 835,
                  salary_payment_history: {
                    employee_name: "Test Employee",
                    payroll_month: 12,
                    payroll_year: 2026,
                    net_payable_salary: 835,
                    total_paid_amount: 500,
                    remaining_amount: 335,
                    payment_status: "PARTIALLY_PAID",
                    payments: [
                      {
                        payment_date: "2026-12-05",
                        amount: 300,
                        payment_mode: "BANK_TRANSFER",
                        payment_reference: "PAY-1",
                        account_name: null,
                        refunded_amount: 0,
                        net_paid_amount: 300,
                        status: "PAID",
                      },
                      {
                        payment_date: "2026-12-15",
                        amount: 200,
                        payment_mode: "CASH",
                        payment_reference: null,
                        account_name: null,
                        refunded_amount: 0,
                        net_paid_amount: 200,
                        status: "PAID",
                      },
                    ],
                  },
                },
                {
                  employee: {
                    employee_code: "EMP-0002",
                    employee_id: "STAFF-002",
                    name: "Unpaid Employee",
                  },
                  net_pay: 800,
                  salary_payment_history: {
                    employee_name: "Unpaid Employee",
                    payroll_month: 12,
                    payroll_year: 2026,
                    net_payable_salary: 800,
                    total_paid_amount: 0,
                    remaining_amount: 800,
                    payment_status: "PENDING",
                    payments: [],
                  },
                },
              ],
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    let page = renderPayrollPage([
      {
        id: "run-id",
        payroll_month: 12,
        payroll_year: 2026,
        status: "POSTED",
        items: [],
      },
    ]);

    findButton(page, "Payslips")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();

    expect(getText(page)).toContain("STAFF-001");
    expect(getText(page)).toContain("Deductions");
    expect(getText(page)).toContain("LOP Deduction");
    expect(getText(page)).toContain("Total Deductions");
    expect(getText(page)).toContain("Final Net Payable Salary");
    expect(getText(page)).not.toContain("PF");
    expect(getText(page)).not.toContain("ESI");
    expect(getText(page)).not.toContain("TDS");

    findButtonsExact(page, "View")[0]?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(getText(page)).not.toContain("Salary Payment Details");
    expect(getText(page)).not.toContain("05 December 2026");
    expect(getText(page)).not.toContain("15 December 2026");

    findButton(page, "Close View")?.props.onClick?.();
    page = rerenderPayrollPage();
    findButtonsExact(page, "View")[1]?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(getText(page)).toContain("Unpaid Employee");
    expect(getText(page)).toContain(formatINR(800));
  });

  const employeeDetails = {
    id: "employee-id",
    employee_code: "EMP-0001",
    employee_id: "STAFF-001",
    name: "Test Employee",
    department: "Engineering",
    designation: "Developer",
    joining_date: "2026-01-01",
    status: "ACTIVE",
    basic_salary: 1000,
    hra: 100,
    allowances: 50,
    incentives: 0,
    deductions: 0,
  };

  it("submits a manually entered Employee ID when creating an employee", async () => {
    let page = renderPayrollPage();
    findButton(page, "Add Employee")?.props.onClick?.();
    page = rerenderPayrollPage();

    const form = findFormContainingText(page, "Employee ID *");
    expect(form).toBeDefined();
    const fields = findEmployeeFormFields(form);
    const textFields = fields.filter((field) => field.props.type === "text");
    textFields[0]?.props.onChange?.({ target: { value: "STAFF-001" } });
    textFields[1]?.props.onChange?.({ target: { value: "Test Employee" } });
    textFields[2]?.props.onChange?.({ target: { value: "Engineering" } });
    textFields[3]?.props.onChange?.({ target: { value: "Developer" } });
    fields
      .find((field) => field.props.type === "date")
      ?.props.onChange?.({ target: { value: "2026-01-01" } });
    fields
      .find((field) => field.type === "select")
      ?.props.onChange?.({ target: { value: "ACTIVE" } });

    page = rerenderPayrollPage();
    const submittedForm = findFormContainingText(page, "Employee ID *");
    await submittedForm?.props.onSubmit?.({ preventDefault: vi.fn() });

    expect(api.post).toHaveBeenCalledWith(
      "/employees",
      expect.objectContaining({
        employee_id: "STAFF-001",
        name: "Test Employee",
      }),
    );
  });

  it("shows Employee ID in the employee list and lets it be updated", async () => {
    const employee = { ...employeeDetails };
    vi.mocked(api.put).mockResolvedValue({ data: { data: employee } } as never);
    let page = renderPayrollPage([], { employees: [employee] });

    expect(getText(page)).toContain("Test Employee");
    expect(getText(page)).toContain("EMP-0001");
    expect(getText(page)).toContain("Employee ID: STAFF-001");

    findButton(page, "Edit")?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(getText(page)).toContain("Edit Employee");
    const form = findFormContainingText(page, "Employee ID");
    const employeeIdField = findEmployeeFormFields(form).find(
      (field) =>
        field.props.type === "text" && field.props.value === "STAFF-001",
    );
    employeeIdField?.props.onChange?.({ target: { value: "STAFF-002" } });
    page = rerenderPayrollPage();
    const submittedForm = findFormContainingText(page, "Employee ID");
    await submittedForm?.props.onSubmit?.({ preventDefault: vi.fn() });

    expect(api.put).toHaveBeenCalledWith(
      "/employees/employee-id",
      expect.objectContaining({ employee_id: "STAFF-002" }),
    );
  });

  it("shows salary payment history across payroll months in employee details", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "/employees/employee-id") {
        return { data: { data: employeeDetails } } as never;
      }
      if (url === "/payroll/employee/employee-id/payment-history") {
        return {
          data: {
            data: {
              employee_name: "Test Employee",
              total_paid_amount: 750,
              payrolls: [
                {
                  payroll_month: 12,
                  payroll_year: 2026,
                  net_payable_salary: 1000,
                  total_paid_amount: 750,
                  remaining_amount: 250,
                  payment_status: "PARTIALLY_PAID",
                  payments: [
                    {
                      payment_date: "2026-12-05",
                      amount: 500,
                      payment_mode: "BANK_TRANSFER",
                      payment_reference: "PAY-1",
                      account_name: "Operating Bank",
                      refunded_amount: 0,
                      net_paid_amount: 500,
                      status: "PAID",
                    },
                    {
                      payment_date: "2026-12-15",
                      amount: 250,
                      payment_mode: "CASH",
                      payment_reference: null,
                      account_name: null,
                      refunded_amount: 0,
                      net_paid_amount: 250,
                      status: "PAID",
                    },
                  ],
                },
              ],
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });
    let page = renderPayrollPage([], {
      employees: [employeeDetails],
    });

    findButton(page, "View Details")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();

    const text = getText(page);
    expect(text).toContain("Salary Payment History");
    expect(text).toContain("05 December 2026");
    expect(text).toContain("15 December 2026");
    expect(text).toContain("12 / 2026");
    expect(text).toContain("Total Salary Paid");
    expect(text).toContain("PAY-1");
  });

  it("opens payroll payment details for multiple partial payments", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "/payroll/run-id/items/item-id/payments") {
        return {
          data: {
            data: {
              employee_name: "Test Employee",
              payroll_month: 12,
              payroll_year: 2026,
              net_payable_salary: 1000,
              total_paid_amount: 750,
              remaining_amount: 250,
              payment_status: "PARTIALLY_PAID",
              payments: [
                {
                  payment_date: "2026-12-05",
                  amount: 500,
                  payment_mode: "BANK_TRANSFER",
                  payment_reference: "PAY-1",
                  account_name: "Operating Bank",
                  refunded_amount: 0,
                  net_paid_amount: 500,
                  status: "PAID",
                },
                {
                  payment_date: "2026-12-15",
                  amount: 250,
                  payment_mode: "CASH",
                  payment_reference: null,
                  account_name: null,
                  refunded_amount: 0,
                  net_paid_amount: 250,
                  status: "PAID",
                },
              ],
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });
    let page = renderPayrollPage([
      {
        id: "run-id",
        payroll_month: 12,
        payroll_year: 2026,
        status: "PARTIALLY_PAID",
        items: [
          {
            id: "item-id",
            payroll_run_id: "run-id",
            employee: { name: "Test Employee" },
            basic: 1000,
            hra: 0,
            allowances: 0,
            gross_earnings: 1000,
            pf_deduction: 0,
            net_pay: 1000,
            payment_status: "PARTIALLY_PAID",
            already_paid_amount: 750,
            remaining_payable: 250,
          },
        ],
      },
    ]);

    findButton(page, "View Items")?.props.onClick?.();
    page = rerenderPayrollPage();
    findButton(page, "Payments")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();

    const text = getText(page);
    expect(text).toContain("Salary Payment Details");
    expect(text).toContain("05 December 2026");
    expect(text).toContain("15 December 2026");
    expect(text).toContain("12 / 2026");
    expect(text).toContain("Total Paid Amount");
    expect(text).toContain("Remaining Amount");
    expect(text).toContain("PAY-1");
  });

  it("records an individual salary refund through the linked Cash/Bank workflow", async () => {
    vi.stubGlobal("crypto", {
      randomUUID: vi.fn().mockReturnValue("salary-refund-key-0001"),
    });
    const history = {
      employee_name: "Test Employee",
      payroll_month: 12,
      payroll_year: 2026,
      net_payable_salary: 100,
      total_paid_amount: 100,
      remaining_amount: 0,
      payment_status: "PAID",
      payments: [
        {
          salary_payment_id: "salary-payment-id",
          payment_date: "2026-12-05",
          amount: 100,
          payment_mode: "BANK_TRANSFER",
          payment_reference: "PAY-1",
          account_name: "Operating Bank",
          refunded_amount: 0,
          net_paid_amount: 100,
          status: "PAID",
        },
      ],
    };
    const run = {
      id: "run-id",
      payroll_month: 12,
      payroll_year: 2026,
      status: "PAID",
      items: [
        {
          id: "item-id",
          payroll_run_id: "run-id",
          employee: { name: "Test Employee" },
          net_pay: 100,
          payment_status: "PAID",
        },
      ],
    };
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === "/accounts") {
        return {
          data: { data: [{ id: "salary-payable-id", code: "2200" }] },
        } as never;
      }
      if (url === "/payroll/run-id/items/item-id/payments") {
        return { data: { data: history } } as never;
      }
      if (url === "/payroll/run-id") {
        return { data: { data: run } } as never;
      }
      return { data: { data: [] } } as never;
    });
    vi.mocked(api.post).mockResolvedValue({
      data: { data: { message: "Cash/Bank transaction posted successfully" } },
    } as never);

    let page = renderPayrollPage([run], {
      bankAccounts: [
        {
          id: "bank-account-id",
          account_name: "Operating Bank",
          current_balance: 1000,
          is_active: true,
        },
      ],
    });
    findButton(page, "View Items")?.props.onClick?.();
    page = rerenderPayrollPage();
    findButton(page, "Payments")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();

    findButton(page, "Refund")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();
    expect(getText(page)).toContain("Reverse Salary Payment");
    expect(getText(page)).toContain("Remaining Refundable");
    expect(getText(page)).toContain("Test Employee");

    findControlByAriaLabel(page, "Salary refund reason")?.props.onChange?.({
      target: { value: "Incorrect payment" },
    });
    page = rerenderPayrollPage();
    const refundForm = findFormContainingText(page, "Confirm Refund");
    await refundForm?.props.onSubmit?.({ preventDefault: vi.fn() });

    expect(api.post).toHaveBeenCalledWith(
      "/cash-bank/accounts/bank-account-id/transactions",
      expect.objectContaining({
        type: "RECEIPT",
        contra_account_id: "salary-payable-id",
        amount: 100,
        description: expect.stringContaining("Incorrect payment"),
        idempotency_key: "salary-refund-key-0001",
        salary_payment_id: "salary-payment-id",
      }),
    );
    expect(getText(rerenderPayrollPage())).not.toContain(
      "Reverse Salary Payment",
    );
  });

  const sensitiveDetails = {
    pan: "TESTPAN123",
    uan: "TEST-UAN",
    esi_number: "TEST-ESI",
    bank_name: "Test Bank",
    bank_account_number: "TEST-ACCOUNT",
    bank_ifsc: "TESTIFSC",
  };

  it("masks sensitive fields by default and offers reveal only to CEO and Accountant", () => {
    const ceoPage = renderPayrollPage([], {
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });

    expect(getText(ceoPage)).toContain("********");
    expect(getText(ceoPage)).toContain("STAFF-001");
    expect(getText(ceoPage)).toContain("Employee ID");
    expect(getText(ceoPage)).not.toContain(sensitiveDetails.pan);
    expect(findButton(ceoPage, "View Full Details")).toBeDefined();

    const accountantPage = renderPayrollPage([], {
      role: "ACCOUNTANT",
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });
    expect(findButton(accountantPage, "View Full Details")).toBeDefined();

    const otherRolePage = renderPayrollPage([], {
      role: "ADMIN",
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });
    expect(findButton(otherRolePage, "View Full Details")).toBeUndefined();
    expect(getText(otherRolePage)).toContain("********");
  });

  it("reveals details after the authorized request and hides them on demand", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url.endsWith("/sensitive-details")) {
        return { data: { data: sensitiveDetails } } as never;
      }
      return { data: { data: [] } } as never;
    });

    let page = renderPayrollPage([], {
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });
    findButton(page, "View Full Details")?.props.onClick?.();
    await flushPromises();

    expect(api.get).toHaveBeenCalledWith(
      "/employees/employee-id/sensitive-details",
    );
    page = rerenderPayrollPage();
    expect(getText(page)).toContain(sensitiveDetails.pan);
    expect(findButton(page, "Hide Details")).toBeDefined();

    findButton(page, "Hide Details")?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(getText(page)).not.toContain(sensitiveDetails.pan);
    expect(getText(page)).toContain("********");
  });

  it("clears revealed details when the employee modal closes or employee changes", async () => {
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url.endsWith("/sensitive-details")) {
        return { data: { data: sensitiveDetails } } as never;
      }
      if (url === "/employees/employee-2") {
        return {
          data: {
            data: {
              ...employeeDetails,
              employee_code: "EMP-0002",
              name: "Second Employee",
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const employees = [
      {
        id: "employee-2",
        employee_code: "EMP-0002",
        employee_id: "STAFF-002",
        name: "Second Employee",
        department: "Engineering",
        designation: "Developer",
        status: "ACTIVE",
        basic_salary: 1000,
        hra: 100,
        allowances: 50,
        incentives: 0,
      },
    ];
    let page = renderPayrollPage([], {
      employeeDetails,
      employeeId: "employee-id",
      employees,
      modalOpen: true,
      sensitiveDetails,
    });

    expect(getText(page)).toContain("Employee ID: STAFF-002");
    findButton(page, "View Details")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();
    expect(getText(page)).not.toContain(sensitiveDetails.pan);
    expect(getText(page)).toContain("********");

    findButton(page, "View Full Details")?.props.onClick?.();
    await flushPromises();
    page = rerenderPayrollPage();
    expect(getText(page)).toContain(sensitiveDetails.pan);

    const closeButton = findButtonByAriaLabel(page, "Close employee details");
    closeButton?.props.onClick?.();
    page = rerenderPayrollPage();
    expect(getText(page)).not.toContain(sensitiveDetails.pan);
  });

  it("shows the specific authorization error without leaking API details", async () => {
    vi.mocked(api.get).mockRejectedValue({
      response: {
        status: 403,
        data: { message: "ciphertext-specific failure" },
      },
    });
    const page = renderPayrollPage([], {
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });

    findButton(page, "View Full Details")?.props.onClick?.();
    await flushPromises();
    const updatedPage = rerenderPayrollPage();

    expect(getText(updatedPage)).toContain(
      "Your account is not authorized to view sensitive details.",
    );
    expect(getText(updatedPage)).not.toContain("ciphertext-specific failure");
  });

  it("does not misreport a server/decryption failure as an access error", async () => {
    vi.mocked(api.get).mockRejectedValue({
      response: {
        status: 500,
        data: { message: "ciphertext-specific failure" },
      },
    });
    const page = renderPayrollPage([], {
      employeeDetails,
      employeeId: "employee-id",
      modalOpen: true,
    });

    findButton(page, "View Full Details")?.props.onClick?.();
    await flushPromises();
    const updatedPage = rerenderPayrollPage();

    expect(getText(updatedPage)).toContain(
      "Sensitive details are unavailable. Please try again or contact your administrator.",
    );
    expect(getText(updatedPage)).not.toContain("not authorized");
    expect(getText(updatedPage)).not.toContain("ciphertext-specific failure");
  });
});
