"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import Sidebar from "../../../components/Sidebar";
import Header from "../../../components/Header";
import {
  formatINR,
  getBusinessDateInputValue,
} from "../../../lib/format";
import api from "../../../lib/api";
import {
  Plus,
  Trash2,
  ArrowLeft,
  Save,
  Send,
  AlertTriangle,
} from "lucide-react";

interface Customer {
  id: string;
  name: string;
  state?: string;
  gstin?: string;
  billing_address?: string;
  state_code?: string | number;
}

interface ActiveFinancialYear {
  name: string;
  start_date: string;
  end_date: string;
}

interface ApiError {
  response?: {
    data?: {
      error?: { message?: string };
      message?: string;
    };
  };
}

interface LineItem {
  description: string;
  hsn_sac: string;
  quantity: number | "";
  unit: string;
  unit_price: number | "";
  discount_percent: number | "";
  discount_amount: number;
  tax_rate: number | "" | "OTHER";
  custom_tax_rate: number | "";
  cess_rate: number | "";
}

const MAX_UNIT_PRICE = 5_000_000;
const RATE_RANGE_ERROR = "Rate must be between ₹1 and ₹50,00,000.";
const RATE_PRECISION_ERROR = "Rate must have no more than 2 decimal places.";
const DISCOUNT_RANGE_ERROR = "Discount must be between 1% and 100%.";
const CUSTOM_GST_RANGE_ERROR =
  "Custom GST must be between 0% and 100% with no more than 2 decimal places.";
const CUSTOM_GST_REQUIRED_ERROR =
  "Enter a custom GST percentage when Other is selected.";
const HSN_SAC_ERROR = "HSN/SAC must contain exactly 6 digits.";
const QUANTITY_ERROR = "Quantity must be between 1 and 100.";
const QUANTITY_MAX_ERROR = "Quantity cannot exceed 100.";
const hasAtMostTwoDecimalPlaces = (value: number) =>
  Number.isFinite(value) &&
  !/[eE]/.test(String(value)) &&
  (String(value).split(".")[1]?.length ?? 0) <= 2;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const dateOnly = (value: string) => value.slice(0, 10);

const formatFinancialYearDate = (value: string) => {
  const [year, month, day] = dateOnly(value).split("-");
  return `${day}-${MONTH_NAMES[Number(month) - 1]}-${year}`;
};

const financialYearDateError = (
  fieldName: "Invoice Date" | "Due Date" | "Supply Date",
  value: string,
  financialYear: ActiveFinancialYear,
) => {
  const date = dateOnly(value);
  const startDate = dateOnly(financialYear.start_date);
  const endDate = dateOnly(financialYear.end_date);
  if (date < startDate || date > endDate) {
    return `${fieldName} must be within the active Financial Year (${formatFinancialYearDate(financialYear.start_date)} to ${formatFinancialYearDate(financialYear.end_date)}).`;
  }
  return "";
};

const shiftDate = (value: string, days: number) => {
  const date = new Date(`${dateOnly(value)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const getHsnSacError = (value: string) => {
  if (!value) return "";
  if (/\p{L}/u.test(value)) return "Letters are not allowed in HSN/SAC; enter numbers only.";
  if (/\s/u.test(value)) return "Spaces are not allowed in HSN/SAC.";
  if (/[^0-9]/u.test(value)) return "Special characters are not allowed in HSN/SAC.";
  if (value.length > 6) return "HSN/SAC cannot exceed 6 digits.";
  if (value.length !== 6) return HSN_SAC_ERROR;
  return "";
};

const INDIAN_STATES = [
  { code: "33", name: "Tamil Nadu" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "18", name: "Assam" },
  { code: "10", name: "Bihar" },
  { code: "22", name: "Chhattisgarh" },
  { code: "30", name: "Goa" },
  { code: "24", name: "Gujarat" },
  { code: "06", name: "Haryana" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "20", name: "Jharkhand" },
  { code: "29", name: "Karnataka" },
  { code: "32", name: "Kerala" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "27", name: "Maharashtra" },
  { code: "14", name: "Manipur" },
  { code: "17", name: "Meghalaya" },
  { code: "15", name: "Mizoram" },
  { code: "13", name: "Nagaland" },
  { code: "21", name: "Odisha" },
  { code: "03", name: "Punjab" },
  { code: "08", name: "Rajasthan" },
  { code: "11", name: "Sikkim" },
  { code: "36", name: "Telangana" },
  { code: "16", name: "Tripura" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "05", name: "Uttarakhand" },
  { code: "19", name: "West Bengal" },
  { code: "07", name: "Delhi" },
  { code: "01", name: "Jammu and Kashmir" },
  { code: "38", name: "Ladakh" },
  { code: "34", name: "Puducherry" },
  { code: "04", name: "Chandigarh" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "31", name: "Lakshadweep" },
];

const GST_UNITS = [
  { code: "NOS", label: "NOS - Numbers" },
  { code: "PCS", label: "PCS - Pieces" },
  { code: "MONTH", label: "MONTH - Months" },
  { code: "HRS", label: "HRS - Hours" },
  { code: "SET", label: "SET - Sets" },
  { code: "KGS", label: "KGS - Kilograms" },
  { code: "BOX", label: "BOX - Boxes" },
  { code: "MTR", label: "MTR - Meters" },
];

export default function NewInvoicePage() {
  const router = useRouter();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerSearchValue, setCustomerSearchValue] = useState("");
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [customerSearchError, setCustomerSearchError] = useState("");
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  const [activeCustomerSuggestionIndex, setActiveCustomerSuggestionIndex] = useState(-1);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [activeFinancialYear, setActiveFinancialYear] = useState<ActiveFinancialYear | null>(null);
  const [activeFinancialYearError, setActiveFinancialYearError] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [poReferenceNumber, setPoReferenceNumber] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [supplyDate, setSupplyDate] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [isReverseCharge, setIsReverseCharge] = useState(false);
  const [notes, setNotes] = useState("");
  const [terms, setTerms] = useState("");

  const [invoiceDiscount, setInvoiceDiscount] = useState<number | "">(0);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [formError, setFormError] = useState("");

  const [items, setItems] = useState<LineItem[]>([
    {
      description: "",
      hsn_sac: "",
      quantity: "",
      unit: "",
      unit_price: "",
      discount_percent: "",
      discount_amount: 0,
      tax_rate: "",
      custom_tax_rate: "",
      cess_rate: "",
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const customerSearchContainerRef = useRef<HTMLDivElement | null>(null);
  const duplicateCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const duplicateCheckRequestRef = useRef(0);

  const isDuplicateNumberError = (
    field: "po_reference_number" | "invoice_number",
    message?: string,
  ) =>
    field === "po_reference_number"
      ? Boolean(message?.includes("already exists in a posted invoice."))
      : Boolean(message?.includes("is already posted. Please enter a different invoice number."));

  const getDuplicateNumberErrors = async (
    poValue: string,
    invoiceValue: string,
  ): Promise<{ po_reference_number?: string; invoice_number?: string }> => {
    const response = await api.get("/invoices/validate-duplicates", {
      params: {
        po_reference_number: poValue.trim() || undefined,
        invoice_number: invoiceValue.trim() || undefined,
      },
    });
    const result = response.data?.data;
    if (
      typeof result?.po_reference_number_duplicate !== "boolean" ||
      typeof result?.invoice_number_duplicate !== "boolean"
    ) {
      throw new Error("Duplicate validation response is invalid.");
    }

    return {
      ...(result.po_reference_number_duplicate && poValue.trim()
        ? {
            po_reference_number: `PO / Reference Number ${poValue.trim()} already exists in a posted invoice.`,
          }
        : {}),
      ...(result.invoice_number_duplicate && invoiceValue.trim()
        ? {
            invoice_number: `Invoice Number ${invoiceValue.trim()} is already posted. Please enter a different invoice number.`,
          }
        : {}),
    };
  };

  const applyDuplicateNumberErrors = (
    duplicateErrors: {
      po_reference_number?: string;
      invoice_number?: string;
    },
  ) => {
    setErrors((previous) => {
      const next = { ...previous };
      for (const field of [
        "po_reference_number",
        "invoice_number",
      ] as const) {
        if (duplicateErrors[field]) {
          next[field] = duplicateErrors[field];
        } else if (isDuplicateNumberError(field, next[field])) {
          delete next[field];
        }
      }
      return next;
    });
  };

  const scheduleDuplicateNumberCheck = (
    poValue: string,
    invoiceValue: string,
    delay = 350,
  ) => {
    duplicateCheckRequestRef.current += 1;
    const requestId = duplicateCheckRequestRef.current;
    if (duplicateCheckTimerRef.current) {
      clearTimeout(duplicateCheckTimerRef.current);
    }
    duplicateCheckTimerRef.current = setTimeout(async () => {
      try {
        const duplicateErrors = await getDuplicateNumberErrors(
          poValue,
          invoiceValue,
        );
        if (requestId !== duplicateCheckRequestRef.current) return;
        applyDuplicateNumberErrors(duplicateErrors);
        setFormError((current) =>
          current.startsWith("Unable to validate duplicate invoice numbers.")
            ? ""
            : current,
        );
      } catch (error: unknown) {
        if (requestId !== duplicateCheckRequestRef.current) return;
        console.error("Unable to validate invoice number duplicates:", error);
        const detail =
          error instanceof Error ? ` ${error.message}` : "";
        setFormError(
          `Unable to validate duplicate invoice numbers.${detail}`,
        );
      }
    }, delay);
  };

  useEffect(
    () => () => {
      if (duplicateCheckTimerRef.current) {
        clearTimeout(duplicateCheckTimerRef.current);
      }
      duplicateCheckRequestRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    let active = true;
    let activeYearRequest = 0;
    const loadActiveFinancialYear = async () => {
      const request = ++activeYearRequest;
      try {
        const res = await api.get("/company/financial-years/active");
        if (!active || request !== activeYearRequest) return;
        const financialYear = res.data?.data as ActiveFinancialYear | null;
        if (!financialYear?.start_date || !financialYear?.end_date) {
          setActiveFinancialYear(null);
          setActiveFinancialYearError("No active Financial Year is configured.");
          return;
        }
        setActiveFinancialYear(financialYear);
        setInvoiceDate(
          (currentDate) => currentDate || getBusinessDateInputValue(),
        );
        setActiveFinancialYearError("");
      } catch {
        if (active && request === activeYearRequest) {
          setActiveFinancialYear(null);
          setActiveFinancialYearError("Unable to load the active Financial Year.");
        }
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void loadActiveFinancialYear();
      }
    };

    void loadActiveFinancialYear();
    window.addEventListener("focus", loadActiveFinancialYear);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    const refreshInterval = window.setInterval(
      () => void loadActiveFinancialYear(),
      60_000,
    );

    return () => {
      active = false;
      window.removeEventListener("focus", loadActiveFinancialYear);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.clearInterval(refreshInterval);
    };
  }, []);

  useEffect(() => {
    const searchTerm = customerSearchValue.trim();
    if (searchTerm.length < 2) return;

    let active = true;

    const timeout = window.setTimeout(async () => {
      try {
        const response = await api.get("/customers", {
          params: { search: searchTerm, page: 1, limit: 10 },
        });
        if (!Array.isArray(response.data?.data)) {
          throw new Error("Customers response has an invalid structure.");
        }
        if (active) {
          setCustomers(response.data.data);
          setActiveCustomerSuggestionIndex(-1);
        }
      } catch (error: unknown) {
        if (!active) return;
        if (axios.isAxiosError(error) && !error.response) {
          setCustomerSearchError(
            "Unable to connect to the server. Check that the backend API is running and try again.",
          );
        } else {
          const requestError =
            typeof error === "object" && error !== null
              ? (error as ApiError)
              : {};
          setCustomerSearchError(
            requestError.response?.data?.error?.message ||
              requestError.response?.data?.message ||
              (error instanceof Error
                ? error.message
                : "Unable to search customers."),
          );
        }
      } finally {
        if (active) setCustomerSearchLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [customerSearchValue]);

  useEffect(() => {
    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (
        customerSearchContainerRef.current &&
        !customerSearchContainerRef.current.contains(event.target as Node)
      ) {
        setShowCustomerSuggestions(false);
      }
    };

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () =>
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
  }, []);

  const handleCustomerChange = (customer: Customer) => {
    setSelectedCustomerId(customer.id);
    setSelectedCustomer(customer);
    setCustomerSearchValue("");
    setCustomers([]);
    setCustomerSearchLoading(false);
    setCustomerSearchError("");
    setShowCustomerSuggestions(false);
    setActiveCustomerSuggestionIndex(-1);
    if (customer.state) {
      setPlaceOfSupply(customer.state);
    }
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy.customer_id;
      return copy;
    });
    if (errors.customer_id) setFormError("");
  };

  const financialYearStart = activeFinancialYear
    ? dateOnly(activeFinancialYear.start_date)
    : undefined;
  const financialYearEnd = activeFinancialYear
    ? dateOnly(activeFinancialYear.end_date)
    : undefined;
  const invoiceDateDueMinimum = invoiceDate ? shiftDate(invoiceDate, 1) : financialYearStart;
  const dueDateMinimum =
    financialYearStart && invoiceDateDueMinimum && invoiceDateDueMinimum < financialYearStart
      ? financialYearStart
      : invoiceDateDueMinimum;
  // Inter-state supply if Place of Supply is not Tamil Nadu (Code 33)
  const isInterState = placeOfSupply !== "Tamil Nadu";

  const addItem = () => {
    setItems([
      ...items,
      {
        description: "",
        hsn_sac: "",
        quantity: "",
        unit: "",
        unit_price: "",
        discount_percent: "",
        discount_amount: 0,
        tax_rate: "",
        custom_tax_rate: "",
        cess_rate: "",
      },
    ]);
  };

  const removeItem = (idx: number) => {
    if (items.length === 1) return;
    setItems(items.filter((_, i) => i !== idx));
    setErrors((previous) =>
      Object.entries(previous).reduce<{ [key: string]: string }>(
        (next, [key, message]) => {
          const match = key.match(/^item_(\d+)_(.+)$/);
          if (!match) {
            next[key] = message;
            return next;
          }

          const itemIndex = Number(match[1]);
          if (itemIndex !== idx) {
            const adjustedIndex = itemIndex > idx ? itemIndex - 1 : itemIndex;
            next[`item_${adjustedIndex}_${match[2]}`] = message;
          }
          return next;
        },
        {},
      ),
    );
  };

  const updateItem = (idx: number, field: keyof LineItem, val: LineItem[keyof LineItem]) => {
    if (field === "hsn_sac") {
      const hsnValue = typeof val === "string" ? val : String(val);
      const hsnError = getHsnSacError(hsnValue);
      const updated = [...items];
      updated[idx] = {
        ...updated[idx],
        hsn_sac: hsnValue.replace(/\D/g, "").slice(0, 6),
      };
      setItems(updated);
      setErrors((prev) => {
        const copy = { ...prev };
        const errorKey = `item_${idx}_hsn_sac`;
        delete copy[errorKey];
        if (hsnError) copy[errorKey] = hsnError;
        return copy;
      });
      return;
    }

    if (field === "quantity" && Number(val) > 100) {
      setErrors((prev) => ({
        ...prev,
        [`item_${idx}_quantity`]: QUANTITY_MAX_ERROR,
      }));
      return;
    }

    if (field === "unit_price" && val !== "") {
      const rate = Number(val);
      const rateError =
        !Number.isFinite(rate) || rate < 1 || rate > MAX_UNIT_PRICE
          ? RATE_RANGE_ERROR
          : !hasAtMostTwoDecimalPlaces(rate)
            ? RATE_PRECISION_ERROR
            : "";
      if (rateError) {
        setErrors((prev) => ({
          ...prev,
          [`item_${idx}_unit_price`]: rateError,
        }));
        return;
      }
    }

    if (field === "discount_percent" && val !== "") {
      const discountPercent = Number(val);
      const discountError =
        !Number.isFinite(discountPercent) ||
        discountPercent < 1 ||
        discountPercent > 100
          ? DISCOUNT_RANGE_ERROR
          : !hasAtMostTwoDecimalPlaces(discountPercent)
            ? "Discount percentage must have no more than 2 decimal places."
            : "";
      if (discountError) {
        setErrors((prev) => ({
          ...prev,
          [`item_${idx}_discount_percent`]: discountError,
        }));
        return;
      }
    }

    if (field === "custom_tax_rate" && val !== "") {
      const customRate = Number(val);
      if (
        !Number.isFinite(customRate) ||
        customRate < 0 ||
        customRate > 100 ||
        !hasAtMostTwoDecimalPlaces(customRate)
      ) {
        setErrors((prev) => ({
          ...prev,
          [`item_${idx}_custom_tax_rate`]: CUSTOM_GST_RANGE_ERROR,
        }));
        return;
      }
    }

    const updated = [...items];
    updated[idx] = { ...updated[idx], [field]: val };
    setItems(updated);
    setErrors((prev) => {
      const copy = { ...prev };
      const errorKey = `item_${idx}_${field}`;
      delete copy[errorKey];
      if (field === "tax_rate") {
        const customGstErrorKey = `item_${idx}_custom_tax_rate`;
        if (val !== "OTHER") {
          delete copy[customGstErrorKey];
        } else if (updated[idx].custom_tax_rate === "") {
          copy[customGstErrorKey] = CUSTOM_GST_REQUIRED_ERROR;
        }
      }
      if (
        field === "custom_tax_rate" &&
        val === "" &&
        items[idx].tax_rate === "OTHER"
      ) {
        copy[errorKey] = CUSTOM_GST_REQUIRED_ERROR;
      }

      if (
        field === "quantity" &&
        (val === "" ||
          !Number.isInteger(Number(val)) ||
          Number(val) < 1 ||
          Number(val) > 100)
      ) {
        copy[errorKey] = QUANTITY_ERROR;
      }
      if (field === "cess_rate" && val !== "") {
        const cessRate = Number(val);
        if (!Number.isFinite(cessRate) || cessRate < 0 || cessRate > 20) {
          copy[errorKey] = "Cess must be between 0% and 20%.";
        }
      }
      return copy;
    });
  };

  const dueDateError = (invoiceDateValue: string, dueDateValue: string) => {
    if (!dueDateValue) return "Please enter the due date.";
    if (activeFinancialYear) {
      const rangeError = financialYearDateError("Due Date", dueDateValue, activeFinancialYear);
      if (rangeError) return rangeError;
    }
    if (invoiceDateValue && dueDateValue <= invoiceDateValue) {
      return "Due Date must be later than Invoice Date.";
    }
    return "";
  };

  // Defined Calculation Order (SRS Section 4.3):
  // 1. Line subtotal = Qty * Unit Price
  // 2. Line discount = percent or amount
  // 3. Line Taxable Value = Line subtotal - Line discount
  // 4. GST & Cess calculated on Line Taxable Value
  // 5. Invoice-level discount (if any) deducted from taxable amount
  // 6. Rounding adjustment to nearest integer
  let grossSubtotal = 0;
  let totalLineDiscounts = 0;
  let lineTaxableSum = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalCess = 0;
  const taxableLines: { taxableValue: number; taxRate: number; cessRate: number }[] = [];

  items.forEach((itm) => {
    const qty = Number(itm.quantity) || 0;
    const rate = Number(itm.unit_price) || 0;
    const lineSub = Number((qty * rate).toFixed(2));
    const discPct = Number(itm.discount_percent) || 0;
    const lineDisc =
      discPct > 0
        ? Number(((lineSub * discPct) / 100).toFixed(2))
        : Number((Number(itm.discount_amount) || 0).toFixed(2));
    const taxable = Math.max(0, Number((lineSub - lineDisc).toFixed(2)));
    const taxRate =
      itm.tax_rate === "OTHER"
        ? Number(itm.custom_tax_rate) || 0
        : Number(itm.tax_rate) || 0;
    const cessRate = Number(itm.cess_rate) || 0;

    grossSubtotal += lineSub;
    totalLineDiscounts += lineDisc;
    lineTaxableSum += taxable;
    taxableLines.push({ taxableValue: taxable, taxRate, cessRate });
  });

  const invoiceDisc = Math.max(0, Number(invoiceDiscount) || 0);
  let remainingInvoiceDiscount = invoiceDisc;
  taxableLines.forEach((line, index) => {
    const discountShare =
      index === taxableLines.length - 1
        ? remainingInvoiceDiscount
        : lineTaxableSum > 0
          ? Number(((line.taxableValue / lineTaxableSum) * invoiceDisc).toFixed(2))
          : 0;
    remainingInvoiceDiscount = Number(
      (remainingInvoiceDiscount - discountShare).toFixed(2),
    );
    const taxableValue = Number((line.taxableValue - discountShare).toFixed(2));
    const cgst = isInterState
      ? 0
      : Number(((taxableValue * (line.taxRate / 2)) / 100).toFixed(2));
    const sgst = isInterState
      ? 0
      : Number(((taxableValue * (line.taxRate / 2)) / 100).toFixed(2));
    const igst = isInterState
      ? Number(((taxableValue * line.taxRate) / 100).toFixed(2))
      : 0;
    const cess = Number(((taxableValue * line.cessRate) / 100).toFixed(2));
    totalCgst += cgst;
    totalSgst += sgst;
    totalIgst += igst;
    totalCess += cess;
  });

  const finalTaxableSubtotal = Math.max(
    0,
    Number((lineTaxableSum - invoiceDisc).toFixed(2)),
  );
  const recipientReverseChargeLiability =
    totalCgst + totalSgst + totalIgst + totalCess;
  const rawTotal =
    finalTaxableSubtotal +
    (isReverseCharge ? 0 : totalCgst + totalSgst + totalIgst + totalCess);
  const roundedTotal = Math.round(rawTotal);
  const roundingAdjustment = Number((roundedTotal - rawTotal).toFixed(2));

  const validateForm = () => {
    const errs: { [key: string]: string } = {};
    if (!poReferenceNumber.trim()) {
      errs.po_reference_number = "PO / Reference Number is required.";
    }
    if (
      !selectedCustomerId ||
      !selectedCustomer ||
      selectedCustomer.id !== selectedCustomerId
    ) {
      errs.customer_id = "Please select a customer.";
    }
    if (!activeFinancialYear) {
      errs.financial_year = activeFinancialYearError || "No active Financial Year is configured.";
    }
    if (!invoiceDate) {
      errs.invoice_date = "Please enter the invoice date.";
    } else if (activeFinancialYear) {
      const dateError = financialYearDateError("Invoice Date", invoiceDate, activeFinancialYear);
      if (dateError) errs.invoice_date = dateError;
    }
    if (!dueDate) {
      errs.due_date = "Please enter the due date.";
    } else {
      const dateError = dueDateError(invoiceDate, dueDate);
      if (dateError) errs.due_date = dateError;
    }
    if (supplyDate && activeFinancialYear) {
      const dateError = financialYearDateError("Supply Date", supplyDate, activeFinancialYear);
      if (dateError) errs.supply_date = dateError;
    }
    if (!placeOfSupply) {
      errs.place_of_supply = "Please select the place of supply.";
    }

    if (!items || items.length === 0) {
      errs.items = "Invoice must contain at least one line item.";
    } else {
      items.forEach((itm, idx) => {
        if (!itm.description || !itm.description.trim()) {
          errs[`item_${idx}_description`] = `Please enter a description for line item #${idx + 1}.`;
        }
        const hsnError = getHsnSacError(itm.hsn_sac);
        if (hsnError) {
          errs[`item_${idx}_hsn_sac`] = hsnError;
        }
        const quantity = Number(itm.quantity);
        const unitPrice = Number(itm.unit_price);
        const lineSubtotal = quantity * unitPrice;
        const hasDiscountPercent = itm.discount_percent !== "";
        const discountPercent = hasDiscountPercent
          ? Number(itm.discount_percent)
          : 0;
        const discountAmount = Number(itm.discount_amount) || 0;
        const quantityErrorKey = `item_${idx}_quantity`;
        if (errors[quantityErrorKey] === QUANTITY_MAX_ERROR) {
          errs[quantityErrorKey] = QUANTITY_MAX_ERROR;
        } else if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
          errs[quantityErrorKey] = QUANTITY_ERROR;
        }
        const unitPriceErrorKey = `item_${idx}_unit_price`;
        if (
          !Number.isFinite(unitPrice) ||
          unitPrice < 1 ||
          unitPrice > MAX_UNIT_PRICE
        ) {
          errs[unitPriceErrorKey] = RATE_RANGE_ERROR;
        } else if (!hasAtMostTwoDecimalPlaces(unitPrice)) {
          errs[unitPriceErrorKey] = RATE_PRECISION_ERROR;
        }
        const discountErrorKey = `item_${idx}_discount_percent`;
        if (
          hasDiscountPercent &&
          (!Number.isFinite(discountPercent) ||
            discountPercent < 1 ||
            discountPercent > 100)
        ) {
          errs[discountErrorKey] = DISCOUNT_RANGE_ERROR;
        } else if (
          hasDiscountPercent &&
          !hasAtMostTwoDecimalPlaces(discountPercent)
        ) {
          errs[discountErrorKey] =
            "Discount percentage must have no more than 2 decimal places.";
        }
        const cessRate = Number(itm.cess_rate) || 0;
        if (!Number.isFinite(cessRate) || cessRate < 0 || cessRate > 20) {
          errs[`item_${idx}_cess_rate`] = "Cess must be between 0% and 20%.";
        }
        if (!Number.isFinite(discountAmount) || discountAmount < 0) {
          errs[`item_${idx}_discount_amount`] = `Line item #${idx + 1}: Discount amount must be a non-negative number.`;
        } else if (
          Number.isFinite(lineSubtotal) &&
          discountPercent === 0 &&
          discountAmount > lineSubtotal
        ) {
          errs[`item_${idx}_discount_amount`] = `Line item #${idx + 1}: Discount cannot exceed the line subtotal.`;
        }
        if (itm.tax_rate === "") {
          errs[`item_${idx}_tax_rate`] = `Please select a GST rate for line item #${idx + 1}.`;
        } else if (itm.tax_rate === "OTHER") {
          const customRate = Number(itm.custom_tax_rate);
          const customErrorKey = `item_${idx}_custom_tax_rate`;
          if (itm.custom_tax_rate === "") {
            errs[customErrorKey] = CUSTOM_GST_REQUIRED_ERROR;
          } else if (
            !Number.isFinite(customRate) ||
            customRate < 0 ||
            customRate > 100 ||
            !hasAtMostTwoDecimalPlaces(customRate)
          ) {
            errs[customErrorKey] = CUSTOM_GST_RANGE_ERROR;
          }
          if (errors[customErrorKey]) {
            errs[customErrorKey] = errors[customErrorKey];
          }
        }
        if (errors[unitPriceErrorKey]) {
          errs[unitPriceErrorKey] = errors[unitPriceErrorKey];
        }
        if (errors[discountErrorKey]) {
          errs[discountErrorKey] = errors[discountErrorKey];
        }
      });
    }

    const additionalDiscount = Number(invoiceDiscount) || 0;
    if (!Number.isFinite(additionalDiscount) || additionalDiscount < 0 || additionalDiscount > 20) {
      errs.invoiceDiscount = "Invoice-level additional discount must be between ₹0 and ₹20.";
    } else if (invoiceDisc > lineTaxableSum) {
      errs.invoiceDiscount = "Invoice-level discount cannot exceed total taxable amount.";
    }
    return errs;
  };

  const handleSubmit = async (postImmediately: boolean) => {
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      setFormError(Object.values(validationErrors)[0]);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (
      postImmediately &&
      !window.confirm(
        "Post this invoice? The entered invoice number will be preserved, or a unique financial-year invoice number will be assigned if left blank. This also posts double-entry journal transactions into the ledger.",
      )
    ) {
      return;
    }

    setSubmitting(true);
    setFormError("");
    try {
      if (duplicateCheckTimerRef.current) {
        clearTimeout(duplicateCheckTimerRef.current);
        duplicateCheckTimerRef.current = null;
      }
      duplicateCheckRequestRef.current += 1;
      const requestId = duplicateCheckRequestRef.current;
      const duplicateErrors = await getDuplicateNumberErrors(
        poReferenceNumber,
        invoiceNumber,
      );
      if (requestId !== duplicateCheckRequestRef.current) return;
      applyDuplicateNumberErrors(duplicateErrors);
      const duplicateMessage =
        duplicateErrors.po_reference_number ||
        duplicateErrors.invoice_number;
      if (duplicateMessage) {
        setFormError(duplicateMessage);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // 1. Create draft invoice
      const res = await api.post("/invoices", {
        customer_id: selectedCustomerId,
        po_reference_number: poReferenceNumber.trim(),
        invoice_number: invoiceNumber.trim() === "" ? undefined : invoiceNumber.trim(),
        invoice_date: invoiceDate,
        due_date: dueDate,
        supply_date: supplyDate || undefined,
        place_of_supply: placeOfSupply,
        is_reverse_charge: isReverseCharge,
        discount_amount: invoiceDisc,
        notes,
        terms,
        items: items.map((item) => ({
          ...item,
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          discount_percent:
            item.discount_percent === ""
              ? undefined
              : Number(item.discount_percent),
          discount_amount: Number(item.discount_amount) || 0,
          tax_rate:
            item.tax_rate === "OTHER"
              ? "OTHER"
              : item.tax_rate === ""
                ? undefined
                : Number(item.tax_rate),
          custom_tax_rate:
            item.tax_rate === "OTHER" && item.custom_tax_rate !== ""
              ? Number(item.custom_tax_rate)
              : undefined,
          cess_rate: Number(item.cess_rate) || 0,
        })),
      });

      const invoiceId = res.data.data.id;

      // 2. If post immediately, post to accounting engine with statutory number
      if (postImmediately) {
        await api.post(`/invoices/${invoiceId}/post`);
        alert("Invoice created & posted successfully!");
      } else {
        alert(
          "Draft invoice saved successfully! (Drafts do not consume statutory numbers)",
        );
      }

      router.push("/invoices");
    } catch (err: unknown) {
      const requestError = err as ApiError;
      const responseMessage =
        requestError.response?.data?.error?.message ??
        requestError.response?.data?.message;
      const msg = Array.isArray(responseMessage)
        ? responseMessage.join(" ")
        : responseMessage || "Failed to save invoice";
      if (typeof msg === "string") {
        if (msg.includes("PO / Reference Number")) {
          setErrors((previous) => ({
            ...previous,
            po_reference_number: msg,
          }));
        } else if (msg.includes("Invoice Number")) {
          setErrors((previous) => ({
            ...previous,
            invoice_number: msg,
          }));
        }
      }
      setFormError(msg);
      alert(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="SALES & INVOICE WORKFLOW"
          title="Create GST Sales Invoice"
          subtitle="Compliant Indian GST invoicing with reverse charge, multi-rate tax, and double-entry ledger integration"
        />

        <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
          {(formError || activeFinancialYearError) && (
            <div className="p-4 bg-[#feecef] border border-[#f5c6cb] rounded-lg text-[#d75a67] text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{formError || activeFinancialYearError}</span>
            </div>
          )}

          {/* Top Actions Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              onClick={() => router.back()}
              className="flex items-center gap-2 text-xs font-semibold text-[#758195] hover:text-[#17223a]"
            >
              <ArrowLeft className="h-4 w-4" /> Back to Invoices
            </button>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
              <button
                disabled={submitting || Object.keys(errors).length > 0}
                onClick={() => handleSubmit(false)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#e8edf3] bg-white px-4 py-2 text-xs font-semibold text-[#17223a] shadow-xs hover:bg-[#f6f8fb] sm:w-auto"
              >
                <Save className="h-4 w-4 text-[#758195]" />
                <span>Save Draft (No Statutory #)</span>
              </button>
              <button
                disabled={submitting || Object.keys(errors).length > 0}
                onClick={() => handleSubmit(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#173e48] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#2059bd] sm:w-auto"
              >
                <Send className="h-4 w-4 text-[#d5ad78]" />
                <span>
                  {invoiceNumber
                    ? "Post Invoice"
                    : "Post & Assign Statutory #"}
                </span>
              </button>
            </div>
          </div>

          <div className="space-y-6 rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs sm:p-6">
            {/* Header Details Grid */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
              <div
                className="relative md:col-span-2 xl:col-span-3"
                ref={customerSearchContainerRef}
              >
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Customer Record <span className="text-[#d75a67]">*</span>
                </label>
                <input
                  type="text"
                  required
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={showCustomerSuggestions}
                  aria-controls="customer-search-suggestions"
                  aria-activedescendant={
                    activeCustomerSuggestionIndex >= 0
                      ? `customer-suggestion-${activeCustomerSuggestionIndex}`
                      : undefined
                  }
                  autoComplete="off"
                  placeholder="Search customer..."
                  value={selectedCustomer?.name ?? customerSearchValue}
                  onFocus={() => {
                    if (!selectedCustomer) {
                      setShowCustomerSuggestions(true);
                    }
                  }}
                  onChange={(e) => {
                    const value = e.target.value;
                    setCustomerSearchValue(value);
                    setSelectedCustomer(null);
                    setSelectedCustomerId("");
                    setCustomers([]);
                    setCustomerSearchLoading(value.trim().length >= 2);
                    setCustomerSearchError("");
                    setShowCustomerSuggestions(true);
                    setActiveCustomerSuggestionIndex(-1);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" && customers.length > 0) {
                      event.preventDefault();
                      setShowCustomerSuggestions(true);
                      setActiveCustomerSuggestionIndex((current) =>
                        current >= customers.length - 1 ? 0 : current + 1,
                      );
                    } else if (
                      event.key === "ArrowUp" &&
                      customers.length > 0
                    ) {
                      event.preventDefault();
                      setActiveCustomerSuggestionIndex((current) =>
                        current <= 0 ? customers.length - 1 : current - 1,
                      );
                    } else if (
                      event.key === "Enter" &&
                      showCustomerSuggestions &&
                      activeCustomerSuggestionIndex >= 0
                    ) {
                      event.preventDefault();
                      const customer =
                        customers[activeCustomerSuggestionIndex];
                      if (customer) handleCustomerChange(customer);
                    } else if (event.key === "Escape") {
                      setShowCustomerSuggestions(false);
                    }
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.customer_id
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                {showCustomerSuggestions && (
                  <div
                    id="customer-search-suggestions"
                    role="listbox"
                    className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-[#e8edf3] bg-white py-1 shadow-lg"
                  >
                    {customerSearchValue.trim().length < 2 ? (
                      <div className="px-3 py-2 text-[11px] text-[#758195]">
                        Type at least 2 characters to search.
                      </div>
                    ) : customerSearchLoading ? (
                      <div
                        role="status"
                        className="flex items-center gap-2 px-3 py-2 text-[11px] text-[#758195]"
                      >
                        <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#367b80] border-t-transparent" />
                        Searching customers...
                      </div>
                    ) : customerSearchError ? (
                      <div
                        role="alert"
                        className="px-3 py-2 text-[11px] text-[#d75a67]"
                      >
                        {customerSearchError}
                      </div>
                    ) : customers.length === 0 ? (
                      <div className="px-3 py-2 text-[11px] text-[#758195]">
                        No customers found.
                      </div>
                    ) : (
                      customers.map((customer, index) => (
                        <button
                          key={customer.id}
                          id={`customer-suggestion-${index}`}
                          type="button"
                          role="option"
                          aria-selected={
                            index === activeCustomerSuggestionIndex
                          }
                          onMouseEnter={() =>
                            setActiveCustomerSuggestionIndex(index)
                          }
                          onClick={() => handleCustomerChange(customer)}
                          className={`block w-full px-3 py-2 text-left text-xs ${
                            index === activeCustomerSuggestionIndex
                              ? "bg-[#edf6f4] text-[#173e48]"
                              : "text-[#17223a] hover:bg-[#f6f8fb]"
                          }`}
                        >
                          {customer.name} —{" "}
                          {customer.gstin
                            ? `GSTIN: ${customer.gstin}`
                            : "Unregistered (B2C)"}{" "}
                          ({customer.state || "Tamil Nadu"})
                        </button>
                      ))
                    )}
                  </div>
                )}
                {errors.customer_id && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.customer_id}
                  </span>
                )}
                {selectedCustomer && (
                  <div className="text-[11px] text-[#758195] mt-1.5 bg-[#f6f8fb] p-2 rounded border border-[#e8edf3]">
                    <div className="font-semibold text-[#17223a]">
                      {selectedCustomer.name}
                    </div>
                    <div>
                      {selectedCustomer.billing_address ||
                        "No billing address specified"}
                    </div>
                    <div className="text-[10px] text-[#8993a5] mt-0.5">
                      GSTIN: {selectedCustomer.gstin || "Unregistered"} • State
                      Code: {selectedCustomer.state_code || "33"}
                    </div>
                  </div>
                )}
              </div>

              <div className="xl:col-span-2">
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Invoice Date <span className="text-[#d75a67]">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  min={financialYearStart}
                  max={financialYearEnd}
                  onChange={(e) => {
                    const value = e.target.value;
                    setInvoiceDate(value);
                    const nextSupplyDate = supplyDate || value;
                    if (!supplyDate) setSupplyDate(value);
                    setErrors((prev) => {
                      const copy = { ...prev };
                      if (!value) {
                        copy.invoice_date = "Please enter the invoice date.";
                      } else {
                        const invoiceDateRangeError = activeFinancialYear
                          ? financialYearDateError("Invoice Date", value, activeFinancialYear)
                          : "";
                        if (invoiceDateRangeError) copy.invoice_date = invoiceDateRangeError;
                        else delete copy.invoice_date;
                      }
                      if (nextSupplyDate && activeFinancialYear && !supplyDate) {
                        const supplyDateRangeError = financialYearDateError(
                          "Supply Date",
                          nextSupplyDate,
                          activeFinancialYear,
                        );
                        if (supplyDateRangeError) copy.supply_date = supplyDateRangeError;
                        else delete copy.supply_date;
                      }
                      const dateError = dueDateError(value, dueDate);
                      if (dateError) copy.due_date = dateError;
                      else delete copy.due_date;
                      return copy;
                    });
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.invoice_date
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                {errors.invoice_date && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.invoice_date}
                  </span>
                )}
              </div>

              <div className="xl:col-span-2">
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Due Date <span className="text-[#d75a67]">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={dueDate}
                  min={dueDateMinimum}
                  max={financialYearEnd}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDueDate(value);
                    setErrors((prev) => {
                      const copy = { ...prev };
                      const dateError = dueDateError(invoiceDate, value);
                      if (dateError) copy.due_date = dateError;
                      else delete copy.due_date;
                      return copy;
                    });
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.due_date
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                {errors.due_date && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.due_date}
                  </span>
                )}
              </div>

              <div className="xl:col-span-3">
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  PO / Reference Number <span className="text-[#d75a67]">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={255}
                  value={poReferenceNumber}
                  onChange={(e) => {
                    const value = e.target.value;
                    setPoReferenceNumber(value);
                    scheduleDuplicateNumberCheck(value, invoiceNumber);
                    if (value.trim()) {
                      setFormError((current) =>
                        current.includes("PO / Reference Number") ? "" : current,
                      );
                    }
                    setErrors((previous) => {
                      const next = { ...previous };
                      if (
                        value.trim() &&
                        next.po_reference_number ===
                          "PO / Reference Number is required."
                      ) {
                        delete next.po_reference_number;
                      }
                      else if (next.po_reference_number) {
                        next.po_reference_number =
                          "PO / Reference Number is required.";
                      }
                      return next;
                    });
                  }}
                  onBlur={() =>
                    scheduleDuplicateNumberCheck(
                      poReferenceNumber,
                      invoiceNumber,
                      0,
                    )
                  }
                  placeholder="Enter PO / Reference Number"
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.po_reference_number
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                {errors.po_reference_number && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.po_reference_number}
                  </span>
                )}
              </div>

              <div className="xl:col-span-2">
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Invoice Number
                </label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => {
                    const value = e.target.value;
                    setInvoiceNumber(value);
                    scheduleDuplicateNumberCheck(poReferenceNumber, value);
                    setFormError((current) =>
                      current.includes("Invoice Number") ? "" : current,
                    );
                    setErrors((previous) => {
                      const next = { ...previous };
                      if (
                        !value.trim() &&
                        isDuplicateNumberError(
                          "invoice_number",
                          next.invoice_number,
                        )
                      ) {
                        delete next.invoice_number;
                      }
                      return next;
                    });
                  }}
                  onBlur={() =>
                    scheduleDuplicateNumberCheck(
                      poReferenceNumber,
                      invoiceNumber,
                      0,
                    )
                  }
                  placeholder="Enter invoice number (optional)"
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.invoice_number
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                {errors.invoice_number && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.invoice_number}
                  </span>
                )}
              </div>
            </div>

            {/* GST Supply Details Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-[#fbfcfd] rounded-lg border border-[#e8edf3]">
              <div>
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Supply Date
                </label>
                <input
                  type="date"
                  value={supplyDate}
                  min={financialYearStart}
                  max={financialYearEnd}
                  onChange={(e) => {
                    const value = e.target.value;
                    setSupplyDate(value);
                    setErrors((prev) => {
                      const copy = { ...prev };
                      const dateError = value && activeFinancialYear
                        ? financialYearDateError("Supply Date", value, activeFinancialYear)
                        : "";
                      if (dateError) copy.supply_date = dateError;
                      else delete copy.supply_date;
                      return copy;
                    });
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.supply_date
                      ? "border-[#d75a67] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                />
                <span className="text-[10px] text-[#8993a5]">
                  Date when services/goods were delivered
                </span>
                {errors.supply_date && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.supply_date}
                  </span>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-[#17223a] mb-1.5">
                  Place of Supply (GST) <span className="text-[#d75a67]">*</span>
                </label>
                <select
                  value={placeOfSupply}
                  required
                  onChange={(e) => {
                    setPlaceOfSupply(e.target.value);
                    setErrors((previous) => {
                      const next = { ...previous };
                      delete next.place_of_supply;
                      return next;
                    });
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 ${
                    errors.place_of_supply
                      ? "border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]"
                      : "border-[#e8edf3] focus:ring-[#367b80]"
                  }`}
                >
                  <option value="">-- Select Place of Supply --</option>
                  {INDIAN_STATES.map((st) => (
                    <option key={st.code} value={st.name}>
                      {st.name} (Code: {st.code})
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-[#8993a5]">
                  Determines CGST+SGST vs IGST applicability
                </span>
                {errors.place_of_supply && (
                  <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                    {errors.place_of_supply}
                  </span>
                )}
              </div>

              <div className="flex flex-col justify-center">
                <label className="flex items-center gap-2 cursor-pointer mt-2">
                  <input
                    type="checkbox"
                    checked={isReverseCharge}
                    onChange={(e) => setIsReverseCharge(e.target.checked)}
                    className="h-4 w-4 rounded border-[#e8edf3] text-[#173e48] focus:ring-[#367b80]"
                  />
                  <span className="text-xs font-bold text-[#17223a]">
                    Reverse Charge (RCM)
                  </span>
                </label>
                <span className="text-[10px] text-[#8993a5] ml-6">
                  Check if tax is payable by recipient under Section 9(3)/9(4)
                </span>
              </div>
            </div>

            {/* GST Treatment Banner */}
            <div className="p-3 bg-[#edf6f4] border border-[#dfe5e4] rounded-lg flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-[#173e48] font-medium">
                <span className="font-bold">GST Classification:</span>
                {!placeOfSupply ? (
                  <span className="text-[#758195]">Select place of supply</span>
                ) : isInterState ? (
                  <span className="text-[#c18a2a] font-bold bg-[#fff4df] px-2.5 py-0.5 rounded border border-[#f3e5c9]">
                    Inter-State Supply (IGST Applicable)
                  </span>
                ) : (
                  <span className="text-[#1b9e76] font-bold bg-[#e3f7f0] px-2.5 py-0.5 rounded border border-[#c4ebdb]">
                    Intra-State Supply (CGST + SGST 50/50 Split)
                  </span>
                )}
                {isReverseCharge && (
                  <span className="text-[#d75a67] font-bold bg-[#feecef] px-2 py-0.5 rounded border border-[#f5c6cb]">
                    RCM Applicable
                  </span>
                )}
              </div>
              <div className="text-[#758195] text-[11px]">
                Origin: Tamil Nadu (33) → Destination: {placeOfSupply || "Not selected"}
              </div>
            </div>

            {/* Line Items */}
            <div>
              <div className="flex items-center justify-between gap-4 mb-3">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#8993a5]">
                    Line Items & Tax Computation
                  </h3>
                  <p className="mt-1 text-[11px] text-[#758195]">
                    All item fields are arranged in one row. Scroll horizontally
                    on smaller screens.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addItem}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#dfe5e4] bg-white px-3 py-2 text-xs font-bold text-[#173e48] shadow-xs transition-colors hover:bg-[#edf6f4]"
                >
                  <Plus className="h-4 w-4" /> Add Line Item
                </button>
              </div>

              {errors.items && (
                <div className="p-3 bg-[#feecef] border border-[#f5c6cb] rounded-lg text-[#d75a67] text-xs font-medium">
                  {errors.items}
                </div>
              )}

              <div className="space-y-3">
                {items.map((itm, idx) => {
                  const qty = Number(itm.quantity) || 0;
                  const rate = Number(itm.unit_price) || 0;
                  const lineSub = qty * rate;
                  const disc =
                    (lineSub * (Number(itm.discount_percent) || 0)) / 100;
                  const taxable = Math.max(0, lineSub - disc);
                  const taxRate =
                    itm.tax_rate === "OTHER"
                      ? Number(itm.custom_tax_rate) || 0
                      : Number(itm.tax_rate) || 0;
                  const cessRate = Number(itm.cess_rate) || 0;
                  const taxAmt = (taxable * taxRate) / 100;
                  const cessAmt = (taxable * cessRate) / 100;
                  const lineTotal =
                    taxable + (isReverseCharge ? 0 : taxAmt + cessAmt);
                  const labelClass =
                    "mb-1 block whitespace-nowrap text-[10px] font-semibold text-[#758195]";
                  const inputClass =
                    "h-8 min-w-0 w-full rounded-lg border border-[#dfe5e4] bg-white px-1.5 text-[11px] text-[#17223a] outline-none transition focus:border-[#367b80] focus:ring-2 focus:ring-[#367b80]/15";

                  return (
                    <section
                      key={idx}
                      className="space-y-3 rounded-xl border border-[#e8edf3] bg-white p-3 shadow-xs sm:p-4"
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                        Line item {idx + 1}
                      </div>

                      <div className="overflow-x-auto pb-1">
                        <div className="grid w-full min-w-[610px] grid-cols-[minmax(120px,1.2fr)_minmax(64px,0.85fr)_minmax(48px,0.65fr)_minmax(64px,0.85fr)_minmax(76px,0.95fr)_minmax(52px,0.65fr)_minmax(54px,0.7fr)_minmax(52px,0.65fr)_28px] items-start gap-1.5">
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-description`}
                              className={labelClass}
                            >
                              Description <span className="text-[#d75a67]">*</span>
                            </label>
                            <input
                              id={`invoice-item-${idx}-description`}
                              type="text"
                              required
                              value={itm.description}
                              placeholder="Service or product..."
                              onChange={(e) =>
                                updateItem(idx, "description", e.target.value)
                              }
                              className={`${inputClass} px-2 font-medium ${
                                errors[`item_${idx}_description`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_description`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_description`]}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-hsn`}
                              className={labelClass}
                            >
                              HSN/SAC
                            </label>
                            <input
                              id={`invoice-item-${idx}-hsn`}
                              type="text"
                              value={itm.hsn_sac}
                              placeholder="998314"
                              inputMode="numeric"
                              onChange={(e) =>
                                updateItem(idx, "hsn_sac", e.target.value)
                              }
                              className={`${inputClass} font-mono ${
                                errors[`item_${idx}_hsn_sac`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_hsn_sac`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_hsn_sac`]}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-quantity`}
                              className={labelClass}
                            >
                              Qty <span className="text-[#d75a67]">*</span>
                            </label>
                            <input
                              id={`invoice-item-${idx}-quantity`}
                              type="number"
                              required
                              min="1"
                              max="100"
                              step="1"
                              value={itm.quantity}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "quantity",
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                                )
                              }
                              className={`${inputClass} ${
                                errors[`item_${idx}_quantity`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_quantity`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_quantity`]}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-unit`}
                              className={labelClass}
                            >
                              Unit
                            </label>
                            <select
                              id={`invoice-item-${idx}-unit`}
                              value={itm.unit}
                              onChange={(e) =>
                                updateItem(idx, "unit", e.target.value)
                              }
                              className={`${inputClass} px-0.5`}
                            >
                              <option value="">Select</option>
                              {GST_UNITS.map((u) => (
                                <option key={u.code} value={u.code}>
                                  {u.code}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-unit-price`}
                              className={labelClass}
                            >
                              Rate (₹) <span className="text-[#d75a67]">*</span>
                            </label>
                            <input
                              id={`invoice-item-${idx}-unit-price`}
                              type="number"
                              required
                              min="1"
                              step="0.01"
                              value={itm.unit_price}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "unit_price",
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                                )
                              }
                              max={MAX_UNIT_PRICE}
                              className={`${inputClass} text-right font-medium ${
                                errors[`item_${idx}_unit_price`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_unit_price`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_unit_price`]}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-discount`}
                              className={labelClass}
                            >
                              Disc %
                            </label>
                            <input
                              id={`invoice-item-${idx}-discount`}
                              type="number"
                              min="1"
                              max="100"
                              step="0.01"
                              value={itm.discount_percent}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "discount_percent",
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                                )
                              }
                              className={`${inputClass} ${
                                errors[`item_${idx}_discount_percent`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_discount_percent`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_discount_percent`]}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-tax-rate`}
                              className={labelClass}
                            >
                              GST % <span className="text-[#d75a67]">*</span>
                            </label>
                            <select
                              id={`invoice-item-${idx}-tax-rate`}
                              required
                              value={itm.tax_rate}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "tax_rate",
                                  e.target.value === ""
                                    ? ""
                                    : e.target.value === "OTHER"
                                      ? "OTHER"
                                      : Number(e.target.value),
                                )
                              }
                              className={`${inputClass} px-0.5 font-semibold ${
                                errors[`item_${idx}_tax_rate`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            >
                              <option value="">Select</option>
                              <option value="18">18%</option>
                              <option value="12">12%</option>
                              <option value="5">5%</option>
                              <option value="28">28%</option>
                              <option value="0">0%</option>
                              <option value="OTHER">Other</option>
                            </select>
                            {errors[`item_${idx}_tax_rate`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_tax_rate`]}
                              </span>
                            )}
                            {itm.tax_rate === "OTHER" && (
                              <div className="mt-2">
                                <input
                                  id={`invoice-item-${idx}-custom-tax-rate`}
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.01"
                                  value={itm.custom_tax_rate}
                                  onChange={(e) =>
                                    updateItem(
                                      idx,
                                      "custom_tax_rate",
                                      e.target.value === ""
                                        ? ""
                                        : Number(e.target.value),
                                    )
                                  }
                                  placeholder="Enter GST %"
                                  className={`${inputClass} ${
                                    errors[`item_${idx}_custom_tax_rate`]
                                      ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                      : ""
                                  }`}
                                />
                                {errors[`item_${idx}_custom_tax_rate`] && (
                                  <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                    {errors[`item_${idx}_custom_tax_rate`]}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <label
                              htmlFor={`invoice-item-${idx}-cess-rate`}
                              className={labelClass}
                            >
                              Cess %
                            </label>
                            <input
                              id={`invoice-item-${idx}-cess-rate`}
                              type="number"
                              min="0"
                              max="20"
                              step="any"
                              value={itm.cess_rate}
                              onChange={(e) =>
                                updateItem(
                                  idx,
                                  "cess_rate",
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                                )
                              }
                              className={`${inputClass} ${
                                errors[`item_${idx}_cess_rate`]
                                  ? "border-[#d75a67] bg-[#fff8f8] focus:border-[#d75a67] focus:ring-[#d75a67]/15"
                                  : ""
                              }`}
                            />
                            {errors[`item_${idx}_cess_rate`] && (
                              <span className="mt-1 block whitespace-normal text-[10px] leading-tight text-[#d75a67]">
                                {errors[`item_${idx}_cess_rate`]}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            disabled={items.length === 1}
                            aria-label={`Remove line item ${idx + 1}`}
                            title="Remove line item"
                            className="inline-flex h-8 w-7 items-center justify-center rounded-lg border border-[#e8edf3] text-[#8993a5] transition-colors hover:border-[#f5c6cb] hover:bg-[#feecef] hover:text-[#d75a67] disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 border-t border-[#e8edf3] pt-3">
                        <div className="rounded-lg bg-[#f6f8fb] px-3 py-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#8993a5]">
                            Taxable Value
                          </div>
                          <div className="mt-1 text-sm font-semibold text-[#17223a]">
                            {formatINR(taxable)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#edf6f4] px-3 py-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#758195]">
                            {isReverseCharge ? "Supplier Payable" : "Total"}
                          </div>
                          <div className="mt-1 text-sm font-bold text-[#173e48]">
                            {formatINR(lineTotal)}
                          </div>
                        </div>
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>

            {/* Calculations Breakdown & Notes */}
            <div className="flex flex-col lg:flex-row justify-between gap-6 pt-4 border-t border-[#e8edf3]">
              <div className="flex-1 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Customer Notes
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#e8edf3] text-xs focus:ring-1 focus:ring-[#367b80]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Payment Terms & Statutory Conditions
                  </label>
                  <textarea
                    rows={2}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-[#e8edf3] text-xs focus:ring-1 focus:ring-[#367b80]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Invoice-Level Additional Discount (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    step="any"
                    value={invoiceDiscount === 0 ? "" : invoiceDiscount}
                    onChange={(e) => {
                      const value = e.target.value === "" ? "" : Number(e.target.value);
                      setInvoiceDiscount(value);
                      setErrors((prev) => {
                        const copy = { ...prev };
                        const amount = Number(value) || 0;
                        if (!Number.isFinite(amount) || amount < 0 || amount > 20) {
                          copy.invoiceDiscount = "Invoice-level additional discount must be between ₹0 and ₹20.";
                        } else {
                          delete copy.invoiceDiscount;
                        }
                        return copy;
                      });
                    }}
                    placeholder="0.00"
                    className={`w-full p-2.5 rounded-lg border text-xs font-semibold text-[#17223a] focus:ring-1 ${
                      errors.invoiceDiscount
                        ? "border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]"
                        : "border-[#e8edf3] focus:ring-[#367b80]"
                    }`}
                  />
                  {errors.invoiceDiscount && (
                    <span className="text-[11px] text-[#d75a67] font-medium mt-1 block">
                      {errors.invoiceDiscount}
                    </span>
                  )}
                  <span className="text-[10px] text-[#8993a5] mt-0.5 block">
                    Overall commercial discount applied across the invoice before statutory tax calculation.
                  </span>
                </div>
              </div>

              {/* Order of Calculation Breakdown Card */}
              <div className="w-full lg:w-96 bg-[#173e48] p-5 rounded-xl border border-[#42636b] text-white space-y-2.5 text-xs shadow-md">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#d5ad78] pb-1 border-b border-[#42636b]">
                  Defined Calculation Order
                </div>

                <div className="flex justify-between text-[#c8d8d8]">
                  <span>Gross Items Subtotal:</span>
                  <span className="font-semibold text-white">
                    {formatINR(grossSubtotal)}
                  </span>
                </div>

                {totalLineDiscounts > 0 && (
                  <div className="flex justify-between text-[#c8d8d8]">
                    <span>Line Item Discounts:</span>
                    <span className="font-semibold text-[#f5c6cb]">
                      - {formatINR(totalLineDiscounts)}
                    </span>
                  </div>
                )}

                {invoiceDisc > 0 && (
                  <div className="flex justify-between text-[#c8d8d8]">
                    <span>Invoice-Level Discount:</span>
                    <span className="font-semibold text-[#f5c6cb]">
                      - {formatINR(invoiceDisc)}
                    </span>
                  </div>
                )}

                {isInterState ? (
                  <div className="flex justify-between text-[#c8d8d8]">
                    <span>
                      {isReverseCharge
                        ? "IGST (recipient RCM liability):"
                        : "IGST (Integrated Tax):"}
                    </span>
                    <span className="font-semibold text-white">
                      {formatINR(totalIgst)}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between text-[#c8d8d8]">
                      <span>
                        {isReverseCharge
                          ? "CGST (recipient RCM liability):"
                          : "Central GST (CGST):"}
                      </span>
                      <span className="font-semibold text-white">
                        {formatINR(totalCgst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#c8d8d8]">
                      <span>
                        {isReverseCharge
                          ? "SGST (recipient RCM liability):"
                          : "State GST (SGST):"}
                      </span>
                      <span className="font-semibold text-white">
                        {formatINR(totalSgst)}
                      </span>
                    </div>
                  </>
                )}

                {totalCess > 0 && (
                  <div className="flex justify-between text-[#c8d8d8]">
                    <span>
                      {isReverseCharge
                        ? "Cess (recipient RCM liability):"
                        : "GST Cess:"}
                    </span>
                    <span className="font-semibold text-white">
                      {formatINR(totalCess)}
                    </span>
                  </div>
                )}

                {isReverseCharge && (
                  <div className="rounded-lg border border-[#668087] bg-[#214e58] p-3 space-y-1">
                    <div className="flex justify-between font-bold text-white">
                      <span>Total RCM GST payable by recipient:</span>
                      <span>{formatINR(recipientReverseChargeLiability)}</span>
                    </div>
                    <p className="text-[10px] text-[#c8d8d8]">
                      Payable directly by the recipient to the Government;
                      excluded from the amount payable to the supplier.
                    </p>
                  </div>
                )}

                <div className="flex justify-between text-[#c8d8d8]">
                  <span>Rounding Adjustment:</span>
                  <span className="font-medium text-[#c8d8d8]">
                    {roundingAdjustment >= 0
                      ? `+${roundingAdjustment.toFixed(2)}`
                      : roundingAdjustment.toFixed(2)}
                  </span>
                </div>

                <div className="pt-3 border-t border-[#42636b] flex justify-between items-baseline font-extrabold text-base text-white">
                  <span>Invoice Total:</span>
                  <span className="text-[#d5ad78] text-lg">
                    {formatINR(roundedTotal)}
                  </span>
                </div>
                <div className="text-[10px] text-[#a5bfbf] pt-1">
                  Drafts do not consume statutory final numbers. Posted invoices
                  post double-entry ledger entries to Accounts Receivable &
                  Revenue.
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
