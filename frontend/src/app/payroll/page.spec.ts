import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../../lib/api";
import { formatINR } from "../../lib/format";
import PayrollPage from "./page";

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
  },
  getApiErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
}));

vi.mock("../../store/auth.store", () => ({
  useAuthStore: vi.fn(
    (selector: (state: {
      user: {
        role: string;
        reversal_page_permissions?: Record<string, boolean> | null;
      } | null;
    }) => unknown) =>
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

function findTextarea(
  node: React.ReactNode,
): React.ReactElement<{
  onChange?: (event: { target: { value: string } }) => void;
}> | undefined {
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

function renderPayrollPage(
  existingRuns: unknown[] = [],
  options: EmployeeDetailsPageOptions = {},
) {
  authState.role = options.role === undefined ? "CEO" : options.role;
  authState.reversalPagePermissions =
    options.reversalPagePermissions ?? null;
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
    expect(getText(page)).toContain("19 of 30 days payable");
    expect(getText(page)).toContain("Active Days19");
    expect(getText(page)).toContain("Paid Inactive Days0");
    expect(getText(page)).toContain("Unpaid Inactive Days11");
    expect(getText(page)).toContain(
      "Unpaid Salary Deduction: Shown after Calculate Payroll",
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
    expect(text).toContain("Unpaid Salary Deduction");
    expect(text).toContain("Final Payable Salary");
    expect(text).toContain(formatINR(495));
    expect(text).toContain(formatINR(815));
  });

  const employeeDetails = {
    employee_code: "EMP-0001",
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
