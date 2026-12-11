
'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import api, { getApiErrorMessage } from '../../lib/api';
import { useAuthStore, type User } from '../../store/auth.store';
import { useFinancialYearStore } from '../../store/financial-year.store';

import {
  Building2,
  Calendar,
  Shield,
  Save,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  Users,
  KeyRound,
  UserMinus,
  UserPlus,
  Plus,
  Pencil,
  X,
  RefreshCw,
  Upload,
  Trash2,
} from 'lucide-react';

interface CompanySettings {
  legal_name: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  state_code: string;
  pincode: string;
  phone: string;
  email: string;
  logo_url?: string | null;
  pdf_footer_text: string;
}

const DEFAULT_PDF_FOOTER_TEXT =
  'This is a system-generated document by Durozen | www.durozen.in';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

interface FinancialYear {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface Accountant {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  reversal_page_permissions: ReversalPagePermissions;
}

type ReversalPage =
  | 'JOURNAL_ENTRIES'
  | 'INVOICES'
  | 'EXPENSES'
  | 'RECEIVABLES'
  | 'PAYABLES'
  | 'VENDOR_BILLS'
  | 'EMPLOYEE_PAYROLL';

type ReversalPagePermissions = Record<ReversalPage, boolean>;

const DEFAULT_REVERSAL_PERMISSIONS: ReversalPagePermissions = {
  JOURNAL_ENTRIES: true,
  INVOICES: false,
  EXPENSES: false,
  RECEIVABLES: false,
  PAYABLES: false,
  VENDOR_BILLS: false,
  EMPLOYEE_PAYROLL: false,
};

const REVERSAL_PAGES: {
  key: ReversalPage;
  label: string;
  description: string;
}[] = [
  {
    key: 'JOURNAL_ENTRIES',
    label: 'Journal Entries',
    description: 'Allow reversal of posted journal entries.',
  },
  {
    key: 'INVOICES',
    label: 'Invoices',
    description: 'Allow reversal when cancelling posted invoices.',
  },
  {
    key: 'EXPENSES',
    label: 'Expenses',
    description: 'Allow reversal of posted expenses and expense payments.',
  },
  {
    key: 'RECEIVABLES',
    label: 'Receivables',
    description: 'Allow reversal of customer receipt transactions.',
  },
  {
    key: 'PAYABLES',
    label: 'Payables',
    description: 'Allow reversal of supplier payment transactions.',
  },
  {
    key: 'VENDOR_BILLS',
    label: 'Vendor Bills',
    description: 'Allow reversal when cancelling posted vendor bills.',
  },
  {
    key: 'EMPLOYEE_PAYROLL',
    label: 'Reverse Employee Payroll',
    description: 'Allow reversal of eligible posted employee payroll runs.',
  },
];

const normalizeReversalPermissions = (
  permissions?: Partial<ReversalPagePermissions> | null,
): ReversalPagePermissions => ({
  JOURNAL_ENTRIES:
    typeof permissions?.JOURNAL_ENTRIES === 'boolean'
      ? permissions.JOURNAL_ENTRIES
      : DEFAULT_REVERSAL_PERMISSIONS.JOURNAL_ENTRIES,
  INVOICES:
    typeof permissions?.INVOICES === 'boolean'
      ? permissions.INVOICES
      : DEFAULT_REVERSAL_PERMISSIONS.INVOICES,
  EXPENSES:
    typeof permissions?.EXPENSES === 'boolean'
      ? permissions.EXPENSES
      : DEFAULT_REVERSAL_PERMISSIONS.EXPENSES,
  RECEIVABLES:
    typeof permissions?.RECEIVABLES === 'boolean'
      ? permissions.RECEIVABLES
      : DEFAULT_REVERSAL_PERMISSIONS.RECEIVABLES,
  PAYABLES:
    typeof permissions?.PAYABLES === 'boolean'
      ? permissions.PAYABLES
      : DEFAULT_REVERSAL_PERMISSIONS.PAYABLES,
  VENDOR_BILLS:
    typeof permissions?.VENDOR_BILLS === 'boolean'
      ? permissions.VENDOR_BILLS
      : DEFAULT_REVERSAL_PERMISSIONS.VENDOR_BILLS,
  EMPLOYEE_PAYROLL:
    typeof permissions?.EMPLOYEE_PAYROLL === 'boolean'
      ? permissions.EMPLOYEE_PAYROLL
      : DEFAULT_REVERSAL_PERMISSIONS.EMPLOYEE_PAYROLL,
});

type PasswordField =
  | 'currentPassword'
  | 'newPassword'
  | 'confirmPassword';

type ResetPasswordField = 'newPassword' | 'confirmPassword';

const validateStrongPassword = (password: string): string => {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Password must contain 8 characters.';
  if (password.length > 8) return 'Password must not exceed 8 characters.';
  if (/\s/.test(password)) return 'Password must not contain spaces.';
  if (!/[A-Z]/.test(password)) return 'Include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Include at least one number.';
  if (!/[@#$!%*?&]/.test(password)) {
    return 'Include at least one special character (@#$!%*?&).';
  }

  return '';
};

export default function SettingsPage() {
  const router = useRouter();
  const { user, setUser } = useAuthStore();

  const fetchFinancialYearsFromStore = useFinancialYearStore(
    (state) => state.fetchFinancialYears,
  );

  const [resolvedUser, setResolvedUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(!user?.role);

  const currentUser = user?.role ? user : resolvedUser;
  const isCEO = currentUser?.role === 'CEO';
  const isAccountant = currentUser?.role === 'ACCOUNTANT';

  // Message timers
  const messageTimers = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});

  const showTimedMessage = (
    key: string,
    setter: (message: string) => void,
    message: string,
    duration: number,
  ) => {
    if (messageTimers.current[key]) {
      clearTimeout(messageTimers.current[key]);
    }

    setter(message);

    messageTimers.current[key] = setTimeout(() => {
      setter('');
      delete messageTimers.current[key];
    }, duration);
  };

  useEffect(() => {
    return () => {
      Object.values(messageTimers.current).forEach(clearTimeout);
      messageTimers.current = {};
    };
  }, []);

  // Refresh loading states
  const [refreshingAccountant, setRefreshingAccountant] = useState(false);
  const [refreshingSecurity, setRefreshingSecurity] = useState(false);

  // Company settings
  const [settings, setSettings] = useState<CompanySettings>({
    legal_name: 'Durozen Technologies Pvt. Ltd.',
    gstin: '33AABCD1234E1Z5',
    address: '123 Tech Park, Anna Salai',
    city: 'Chennai',
    state: 'Tamil Nadu',
    state_code: '33',
    pincode: '600002',
    phone: '+91 98765 43210',
    email: 'accounts@durozen.com',
    pdf_footer_text: DEFAULT_PDF_FOOTER_TEXT,
  });

  const [saving, setSaving] = useState(false);
  const [companyLogoPreview, setCompanyLogoPreview] = useState<string | null>(null);
  const [selectedCompanyLogo, setSelectedCompanyLogo] = useState<File | null>(null);
  const [companyLogoRemovalPending, setCompanyLogoRemovalPending] = useState(false);
  const [savingCompanyLogo, setSavingCompanyLogo] = useState(false);
  const [companyLogoError, setCompanyLogoError] = useState('');
  const [companyLogoMessage, setCompanyLogoMessage] = useState('');
  const companyLogoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (companyLogoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(companyLogoPreview);
      }
    };
  }, [companyLogoPreview]);

  // Financial years
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [savingFinancialYear, setSavingFinancialYear] = useState(false);
  const [loadingFinancialYears, setLoadingFinancialYears] = useState(false);
  const [closingFinancialYearId, setClosingFinancialYearId] = useState('');
  const [financialYearFormOpen, setFinancialYearFormOpen] = useState(false);
  const [editingFinancialYearId, setEditingFinancialYearId] = useState('');

  const [financialYearForm, setFinancialYearForm] = useState({
    name: '',
    start_date: '',
    end_date: '',
  });

  const [financialYearMessage, setFinancialYearMessage] = useState('');
  const [financialYearError, setFinancialYearError] = useState('');

  // CEO password
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const [passwordErrors, setPasswordErrors] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const [passwordMessage, setPasswordMessage] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const passwordChangeInFlight = useRef(false);

  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Accountant
  const [accountant, setAccountant] = useState<Accountant | null>(null);
  const [loadingAccountant, setLoadingAccountant] = useState(false);
  const [updatingReversalPage, setUpdatingReversalPage] =
    useState<ReversalPage | null>(null);
  const [reversalPageMessage, setReversalPageMessage] = useState('');
  const [reversalPageError, setReversalPageError] = useState('');

  const [resetPasswordData, setResetPasswordData] = useState({
    newPassword: '',
    confirmPassword: '',
  });

  const [resetPasswordErrors, setResetPasswordErrors] = useState({
    newPassword: '',
    confirmPassword: '',
  });

  const [resetPasswordMessage, setResetPasswordMessage] = useState('');
  const [resetPasswordError, setResetPasswordError] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);

  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);

  const [accountActionLoading, setAccountActionLoading] = useState(false);
  const [accountMessage, setAccountMessage] = useState('');
  const [accountError, setAccountError] = useState('');

  // Authentication
  useEffect(() => {
    let mounted = true;
    if (user?.role) {
      void Promise.resolve().then(() => {
        if (mounted) setAuthLoading(false);
      });
      return () => {
        mounted = false;
      };
    }

    api.get('/auth/me')
      .then((res) => {
        const data = res.data?.data ?? res.data;
        const authenticatedUser = data?.user ?? data?.data?.user ?? data;

        if (mounted && authenticatedUser?.role) {
          setResolvedUser(authenticatedUser);
          setUser(authenticatedUser);
        } else if (mounted) {
          router.replace('/login');
        }
      })
      .catch(() => {
        if (mounted) router.replace('/login');
      })
      .finally(() => {
        if (mounted) setAuthLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [user?.role, setUser, router]);

  // Load company settings
  const loadCompanyLogo = async (logoId: string | null) => {
    if (!logoId) {
      setCompanyLogoPreview(null);
      return;
    }

    try {
      const response = await api.get<Blob>('/company/logo', {
        responseType: 'blob',
      });
      if (response.status === 204 || response.data.size === 0) {
        setCompanyLogoPreview(null);
        return;
      }
      setCompanyLogoPreview(URL.createObjectURL(response.data));
    } catch (error: unknown) {
      setCompanyLogoError(
        getApiErrorMessage(error, 'Unable to load the active company logo.'),
      );
    }
  };

  const loadCompanySettings = async () => {
    try {
      const response = await api.get<unknown>('/company/settings');
      const payload = response.data;
      const data =
        isRecord(payload) && 'data' in payload ? payload.data : payload;

      if (isRecord(data)) {
        setSettings((prev) => ({
          ...prev,
          ...data,
          pdf_footer_text:
            typeof data.pdf_footer_text === 'string'
              ? data.pdf_footer_text
              : DEFAULT_PDF_FOOTER_TEXT,
        }));
        await loadCompanyLogo(
          typeof data.logo_url === 'string' ? data.logo_url : null,
        );
      }
    } catch (error) {
      console.error('Failed to load company settings:', error);
    }
  };

  const handleCompanyLogoSelection = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const extension = file.name.split('.').pop()?.toLowerCase();
    const validType =
      (extension === 'png' && file.type === 'image/png') ||
      (['jpg', 'jpeg'].includes(extension ?? '') && file.type === 'image/jpeg');
    if (!validType) {
      setCompanyLogoError('Choose a PNG, JPG, or JPEG image.');
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setCompanyLogoError('Company logo must be between 1 byte and 5 MB.');
      return;
    }

    setCompanyLogoError('');
    setCompanyLogoMessage('');
    setSelectedCompanyLogo(file);
    setCompanyLogoRemovalPending(false);
    setCompanyLogoPreview(URL.createObjectURL(file));
  };

  const handleSaveCompanyLogo = async () => {
    if (!isCEO || (!selectedCompanyLogo && !companyLogoRemovalPending)) return;

    setSavingCompanyLogo(true);
    setCompanyLogoError('');
    setCompanyLogoMessage('');
    try {
      if (selectedCompanyLogo) {
        const formData = new FormData();
        formData.append('logo', selectedCompanyLogo);
        const response = await api.post<unknown>('/company/logo', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        const payload = response.data;
        const data =
          isRecord(payload) && 'data' in payload ? payload.data : payload;
        const logoId = isRecord(data) ? data.logo_url : null;
        if (typeof logoId === 'string') {
          setSettings((previous) => ({ ...previous, logo_url: logoId }));
          await loadCompanyLogo(logoId);
        }
      } else {
        await api.delete('/company/logo');
        setSettings((previous) => ({ ...previous, logo_url: null }));
        setCompanyLogoPreview(null);
      }

      setSelectedCompanyLogo(null);
      setCompanyLogoRemovalPending(false);
      setCompanyLogoMessage('Company logo saved successfully.');
    } catch (error: unknown) {
      setCompanyLogoError(
        getApiErrorMessage(error, 'Unable to save the company logo.'),
      );
    } finally {
      setSavingCompanyLogo(false);
    }
  };

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadCompanySettings();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.role]);

  // Load financial years
  const loadFinancialYears = async () => {
    if (!isCEO) return;

    setLoadingFinancialYears(true);

    try {
      const response = await api.get('/financial-years');
      const data = response.data?.data ?? response.data;

      setFinancialYears(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      showTimedMessage(
        'financialYearError',
        setFinancialYearError,
        getApiErrorMessage(err, 'Unable to load financial years.'),
        3000,
      );
    } finally {
      setLoadingFinancialYears(false);
    }
  };

  useEffect(() => {
    if (!isCEO) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadFinancialYears();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCEO]);

  // Load Accountant
  const loadAccountant = async () => {
    if (!isCEO) return;

    setLoadingAccountant(true);

    try {
      const response = await api.get('/users');
      const data = response.data?.data ?? response.data;
      const users = Array.isArray(data) ? data : [];

      const accountantUser = users.find(
        (item: Accountant) => item.role === 'ACCOUNTANT',
      );

      setAccountant(
        accountantUser
          ? {
              ...accountantUser,
              reversal_page_permissions: normalizeReversalPermissions(
                accountantUser.reversal_page_permissions,
              ),
            }
          : null,
      );
    } catch (error) {
      console.error('Failed to load Accountant:', error);
    } finally {
      setLoadingAccountant(false);
    }
  };

  useEffect(() => {
    if (!isCEO) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadAccountant();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCEO]);

  const handleReversalPagePermissionChange = async (
    page: ReversalPage,
  ) => {
    if (
      !isCEO ||
      !accountant ||
      updatingReversalPage ||
      accountant.status === 'INACTIVE'
    ) {
      return;
    }

    const currentPermissions = normalizeReversalPermissions(
      accountant.reversal_page_permissions,
    );
    const newPermission = !currentPermissions[page];
    const pageLabel =
      REVERSAL_PAGES.find((item) => item.key === page)?.label || page;

    if (
      !window.confirm(
        `Are you sure you want to ${newPermission ? 'enable' : 'disable'} Accountant reversal permission for ${pageLabel}?`,
      )
    ) {
      return;
    }

    const updatedPermissions: ReversalPagePermissions = {
      ...currentPermissions,
      [page]: newPermission,
    };

    setUpdatingReversalPage(page);
    setReversalPageMessage('');
    setReversalPageError('');

    try {
      await api.put(
        `/users/${accountant.id}/reversal-page-permissions`,
        {
          reversal_page_permissions: updatedPermissions,
        },
      );

      setAccountant((current) =>
        current
          ? {
              ...current,
              reversal_page_permissions: updatedPermissions,
            }
          : current,
      );

      showTimedMessage(
        'reversalPageSuccess',
        setReversalPageMessage,
        `${pageLabel} reversal permission ${newPermission ? 'enabled' : 'disabled'} successfully.`,
        5000,
      );
    } catch (error: unknown) {
      showTimedMessage(
        'reversalPageError',
        setReversalPageError,
        getApiErrorMessage(error, 'Unable to update page reversal permission.'),
        4000,
      );
    } finally {
      setUpdatingReversalPage(null);
    }
  };

  // Refresh Manage Chief Accountant section
  const handleRefreshAccountant = async () => {
    setResetPasswordData({
      newPassword: '',
      confirmPassword: '',
    });

    setResetPasswordErrors({
      newPassword: '',
      confirmPassword: '',
    });

    setResetPasswordMessage('');
    setResetPasswordError('');
    setAccountMessage('');
    setAccountError('');

    setShowResetNewPassword(false);
    setShowResetConfirmPassword(false);

    setRefreshingAccountant(true);

    try {
      await loadAccountant();
    } finally {
      setRefreshingAccountant(false);
    }
  };

  // Refresh Security & Password section
  const handleRefreshSecurity = async () => {
    setPasswordData({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });

    setPasswordErrors({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });

    setPasswordMessage('');

    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);

    setRefreshingSecurity(true);

    try {
      const response = await api.get('/auth/me');
      const data = response.data?.data ?? response.data;
      const refreshedUser = data?.user ?? data;

      if (refreshedUser?.role) {
        setUser(refreshedUser);
        setResolvedUser(refreshedUser);
      }
    } catch (error) {
      console.error('Unable to refresh security details:', error);
    } finally {
      setRefreshingSecurity(false);
    }
  };

  // Financial year handlers
  const handleAddFinancialYear = () => {
    setEditingFinancialYearId('');
    setFinancialYearFormOpen(true);

    setFinancialYearForm({
      name: '',
      start_date: '',
      end_date: '',
    });

    setFinancialYearMessage('');
    setFinancialYearError('');
  };

  const handleEditFinancialYear = (fy: FinancialYear) => {
    setEditingFinancialYearId(fy.id);
    setFinancialYearFormOpen(true);

    setFinancialYearForm({
      name: fy.name,
      start_date: String(fy.start_date).slice(0, 10),
      end_date: String(fy.end_date).slice(0, 10),
    });

    setFinancialYearMessage('');
    setFinancialYearError('');
  };

  const handleCancelFinancialYear = () => {
    setEditingFinancialYearId('');
    setFinancialYearFormOpen(false);

    setFinancialYearForm({
      name: '',
      start_date: '',
      end_date: '',
    });
  };

  const handleSaveFinancialYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCEO) return;

    setSavingFinancialYear(true);

    try {
      const payload = {
        name: financialYearForm.name.trim(),
        start_date: financialYearForm.start_date,
        end_date: financialYearForm.end_date,
      };

      if (editingFinancialYearId) {
        await api.put(
          `/financial-years/${editingFinancialYearId}`,
          payload,
        );

        showTimedMessage(
          'financialYearSuccess',
          setFinancialYearMessage,
          'Financial year updated successfully.',
          5000,
        );
      } else {
        await api.post('/financial-years', payload);

        showTimedMessage(
          'financialYearSuccess',
          setFinancialYearMessage,
          'Financial year created successfully.',
          5000,
        );
      }

      setFinancialYearFormOpen(false);
      setEditingFinancialYearId('');

      setFinancialYearForm({
        name: '',
        start_date: '',
        end_date: '',
      });

      await loadFinancialYears();
    } catch (err: unknown) {
      showTimedMessage(
        'financialYearError',
        setFinancialYearError,
        getApiErrorMessage(err, 'Unable to save financial year.'),
        3000,
      );
    } finally {
      setSavingFinancialYear(false);
    }
  };

  // CEO manually closes the active Financial Year
  const handleCloseFinancialYear = async (fy: FinancialYear) => {
    if (!isCEO || fy.status !== 'ACTIVE') return;

    const confirmed = window.confirm(
      `Are you sure you want to close Financial Year ${fy.name}?\n\n` +
      'Please verify the Trial Balance, Profit & Loss and Balance Sheet before closing.\n\n' +
      'The next Financial Year will become active after successful closing.',
    );

    if (!confirmed) return;

    setClosingFinancialYearId(fy.id);
    setFinancialYearMessage('');
    setFinancialYearError('');

    try {
      await api.patch(`/financial-years/${fy.id}/close`);

      await loadFinancialYears();

      // Select the newly active Financial Year in the header.
      await fetchFinancialYearsFromStore(true);

      showTimedMessage(
        'financialYearSuccess',
        setFinancialYearMessage,
        `Financial Year ${fy.name} closed successfully.`,
        5000,
      );
    } catch (err: unknown) {
      showTimedMessage(
        'financialYearError',
        setFinancialYearError,
        getApiErrorMessage(err, 'Unable to close Financial Year.'),
        5000,
      );
    } finally {
      setClosingFinancialYearId('');
    }
  };

  // Save company settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isCEO) return;

    setSaving(true);

    try {
      await api.put('/company/settings', settings);
      alert('Company settings updated successfully!');
    } catch (err: unknown) {
      alert(getApiErrorMessage(err, 'Failed to update settings.'));
    } finally {
      setSaving(false);
    }
  };

  // CEO changes own password
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCEO || passwordChangeInFlight.current) return;

    const { currentPassword, newPassword, confirmPassword } = passwordData;

    const errors = {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    };

    if (!currentPassword) {
      errors.currentPassword = 'Current password is required.';
    }

    const validationError = validateStrongPassword(newPassword);

    if (validationError) {
      errors.newPassword = validationError;
    } else if (newPassword === currentPassword) {
      errors.newPassword =
        'New password must be different from current password.';
    }

    if (!confirmPassword) {
      errors.confirmPassword = 'Please confirm your new password.';
    } else if (newPassword !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setPasswordErrors(errors);

    if (Object.values(errors).some(Boolean)) return;

    passwordChangeInFlight.current = true;
    setChangingPassword(true);

    try {
      await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
      });

      setPasswordData({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });

      setPasswordErrors({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });

      showTimedMessage(
        'passwordSuccess',
        setPasswordMessage,
        'Password changed successfully!',
        5000,
      );

      setUser(null);

      window.setTimeout(() => {
        router.replace('/login');
      }, 5000);
    } catch (err: unknown) {
      setPasswordErrors((prev) => ({
        ...prev,
        currentPassword: getApiErrorMessage(
          err,
          'Unable to change password.',
        ),
      }));
    } finally {
      passwordChangeInFlight.current = false;
      setChangingPassword(false);
    }
  };

  // CEO resets Accountant password
  const handleResetAccountantPassword = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isCEO || !accountant) return;

    const { newPassword, confirmPassword } = resetPasswordData;

    const errors = {
      newPassword: validateStrongPassword(newPassword),
      confirmPassword: '',
    };

    if (!errors.newPassword) {
      if (!confirmPassword) {
        errors.confirmPassword = 'Please confirm the new password.';
      } else if (newPassword !== confirmPassword) {
        errors.confirmPassword = 'Passwords do not match.';
      }
    }

    setResetPasswordErrors(errors);

    if (Object.values(errors).some(Boolean)) return;

    setResettingPassword(true);

    try {
      await api.post(`/users/${accountant.id}/reset-password`, {
        newPassword,
      });

      setResetPasswordData({
        newPassword: '',
        confirmPassword: '',
      });

      setResetPasswordErrors({
        newPassword: '',
        confirmPassword: '',
      });

      showTimedMessage(
        'resetSuccess',
        setResetPasswordMessage,
        'Accountant password updated successfully!',
        5000,
      );
    } catch (err: unknown) {
      showTimedMessage(
        'resetError',
        setResetPasswordError,
        getApiErrorMessage(err, 'Unable to update Accountant password.'),
        3000,
      );
    } finally {
      setResettingPassword(false);
    }
  };

  // Deactivate Accountant
  const handleDeactivateAccountant = async () => {
    if (!isCEO || !accountant || accountant.status === 'INACTIVE') return;

    const confirmed = window.confirm(
      `Are you sure you want to deactivate ${accountant.name}? They will no longer be able to access the system.`,
    );

    if (!confirmed) return;

    setAccountActionLoading(true);

    try {
      await api.put(`/users/${accountant.id}/deactivate`);

      setAccountant({ ...accountant, status: 'INACTIVE' });

      showTimedMessage(
        'accountSuccess',
        setAccountMessage,
        `${accountant.name}'s account has been deactivated successfully.`,
        5000,
      );
    } catch (err: unknown) {
      showTimedMessage(
        'accountError',
        setAccountError,
        getApiErrorMessage(err, 'Unable to deactivate Accountant account.'),
        3000,
      );
    } finally {
      setAccountActionLoading(false);
    }
  };

  // Reactivate Accountant
  const handleReactivateAccountant = async () => {
    if (!isCEO || !accountant || accountant.status !== 'INACTIVE') return;

    const confirmed = window.confirm(
      `Are you sure you want to reactivate ${accountant.name}?`,
    );

    if (!confirmed) return;

    setAccountActionLoading(true);

    try {
      await api.put(`/users/${accountant.id}/reactivate`);

      setAccountant({ ...accountant, status: 'ACTIVE' });

      showTimedMessage(
        'accountSuccess',
        setAccountMessage,
        `${accountant.name}'s account has been reactivated successfully.`,
        5000,
      );
    } catch (err: unknown) {
      showTimedMessage(
        'accountError',
        setAccountError,
        getApiErrorMessage(err, 'Unable to reactivate Accountant account.'),
        3000,
      );
    } finally {
      setAccountActionLoading(false);
    }
  };

  // CEO password fields
  const renderPasswordInput = (
    label: string,
    value: string,
    field: PasswordField,
    visible: boolean,
    toggleVisibility: () => void,
    placeholder: string,
  ) => {
    const error = passwordErrors[field];

    const confirmDisabled =
      field === 'confirmPassword' &&
      Boolean(
        validateStrongPassword(passwordData.newPassword) ||
          passwordData.newPassword === passwordData.currentPassword,
      );

    return (
      <div className="min-w-0">
        <label className="block text-xs font-semibold text-[#17223a] mb-1">
          {label}
        </label>

        <div className="relative">
          <input
            type={visible ? 'text' : 'password'}
            value={value}
            maxLength={field === 'currentPassword' ? 72 : 8}
            onChange={(e) => {
              const inputValue = e.target.value;

              if (field !== 'currentPassword' && inputValue.length > 8) {
                return;
              }

              if (field === 'newPassword') {
                const validationError = validateStrongPassword(inputValue);

                setPasswordData((prev) => ({
                  ...prev,
                  newPassword: inputValue,
                  confirmPassword: '',
                }));

                setPasswordErrors((prev) => ({
                  ...prev,
                  newPassword:
                    validationError ||
                    (inputValue === passwordData.currentPassword
                      ? 'New password must be different from current password.'
                      : ''),
                  confirmPassword: '',
                }));
              } else if (field === 'confirmPassword') {
                setPasswordData((prev) => ({
                  ...prev,
                  confirmPassword: inputValue,
                }));

                setPasswordErrors((prev) => ({
                  ...prev,
                  confirmPassword:
                    inputValue !== passwordData.newPassword
                      ? 'Passwords do not match.'
                      : '',
                }));
              } else {
                setPasswordData((prev) => ({
                  ...prev,
                  currentPassword: inputValue,
                }));

                setPasswordErrors((prev) => ({
                  ...prev,
                  currentPassword: '',
                  newPassword:
                    passwordData.newPassword === inputValue
                      ? 'New password must be different from current password.'
                      : validateStrongPassword(passwordData.newPassword),
                }));
              }

              setPasswordMessage('');
            }}
            placeholder={placeholder}
            autoComplete={
              field === 'currentPassword'
                ? 'current-password'
                : 'new-password'
            }
            disabled={changingPassword || confirmDisabled}
            aria-invalid={Boolean(error)}
            className={`w-full h-9 px-2.5 pr-8 rounded-md outline-none text-xs text-[#17223a] placeholder:text-[#a0a9b7] border focus:ring-1 disabled:bg-[#f6f8fb] ${
              error
                ? 'border-red-400 focus:border-red-500 focus:ring-red-200 bg-red-50/30'
                : 'border-[#e8edf3] focus:border-[#173e48] focus:ring-[#173e48]'
            }`}
          />

          <button
            type="button"
            onClick={toggleVisibility}
            disabled={changingPassword || confirmDisabled}
            aria-label={visible ? 'Hide password' : 'Show password'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#758195] hover:text-[#173e48]"
          >
            {visible ? (
              <EyeOff className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {error && (
          <p className="mt-1 text-[10px] leading-4 text-red-600">
            {error}
          </p>
        )}
      </div>
    );
  };

  // Accountant password fields
  const renderResetPasswordInput = (
    label: string,
    field: ResetPasswordField,
    visible: boolean,
    toggleVisibility: () => void,
    placeholder: string,
  ) => {
    const value = resetPasswordData[field];
    const error = resetPasswordErrors[field];

    const confirmDisabled =
      field === 'confirmPassword' &&
      Boolean(validateStrongPassword(resetPasswordData.newPassword));

    return (
      <div className="min-w-0">
        <label className="block text-xs font-semibold text-[#17223a] mb-1">
          {label}
        </label>

        <div className="relative">
          <input
            type={visible ? 'text' : 'password'}
            value={value}
            maxLength={8}
            onChange={(e) => {
              const inputValue = e.target.value;
              if (inputValue.length > 8) return;

              if (field === 'newPassword') {
                const validationError = validateStrongPassword(inputValue);

                setResetPasswordData((prev) => ({
                  ...prev,
                  newPassword: inputValue,
                  confirmPassword: '',
                }));

                setResetPasswordErrors((prev) => ({
                  ...prev,
                  newPassword: validationError,
                  confirmPassword: '',
                }));
              } else {
                setResetPasswordData((prev) => ({
                  ...prev,
                  confirmPassword: inputValue,
                }));

                setResetPasswordErrors((prev) => ({
                  ...prev,
                  confirmPassword:
                    inputValue !== resetPasswordData.newPassword
                      ? 'Passwords do not match.'
                      : '',
                }));
              }

              setResetPasswordMessage('');
              setResetPasswordError('');
            }}
            placeholder={placeholder}
            autoComplete="new-password"
            disabled={resettingPassword || confirmDisabled}
            aria-invalid={Boolean(error)}
            className={`w-full h-9 px-2.5 pr-8 rounded-md outline-none text-xs text-[#17223a] placeholder:text-[#a0a9b7] border focus:ring-1 disabled:bg-[#f6f8fb] ${
              error
                ? 'border-red-400 focus:border-red-500 focus:ring-red-200 bg-red-50/30'
                : 'border-[#e8edf3] focus:border-[#173e48] focus:ring-[#173e48]'
            }`}
          />

          <button
            type="button"
            onClick={toggleVisibility}
            disabled={resettingPassword || confirmDisabled}
            aria-label={visible ? 'Hide password' : 'Show password'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#758195] hover:text-[#173e48]"
          >
            {visible ? (
              <EyeOff className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {error && (
          <p className="mt-1 text-[10px] leading-4 text-red-600">
            {error}
          </p>
        )}
      </div>
    );
  };

  if (authLoading || !currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fb]">
        <p className="text-sm text-[#758195]">Loading settings...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          title="Company & System Settings"
          subtitle="Configure company information, financial years and account security"
        />

        <div className="p-3 sm:p-4 md:p-5 lg:p-6 space-y-4 sm:space-y-5 max-w-4xl mx-auto w-full">

          {/* Company GST & Legal Profile */}
          <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">
            <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
              <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48]">
                <Building2 className="h-4 w-4" />
              </div>

              <div>
                <h3 className="font-bold text-xs text-[#17223a]">
                  Company GST & Legal Profile
                </h3>
                <p className="text-[10px] text-[#758195] mt-0.5">
                  Used for invoicing, statutory reporting and tax identification
                </p>
                {isAccountant && (
                  <p className="text-[10px] text-[#1b9e76] mt-1 font-semibold">
                    Read-only access
                  </p>
                )}
              </div>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block font-semibold text-xs text-[#17223a] mb-1">
                    Company Legal Name
                  </label>
                  <input
                    type="text"
                    disabled={!isCEO}
                    value={settings.legal_name || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, legal_name: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-xs text-[#17223a] mb-1">
                    Company GSTIN *
                  </label>
                  <input
                    type="text"
                    disabled={!isCEO}
                    value={settings.gstin || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, gstin: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
                <div>
                  <label className="block font-semibold text-xs text-[#17223a] mb-1">
                    Registered Address
                  </label>
                  <input
                    type="text"
                    disabled={!isCEO}
                    value={settings.address || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, address: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-xs text-[#17223a] mb-1">
                    City
                  </label>
                  <input
                    type="text"
                    disabled={!isCEO}
                    value={settings.city || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, city: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-xs text-[#17223a] mb-1">
                    State & GST Code
                  </label>
                  <input
                    type="text"
                    disabled
                    value={`${settings.state || ''} (${settings.state_code || ''})`}
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] bg-[#f6f8fb]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="pdf-footer-text"
                  className="block font-semibold text-xs text-[#17223a] mb-1"
                >
                  PDF Footer Text
                </label>
                <input
                  id="pdf-footer-text"
                  type="text"
                  disabled={!isCEO}
                  value={settings.pdf_footer_text}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      pdf_footer_text: event.target.value,
                    })
                  }
                  className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                />
                <div className="mt-2 rounded-md border border-[#e8edf3] bg-[#f6f8fb] px-3 py-2">
                  <p className="text-[10px] font-semibold text-[#758195]">
                    Preview
                  </p>
                  <p className="mt-1 text-center text-[10px] text-[#526174]">
                    {settings.pdf_footer_text}
                  </p>
                </div>
              </div>

              {isCEO && (
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              )}
            </form>

            <div className="border-t border-[#e8edf3] pt-4 space-y-3">
              <div>
                <h4 className="font-bold text-xs text-[#17223a]">
                  Company Logo
                </h4>
                <p className="text-[10px] text-[#758195] mt-0.5">
                  The active logo is reused in company PDF downloads.
                </p>
                {isAccountant && (
                  <p className="text-[10px] text-[#1b9e76] mt-1 font-semibold">
                    Read-only access
                  </p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="w-36 h-24 rounded-md border border-[#e8edf3] bg-[#f6f8fb] flex items-center justify-center overflow-hidden">
                  {companyLogoPreview ? (
                    <Image
                      src={companyLogoPreview}
                      alt="Active company logo preview"
                      width={144}
                      height={96}
                      unoptimized
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <span className="text-[10px] text-[#758195]">
                      No company logo uploaded
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-2">
                  <p className="text-[10px] text-[#758195]">
                    PNG, JPG, and JPEG files up to 5 MB are supported.
                  </p>
                  {isCEO && (
                    <>
                      <input
                        ref={companyLogoInputRef}
                        type="file"
                        accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                        onChange={handleCompanyLogoSelection}
                        className="hidden"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => companyLogoInputRef.current?.click()}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-semibold"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {settings.logo_url ? 'Replace Logo' : 'Upload Company Logo'}
                        </button>
                        {(settings.logo_url || selectedCompanyLogo) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCompanyLogo(null);
                              setCompanyLogoPreview(null);
                              setCompanyLogoRemovalPending(
                                Boolean(settings.logo_url),
                              );
                              setCompanyLogoError('');
                              setCompanyLogoMessage('');
                            }}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#526174] hover:bg-[#f6f8fb] text-xs font-semibold"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove Logo
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleSaveCompanyLogo}
                          disabled={
                            savingCompanyLogo ||
                            (!selectedCompanyLogo &&
                              !companyLogoRemovalPending)
                          }
                          className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#173e48] hover:bg-[#f6f8fb] text-xs font-semibold disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {savingCompanyLogo ? 'Saving...' : 'Save Logo'}
                        </button>
                      </div>
                    </>
                  )}
                  {companyLogoRemovalPending && (
                    <p className="text-[10px] text-[#758195]">
                      The active logo will be removed when you save.
                    </p>
                  )}
                  {companyLogoError && (
                    <p role="alert" className="text-[10px] text-red-600">
                      {companyLogoError}
                    </p>
                  )}
                  {companyLogoMessage && (
                    <p role="status" className="text-[10px] text-green-700">
                      {companyLogoMessage}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Financial Years */}
          {isCEO && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[#e8edf3]">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-lg bg-[#edf6f4] text-[#1b9e76]">
                    <Calendar className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-xs text-[#17223a]">
                      Financial Years
                    </h3>
                    <p className="text-[10px] text-[#758195] mt-0.5">
                      Manage fiscal periods for reporting and financial records
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={loadFinancialYears}
                    disabled={loadingFinancialYears}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#526174] hover:bg-[#f6f8fb] text-xs font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingFinancialYears ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>

                  <button
                    type="button"
                    onClick={handleAddFinancialYear}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Financial Year
                  </button>
                </div>
              </div>

              {financialYearMessage && (
                <p role="status" className="text-xs text-green-700">
                  {financialYearMessage}
                </p>
              )}

              {financialYearError && (
                <p role="alert" className="text-xs text-red-600">
                  {financialYearError}
                </p>
              )}

              {financialYearFormOpen && (
                <form
                  onSubmit={handleSaveFinancialYear}
                  className="p-3 rounded-lg border border-[#e8edf3] bg-[#fafcfd] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-[#17223a]">
                      {editingFinancialYearId ? 'Edit Financial Year' : 'Create Financial Year'}
                    </h4>
                    <button
                      type="button"
                      onClick={handleCancelFinancialYear}
                      className="p-1 rounded-md text-[#758195] hover:bg-[#edf1f5]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#17223a] mb-1">
                      Financial Year Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={50}
                      placeholder="Example: 2026-27"
                      value={financialYearForm.name}
                      onChange={(e) =>
                        setFinancialYearForm((prev) => ({
                          ...prev,
                          name: e.target.value,
                        }))
                      }
                      disabled={savingFinancialYear}
                      className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#17223a] mb-1">
                        Start Date
                      </label>
                      <input
                        type="date"
                        required
                        value={financialYearForm.start_date}
                        onChange={(e) =>
                          setFinancialYearForm((prev) => ({
                            ...prev,
                            start_date: e.target.value,
                          }))
                        }
                        disabled={savingFinancialYear}
                        className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#17223a] mb-1">
                        End Date
                      </label>
                      <input
                        type="date"
                        required
                        value={financialYearForm.end_date}
                        onChange={(e) =>
                          setFinancialYearForm((prev) => ({
                            ...prev,
                            end_date: e.target.value,
                          }))
                        }
                        disabled={savingFinancialYear}
                        className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleCancelFinancialYear}
                      disabled={savingFinancialYear}
                      className="px-4 py-2 rounded-md border border-[#e8edf3] text-[#526174] text-xs font-semibold"
                    >
                      Cancel
                    </button>

                    <button
                      type="submit"
                      disabled={savingFinancialYear}
                      className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#173e48] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingFinancialYear ? 'Saving...' : 'Save Financial Year'}
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-[#e8edf3] text-xs">
                {financialYears.map((fy) => (
                  <div
                    key={fy.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div>
                      <p className="font-semibold text-[#17223a]">
                        FY {fy.name}
                      </p>
                      <p className="text-[10px] text-[#758195] mt-1">
                        {String(fy.start_date).slice(0, 10)}
                        {' to '}
                        {String(fy.end_date).slice(0, 10)}
                      </p>
                      <span className={`inline-block mt-1 px-2 py-1 rounded-full text-[10px] font-semibold ${
                        fy.status === 'ACTIVE'
                          ? 'bg-[#edf6f4] text-[#1b9e76]'
                          : 'bg-[#f6f8fb] text-[#758195]'
                      }`}>
                        {fy.status}
                      </span>
                    </div>

                    {fy.status === 'ACTIVE' && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          type="button"
                          onClick={() => handleEditFinancialYear(fy)}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4] text-xs font-semibold"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCloseFinancialYear(fy)}
                          disabled={Boolean(closingFinancialYearId)}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold disabled:opacity-50"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          {closingFinancialYearId === fy.id
                            ? 'Closing...'
                            : 'Close Financial Year'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {loadingFinancialYears && financialYears.length === 0 && (
                  <p className="py-4 text-center text-[10px] text-[#758195]">
                    Loading financial years...
                  </p>
                )}

                {!loadingFinancialYears && financialYears.length === 0 && (
                  <p className="py-4 text-center text-[10px] text-[#758195]">
                    No financial years available.
                  </p>
                )}
              </div>
            </section>
          )}

          {/* User Roles & Access Permissions */}
          <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-3">
            <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
              <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48]">
                <Shield className="h-4 w-4" />
              </div>
              <div>
                <h3 className="font-bold text-xs text-[#17223a]">
                  User Roles & Access Permissions Matrix
                </h3>
                <p className="text-[10px] text-[#758195] mt-0.5">
                  Overview of CEO and Accountant access permissions
                </p>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="bg-[#f6f8fb] font-semibold text-[#8993a5] uppercase tracking-wider text-[10px] border-b border-[#e8edf3]">
                  <tr>
                    <th className="p-2.5 sm:p-3">System Function</th>
                    <th className="p-2.5 sm:p-3 text-center">CEO</th>
                    <th className="p-2.5 sm:p-3 text-center">Accountant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {[
                    ['View dashboard and financial reports', 'Full', 'Full'],
                    ['Create and edit draft invoices', 'Yes', 'Yes'],
                    ['Post invoices and record payments', 'Yes', 'Yes'],
                    ['Manage customers and vendors', 'Yes', 'Yes'],
                    ['Create purchase bills and expenses', 'Yes', 'Yes'],
                    ['Manage employee payroll', 'Yes', 'Yes'],
                    ['View bank and cash balances', 'Yes', 'Yes'],
                    ['Manage GST and accounting settings', 'Yes', 'Restricted'],
                    ['Manage users and permissions', 'Yes', 'No'],
                    ['View audit logs', 'Full', 'Own activity and permitted history'],
                    ['Reverse posted transactions', 'Yes', 'Permission-based'],
                    ['Reverse Employee Payroll', 'Yes', 'Permission-based'],
                    ['Permanently delete posted transactions', 'No', 'No'],
                  ].map(([fn, ceo, acc], idx) => (
                    <tr key={idx} className="hover:bg-[#edf6f4]/40">
                      <td className="p-2.5 sm:p-3 font-medium text-[#17223a]">{fn}</td>
                      <td className="p-2.5 sm:p-3 text-center font-semibold text-[#173e48]">{ceo}</td>
                      <td className="p-2.5 sm:p-3 text-center font-semibold text-[#758195]">{acc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Manage Chief Accountant */}
          {isCEO && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[#e8edf3]">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48]">
                    <Users className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-xs text-[#17223a]">
                      Manage Chief Accountant
                    </h3>
                    <p className="text-[10px] text-[#758195] mt-0.5">
                      CEO access only · Set the Accountant password and manage account access
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshAccountant}
                  disabled={refreshingAccountant || loadingAccountant || accountActionLoading}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#526174] hover:bg-[#f6f8fb] text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      refreshingAccountant || loadingAccountant ? 'animate-spin' : ''
                    }`}
                  />
                  Refresh
                </button>
              </div>

              {loadingAccountant && (
                <p className="text-xs text-[#758195]">
                  Loading Accountant account...
                </p>
              )}

              {!loadingAccountant && !accountant && (
                <p className="text-xs text-[#758195]">
                  No Accountant account found.
                </p>
              )}

              {accountant && (
                <>
                  <div className="pb-3 border-b border-[#e8edf3]">
                    <p className="text-xs font-semibold text-[#17223a]">
                      {accountant.name}
                    </p>
                    <p className="text-[10px] text-[#758195] mt-0.5">
                      {accountant.email}
                    </p>
                    <span className={`inline-block mt-2 px-2 py-1 rounded-full text-[10px] font-semibold ${
                      accountant.status === 'INACTIVE'
                        ? 'bg-red-50 text-red-600'
                        : 'bg-green-50 text-green-700'
                    }`}>
                      {accountant.status}
                    </span>
                  </div>

                  <div className="py-3 border-b border-[#e8edf3] space-y-3">
                    <div>
                      <h4 className="text-xs font-bold text-[#17223a]">
                        Page-wise Reversal Permissions
                      </h4>
                      <p className="text-[10px] text-[#758195] mt-1">
                        Choose the pages where the Accountant may reverse posted transactions. The CEO can always reverse.
                      </p>
                    </div>

                    {reversalPageMessage && (
                      <p role="status" className="text-xs text-green-700">
                        {reversalPageMessage}
                      </p>
                    )}

                    {reversalPageError && (
                      <p role="alert" className="text-xs text-red-600">
                        {reversalPageError}
                      </p>
                    )}

                    <div className="divide-y divide-[#e8edf3]">
                      {REVERSAL_PAGES.map((page) => {
                        const enabled = normalizeReversalPermissions(
                          accountant.reversal_page_permissions,
                        )[page.key];
                        const updating =
                          updatingReversalPage === page.key;

                        return (
                          <div
                            key={page.key}
                            className="py-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#17223a]">
                                {page.label}
                              </p>
                              <p className="text-[10px] text-[#758195] mt-1">
                                {page.description}
                              </p>
                              <p
                                className={`text-[10px] font-semibold mt-1 ${
                                  enabled ? 'text-green-700' : 'text-red-600'
                                }`}
                              >
                                {updating
                                  ? 'Updating...'
                                  : enabled
                                    ? 'Permission enabled'
                                    : 'Permission disabled'}
                              </p>
                            </div>

                            <button
                              type="button"
                              role="switch"
                              aria-label={
                                page.key === 'EMPLOYEE_PAYROLL'
                                  ? 'Allow Accountant to reverse Employee Payroll'
                                  : `Allow Accountant to reverse ${page.label}`
                              }
                              aria-checked={enabled}
                              onClick={() =>
                                handleReversalPagePermissionChange(page.key)
                              }
                              disabled={
                                Boolean(updatingReversalPage) ||
                                loadingAccountant ||
                                accountant.status === 'INACTIVE'
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                                enabled ? 'bg-[#1b9e76]' : 'bg-[#cbd2dc]'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                  enabled ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {accountant.status === 'INACTIVE' && (
                      <p className="text-[10px] text-red-600">
                        Reactivate this account before changing its reversal permissions.
                      </p>
                    )}
                  </div>

                  <form onSubmit={handleResetAccountantPassword} className="space-y-3">
                    <div>
                      <h4 className="text-xs font-bold text-[#17223a]">
                        Set Accountant Password
                      </h4>
                      <p className="text-[10px] text-[#758195] mt-1">
                        The Accountant can log in using this password.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {renderResetPasswordInput(
                        'New Password',
                        'newPassword',
                        showResetNewPassword,
                        () => setShowResetNewPassword(!showResetNewPassword),
                        'Enter new password',
                      )}

                      {renderResetPasswordInput(
                        'Confirm New Password',
                        'confirmPassword',
                        showResetConfirmPassword,
                        () => setShowResetConfirmPassword(!showResetConfirmPassword),
                        'Confirm new password',
                      )}
                    </div>

                    <p className="text-[10px] text-[#758195]">
                      Exactly 8 characters with uppercase, lowercase, number and special character. No spaces allowed.
                    </p>

                    <div className="flex items-center justify-end gap-3 min-h-[40px]">
                      <div className="flex-1 min-w-0 text-right">
                        {resetPasswordError && (
                          <p role="alert" className="text-[10px] font-medium text-red-600">
                            {resetPasswordError}
                          </p>
                        )}

                        {resetPasswordMessage && (
                          <p role="status" className="flex items-center justify-end gap-1.5 text-xs font-medium text-green-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            {resetPasswordMessage}
                          </p>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={
                          resettingPassword ||
                          accountant.status === 'INACTIVE'
                        }
                        className="shrink-0 w-48 h-8 flex items-center justify-center gap-2 px-4 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {resettingPassword ? 'Updating...' : 'Set Password'}
                      </button>
                    </div>

                    {accountant.status === 'INACTIVE' && (
                      <p className="text-[10px] text-red-600">
                        Reactivate this account before setting a new password.
                      </p>
                    )}
                  </form>

                  <div className="pt-3 border-t border-[#e8edf3] space-y-3">
                    <div>
                      <h4 className="text-xs font-bold text-[#17223a]">
                        Accountant Account Access
                      </h4>
                      <p className="text-[10px] text-[#758195] mt-1">
                        Control whether the Accountant can access the system.
                      </p>
                    </div>

                    {accountMessage && (
                      <p role="status" className="text-xs text-green-700">
                        {accountMessage}
                      </p>
                    )}

                    {accountError && (
                      <p role="alert" className="text-xs text-red-600">
                        {accountError}
                      </p>
                    )}

                    <div className="flex justify-end">
                      {accountant.status === 'INACTIVE' ? (
                        <button
                          type="button"
                          onClick={handleReactivateAccountant}
                          disabled={accountActionLoading}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-green-50 text-green-700 hover:bg-green-100 disabled:opacity-50"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          {accountActionLoading ? 'Processing...' : 'Reactivate Accountant'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleDeactivateAccountant}
                          disabled={accountActionLoading}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-50"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          {accountActionLoading ? 'Processing...' : 'Deactivate Accountant'}
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>
          )}

          {/* Security & Password */}
          {isCEO && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[#e8edf3]">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48]">
                    <Lock className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-xs text-[#17223a]">
                      Security & Password
                    </h3>
                    <p className="text-[10px] text-[#758195] mt-0.5">
                      Update your CEO account password
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshSecurity}
                  disabled={refreshingSecurity || changingPassword}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#526174] hover:bg-[#f6f8fb] text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      refreshingSecurity ? 'animate-spin' : ''
                    }`}
                  />
                  Refresh
                </button>
              </div>

              <form onSubmit={handleChangePassword} className="space-y-3 w-full">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {renderPasswordInput(
                    'Current Password',
                    passwordData.currentPassword,
                    'currentPassword',
                    showCurrentPassword,
                    () => setShowCurrentPassword(!showCurrentPassword),
                    'Current password',
                  )}

                  {renderPasswordInput(
                    'New Password',
                    passwordData.newPassword,
                    'newPassword',
                    showNewPassword,
                    () => setShowNewPassword(!showNewPassword),
                    'New password',
                  )}

                  {renderPasswordInput(
                    'Confirm New Password',
                    passwordData.confirmPassword,
                    'confirmPassword',
                    showConfirmPassword,
                    () => setShowConfirmPassword(!showConfirmPassword),
                    'Confirm password',
                  )}
                </div>

                <p className="text-[10px] text-[#758195]">
                  Exactly 8 characters with uppercase, lowercase, number and special character. No spaces allowed. Choose a password different from your current one.
                </p>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 pt-1">
                  {passwordMessage && (
                    <p
                      role="status"
                      className="flex items-center gap-1.5 text-xs font-medium text-green-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {passwordMessage}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={changingPassword}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold disabled:opacity-50"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {changingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
