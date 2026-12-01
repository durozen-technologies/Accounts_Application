
'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import api from '../../lib/api';
import { useAuthStore } from '../../store/auth.store';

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
}

type PasswordField =
  | 'currentPassword'
  | 'newPassword'
  | 'confirmPassword';

type ResetPasswordField =
  | 'newPassword'
  | 'confirmPassword';

export default function SettingsPage() {
  const router = useRouter();
  const { user, setUser } = useAuthStore();

  const [resolvedUser, setResolvedUser] = useState<any>(null);
  const currentUser = user?.role ? user : resolvedUser;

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
  });

  // Financial year state
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [saving, setSaving] = useState(false);

  const [financialYearForm, setFinancialYearForm] = useState({
    name: '',
    start_date: '',
    end_date: '',
  });

  const [editingFinancialYearId, setEditingFinancialYearId] = useState('');
  const [savingFinancialYear, setSavingFinancialYear] = useState(false);
  const [loadingFinancialYears, setLoadingFinancialYears] = useState(false);
  const [financialYearFormOpen, setFinancialYearFormOpen] = useState(false);

  const [financialYearMessage, setFinancialYearMessage] = useState('');
  const [financialYearError, setFinancialYearError] = useState('');

  // Own password state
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

  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Accountant management state
  const [accountants, setAccountants] = useState<Accountant[]>([]);
  const [selectedAccountantId, setSelectedAccountantId] = useState('');

  // Accountant activation/deactivation state
  const [deactivatingAccountantId, setDeactivatingAccountantId] = useState('');
  const [reactivatingAccountantId, setReactivatingAccountantId] = useState('');
  const [deactivationMessage, setDeactivationMessage] = useState('');
  const [deactivationError, setDeactivationError] = useState('');

  // Accountant password reset state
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

  // Restore authenticated user after browser refresh
  useEffect(() => {
    if (user?.role) {
      return;
    }

    let isMounted = true;

    api.get('/auth/me')
      .then((res) => {
        const responseData = res.data?.data ?? res.data;

        const authenticatedUser =
          responseData?.user ??
          responseData?.data?.user ??
          responseData;

        if (isMounted && authenticatedUser?.role) {
          setResolvedUser(authenticatedUser);
          setUser(authenticatedUser);
        }
      })
      .catch((err) => {
        console.error('Failed to restore authenticated user:', err);
      });

    return () => {
      isMounted = false;
    };
  }, [user?.role, setUser]);

  // Load financial years
  const loadFinancialYears = async () => {
    setLoadingFinancialYears(true);
    setFinancialYearError('');

    try {
      const response = await api.get('/financial-years');

      const responseData =
        response.data?.data ?? response.data;

      setFinancialYears(
        Array.isArray(responseData) ? responseData : [],
      );
    } catch (err: any) {
      console.error('Failed to load financial years:', err);

      setFinancialYearError(
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to load financial years.',
      );
    } finally {
      setLoadingFinancialYears(false);
    }
  };

  // Load company settings and financial years
  useEffect(() => {
    api.get('/company/settings')
      .then((res) => {
        if (res.data?.data) {
          setSettings((prev) => ({
            ...prev,
            ...res.data.data,
          }));
        }
      })
      .catch((err) => {
        console.error('Failed to load company settings:', err);
      });

    loadFinancialYears();
  }, []);

  // Start creating a financial year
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

  // Start editing an existing financial year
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

  // Cancel financial year form
  const handleCancelFinancialYear = () => {
    setEditingFinancialYearId('');
    setFinancialYearFormOpen(false);

    setFinancialYearForm({
      name: '',
      start_date: '',
      end_date: '',
    });

    setFinancialYearMessage('');
    setFinancialYearError('');
  };

  // Create or update financial year
  const handleSaveFinancialYear = async (
    e: React.FormEvent,
  ) => {
    e.preventDefault();

    if (currentUser?.role !== 'CEO') {
      setFinancialYearError(
        'Only the CEO can create or edit financial years.',
      );
      return;
    }

    setSavingFinancialYear(true);
    setFinancialYearMessage('');
    setFinancialYearError('');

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

        setFinancialYearMessage(
          'Financial year updated successfully.',
        );
      } else {
        await api.post('/financial-years', payload);

        setFinancialYearMessage(
          'Financial year created successfully.',
        );
      }

      setEditingFinancialYearId('');
      setFinancialYearFormOpen(false);

      setFinancialYearForm({
        name: '',
        start_date: '',
        end_date: '',
      });

      await loadFinancialYears();

    } catch (err: any) {
      const message =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to save financial year.';

      setFinancialYearError(
        Array.isArray(message) ? message.join(', ') : message,
      );
    } finally {
      setSavingFinancialYear(false);
    }
  };

  // Load accountant accounts for CEO
  useEffect(() => {
    if (currentUser?.role !== 'CEO') {
      setAccountants([]);
      return;
    }

    api.get('/users')
      .then((res) => {
        const responseData = res.data?.data ?? res.data;
        const userList = Array.isArray(responseData) ? responseData : [];

        setAccountants(
          userList.filter(
            (item: Accountant) => item.role === 'ACCOUNTANT',
          ),
        );
      })
      .catch((err) => {
        console.error('Failed to load accountant accounts:', err);
      });
  }, [currentUser?.role]);

  // Save company settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();

    if (currentUser?.role !== 'CEO') {
      alert('Only CEO is authorized to modify company settings.');
      return;
    }

    setSaving(true);

    try {
      await api.put('/company/settings', settings);
      alert('Company settings updated successfully!');
    } catch (err: any) {
      alert(
        err.response?.data?.error?.message ||
        'Failed to update settings',
      );
    } finally {
      setSaving(false);
    }
  };

  // Change own password
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();

    setPasswordMessage('');

    const {
      currentPassword,
      newPassword,
      confirmPassword,
    } = passwordData;

    const errors = {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    };

    if (!currentPassword) {
      errors.currentPassword = 'Current password is required.';
    }

    if (!newPassword) {
      errors.newPassword = 'New password is required.';
    } else if (newPassword.length < 8) {
      errors.newPassword = 'Minimum 8 characters required.';
    } else if (newPassword.length > 72) {
      errors.newPassword = 'Maximum 72 characters allowed.';
    } else if (newPassword === currentPassword) {
      errors.newPassword = 'Must be different from current password.';
    }

    if (!confirmPassword) {
      errors.confirmPassword = 'Please confirm your new password.';
    } else if (newPassword !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setPasswordErrors(errors);

    if (Object.values(errors).some(Boolean)) {
      return;
    }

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

      setPasswordMessage('Password changed successfully!');

      setUser(null);

      window.setTimeout(() => {
        router.replace('/login');
      }, 3000);

    } catch (err: any) {
      const message =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to change password.';

      const lowerMessage = message.toLowerCase();

      if (
        lowerMessage.includes('current password') ||
        lowerMessage.includes('incorrect password') ||
        lowerMessage.includes('invalid password') ||
        lowerMessage.includes('wrong password')
      ) {
        setPasswordErrors((prev) => ({
          ...prev,
          currentPassword: message,
        }));
      } else {
        setPasswordErrors((prev) => ({
          ...prev,
          newPassword: message,
        }));
      }
    } finally {
      setChangingPassword(false);
    }
  };

  // CEO resets an accountant password
  const handleResetAccountantPassword = async (
    e: React.FormEvent,
  ) => {
    e.preventDefault();

    setResetPasswordMessage('');
    setResetPasswordError('');

    const {
      newPassword,
      confirmPassword,
    } = resetPasswordData;

    const errors = {
      newPassword: '',
      confirmPassword: '',
    };

    if (!selectedAccountantId) {
      setResetPasswordError('Please select an accountant.');
      return;
    }

    if (!newPassword) {
      errors.newPassword = 'New password is required.';
    } else if (newPassword.length < 8) {
      errors.newPassword = 'Minimum 8 characters required.';
    } else if (newPassword.length > 72) {
      errors.newPassword = 'Maximum 72 characters allowed.';
    }

    if (!confirmPassword) {
      errors.confirmPassword = 'Please confirm the new password.';
    } else if (newPassword !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setResetPasswordErrors(errors);

    if (Object.values(errors).some(Boolean)) {
      return;
    }

    setResettingPassword(true);

    try {
      const response = await api.post(
        `/users/${selectedAccountantId}/reset-password`,
        {
          newPassword,
        },
      );

      setResetPasswordData({
        newPassword: '',
        confirmPassword: '',
      });

      setResetPasswordErrors({
        newPassword: '',
        confirmPassword: '',
      });

      setResetPasswordMessage(
        response.data?.message ||
        response.data?.data?.message ||
        'Accountant password reset successfully!',
      );

    } catch (err: any) {
      const message =
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to reset accountant password.';

      setResetPasswordError(
        Array.isArray(message) ? message.join(', ') : message,
      );
    } finally {
      setResettingPassword(false);
    }
  };

  // CEO deactivates an accountant account
  const handleDeactivateAccountant = async (
    accountant: Accountant,
  ) => {
    if (currentUser?.role !== 'CEO') {
      setDeactivationError(
        'Only the CEO can deactivate accountant accounts.',
      );
      return;
    }

    if (accountant.status === 'INACTIVE') {
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to deactivate ${accountant.name}? They will no longer be able to access the system.`,
    );

    if (!confirmed) {
      return;
    }

    setDeactivatingAccountantId(accountant.id);
    setDeactivationMessage('');
    setDeactivationError('');

    try {
      await api.put(`/users/${accountant.id}/deactivate`);

      setAccountants((prev) =>
        prev.map((item) =>
          item.id === accountant.id
            ? { ...item, status: 'INACTIVE' }
            : item,
        ),
      );

      setDeactivationMessage(
        `${accountant.name}'s account has been deactivated successfully.`,
      );
    } catch (err: any) {
      setDeactivationError(
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to deactivate accountant account.',
      );
    } finally {
      setDeactivatingAccountantId('');
    }
  };

  // CEO reactivates an inactive accountant account
  const handleReactivateAccountant = async (
    accountant: Accountant,
  ) => {
    if (currentUser?.role !== 'CEO') {
      setDeactivationError(
        'Only the CEO can reactivate accountant accounts.',
      );
      return;
    }

    if (accountant.status !== 'INACTIVE') {
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to reactivate ${accountant.name}? They will be able to access the system again.`,
    );

    if (!confirmed) {
      return;
    }

    setReactivatingAccountantId(accountant.id);
    setDeactivationMessage('');
    setDeactivationError('');

    try {
      await api.put(`/users/${accountant.id}/reactivate`);

      setAccountants((prev) =>
        prev.map((item) =>
          item.id === accountant.id
            ? { ...item, status: 'ACTIVE' }
            : item,
        ),
      );

      setDeactivationMessage(
        `${accountant.name}'s account has been reactivated successfully.`,
      );
    } catch (err: any) {
      setDeactivationError(
        err.response?.data?.error?.message ||
        err.response?.data?.message ||
        'Unable to reactivate accountant account.',
      );
    } finally {
      setReactivatingAccountantId('');
    }
  };

  // Reusable own-password input
  const renderPasswordInput = (
    label: string,
    value: string,
    field: PasswordField,
    visible: boolean,
    toggleVisibility: () => void,
    placeholder: string,
  ) => {
    const error = passwordErrors[field];

    return (
      <div className="min-w-0">
        <label className="block text-xs font-semibold text-[#17223a] mb-1">
          {label}
        </label>

        <div className="relative">
          <input
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => {
              setPasswordData((prev) => ({
                ...prev,
                [field]: e.target.value,
              }));

              setPasswordErrors((prev) => ({
                ...prev,
                [field]: '',
              }));

              setPasswordMessage('');
            }}
            placeholder={placeholder}
            autoComplete={
              field === 'currentPassword'
                ? 'current-password'
                : 'new-password'
            }
            disabled={changingPassword}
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
            disabled={changingPassword}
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

  // Reusable accountant-password input
  const renderResetPasswordInput = (
    label: string,
    field: ResetPasswordField,
    visible: boolean,
    toggleVisibility: () => void,
    placeholder: string,
  ) => {
    const value = resetPasswordData[field];
    const error = resetPasswordErrors[field];

    return (
      <div className="min-w-0">
        <label className="block text-xs font-semibold text-[#17223a] mb-1">
          {label}
        </label>

        <div className="relative">
          <input
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => {
              setResetPasswordData((prev) => ({
                ...prev,
                [field]: e.target.value,
              }));

              setResetPasswordErrors((prev) => ({
                ...prev,
                [field]: '',
              }));

              setResetPasswordMessage('');
              setResetPasswordError('');
            }}
            placeholder={placeholder}
            autoComplete="off"
            disabled={resettingPassword || !selectedAccountantId}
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
            disabled={resettingPassword || !selectedAccountantId}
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

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          title="Company & System Settings"
          subtitle="Configure company information, financial years and account security"
        />

        <div className="p-3 sm:p-4 md:p-5 lg:p-6 space-y-4 sm:space-y-5 max-w-4xl mx-auto w-full">

          {/* Company Settings */}
          <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

            <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
              <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48] shrink-0">
                <Building2 className="h-4 w-4" />
              </div>

              <div className="min-w-0">
                <h3 className="font-bold text-xs text-[#17223a]">
                  Company GST & Legal Profile
                </h3>
                <p className="text-[10px] text-[#758195] mt-0.5">
                  Used for invoicing, statutory reporting and tax identification
                </p>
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
                    disabled={currentUser?.role !== 'CEO'}
                    value={settings.legal_name || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        legal_name: e.target.value,
                      })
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
                    disabled={currentUser?.role !== 'CEO'}
                    value={settings.gstin || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gstin: e.target.value,
                      })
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
                    disabled={currentUser?.role !== 'CEO'}
                    value={settings.address || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        address: e.target.value,
                      })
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
                    disabled={currentUser?.role !== 'CEO'}
                    value={settings.city || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        city: e.target.value,
                      })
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

              {currentUser?.role === 'CEO' && (
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold disabled:opacity-50 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              )}
            </form>
          </section>

          {/* Financial Years */}
          <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[#e8edf3]">

              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-[#edf6f4] text-[#1b9e76] shrink-0">
                  <Calendar className="h-4 w-4" />
                </div>

                <div className="min-w-0">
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

                {currentUser?.role === 'CEO' && (
                  <button
                    type="button"
                    onClick={handleAddFinancialYear}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Financial Year
                  </button>
                )}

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

            {/* Create / Edit Form */}
            {currentUser?.role === 'CEO' && financialYearFormOpen && (
              <form
                onSubmit={handleSaveFinancialYear}
                className="p-3 rounded-lg border border-[#e8edf3] bg-[#fafcfd] space-y-3"
              >

                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[#17223a]">
                    {editingFinancialYearId
                      ? 'Edit Financial Year'
                      : 'Create Financial Year'}
                  </h4>

                  <button
                    type="button"
                    onClick={handleCancelFinancialYear}
                    disabled={savingFinancialYear}
                    className="p-1 rounded-md text-[#758195] hover:bg-[#edf1f5]"
                    aria-label="Close financial year form"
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
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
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
                      className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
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
                      className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                    />
                  </div>

                </div>

                <p className="text-[10px] text-[#758195]">
                  Indian financial years normally run from 1 April to 31 March of the following year.
                </p>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">

                  <button
                    type="button"
                    onClick={handleCancelFinancialYear}
                    disabled={savingFinancialYear}
                    className="px-4 py-2 rounded-md border border-[#e8edf3] text-[#526174] text-xs font-semibold hover:bg-[#f6f8fb] disabled:opacity-50"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={savingFinancialYear}
                    className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingFinancialYear
                      ? 'Saving...'
                      : editingFinancialYearId
                        ? 'Update Financial Year'
                        : 'Create Financial Year'}
                  </button>

                </div>
              </form>
            )}

            {/* Financial Year List */}
            <div className="divide-y divide-[#e8edf3] text-xs">

              {financialYears.map((fy) => (
                <div
                  key={fy.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >

                  <div className="min-w-0">

                    <p className="font-semibold text-[#17223a]">
                      FY {fy.name}
                    </p>

                    <p className="text-[10px] text-[#758195] mt-1">
                      {String(fy.start_date).slice(0, 10)}
                      {' to '}
                      {String(fy.end_date).slice(0, 10)}
                    </p>

                    <span
                      className={`inline-block mt-1 px-2 py-1 rounded-full text-[10px] font-semibold border ${
                        fy.status === 'ACTIVE'
                          ? 'bg-[#edf6f4] text-[#1b9e76] border-[#1b9e76]/20'
                          : 'bg-[#f6f8fb] text-[#758195] border-[#e8edf3]'
                      }`}
                    >
                      {fy.status}
                    </span>

                  </div>

                  {currentUser?.role === 'CEO' && (
                    <button
                      type="button"
                      onClick={() => handleEditFinancialYear(fy)}
                      disabled={savingFinancialYear || loadingFinancialYears}
                      className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4] text-xs font-semibold disabled:opacity-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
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

          {/* User Roles & Access Permissions Matrix */}
          <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-3">

            <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
              <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48] shrink-0">
                <Shield className="h-4 w-4" />
              </div>

              <div className="min-w-0">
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
                    ['Permanently delete posted transactions', 'No', 'No'],
                  ].map(([fn, ceo, acc], idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-[#edf6f4]/40 transition-colors"
                    >
                      <td className="p-2.5 sm:p-3 font-medium text-[#17223a]">
                        {fn}
                      </td>

                      <td className="p-2.5 sm:p-3 text-center font-semibold text-[#173e48]">
                        {ceo}
                      </td>

                      <td className="p-2.5 sm:p-3 text-center font-semibold text-[#758195]">
                        {acc}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* CEO-only Accountant Password Management */}
          {currentUser?.role === 'CEO' && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

              <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
                <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48] shrink-0">
                  <Users className="h-4 w-4" />
                </div>

                <div className="min-w-0">
                  <h3 className="font-bold text-xs text-[#17223a]">
                    Manage Accountant Passwords
                  </h3>
                  <p className="text-[10px] text-[#758195] mt-0.5">
                    CEO access only · Reset permanent passwords for accountant accounts
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleResetAccountantPassword}
                className="space-y-3"
              >
                <div>
                  <label className="block text-xs font-semibold text-[#17223a] mb-1">
                    Select Accountant
                  </label>

                  <select
                    value={selectedAccountantId}
                    disabled={resettingPassword}
                    onChange={(e) => {
                      setSelectedAccountantId(e.target.value);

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
                    }}
                    className="w-full h-9 px-2.5 rounded-md border border-[#e8edf3] outline-none text-xs text-[#17223a] bg-white focus:border-[#173e48] disabled:bg-[#f6f8fb]"
                  >
                    <option value="">Choose an accountant</option>

                    {accountants.map((accountant) => (
                      <option
                        key={accountant.id}
                        value={accountant.id}
                      >
                        {accountant.name} ({accountant.email})
                      </option>
                    ))}
                  </select>

                  {accountants.length === 0 && (
                    <p className="mt-1 text-[10px] text-[#758195]">
                      No accountant accounts found.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

                  {renderResetPasswordInput(
                    'New Permanent Password',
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
                  Use at least 8 characters. Choose a new password that is different from the existing password.
                </p>

                {resetPasswordError && (
                  <p
                    role="alert"
                    className="text-[10px] text-red-600"
                  >
                    {resetPasswordError}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">

                  <div className="min-h-[18px]">
                    {resetPasswordMessage && (
                      <p
                        role="status"
                        className="flex items-center gap-1.5 text-xs font-medium text-green-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        {resetPasswordMessage}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={resettingPassword || accountants.length === 0}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {resettingPassword ? 'Resetting...' : 'Reset Accountant Password'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* CEO-only Accountant Account Management */}
          {currentUser?.role === 'CEO' && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

              <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
                <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48] shrink-0">
                  <Users className="h-4 w-4" />
                </div>

                <div className="min-w-0">
                  <h3 className="font-bold text-xs text-[#17223a]">
                    Manage Accountant Accounts
                  </h3>
                  <p className="text-[10px] text-[#758195] mt-0.5">
                    CEO access only · Deactivate or reactivate accountant accounts
                  </p>
                </div>
              </div>

              {deactivationMessage && (
                <p role="status" className="text-xs text-green-700">
                  {deactivationMessage}
                </p>
              )}

              {deactivationError && (
                <p role="alert" className="text-xs text-red-600">
                  {deactivationError}
                </p>
              )}

              <div className="divide-y divide-[#e8edf3]">
                {accountants.map((accountant) => {
                  const isInactive = accountant.status === 'INACTIVE';
                  const isDeactivating =
                    deactivatingAccountantId === accountant.id;
                  const isReactivating =
                    reactivatingAccountantId === accountant.id;
                  const isProcessing =
                    Boolean(deactivatingAccountantId) ||
                    Boolean(reactivatingAccountantId);

                  return (
                    <div
                      key={accountant.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#17223a]">
                          {accountant.name}
                        </p>

                        <p className="text-[10px] text-[#758195] mt-0.5">
                          {accountant.email}
                        </p>

                        <span
                          className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            isInactive
                              ? 'bg-red-50 text-red-600'
                              : 'bg-green-50 text-green-700'
                          }`}
                        >
                          {accountant.status}
                        </span>
                      </div>

                      {isInactive ? (
                        <button
                          type="button"
                          onClick={() => handleReactivateAccountant(accountant)}
                          disabled={isProcessing}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-green-50 text-green-700 hover:bg-green-100 transition-colors disabled:opacity-50"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          {isReactivating ? 'Reactivating...' : 'Reactivate'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDeactivateAccountant(accountant)}
                          disabled={isProcessing}
                          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-red-50 text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          {isDeactivating ? 'Deactivating...' : 'Deactivate'}
                        </button>
                      )}
                    </div>
                  );
                })}

                {accountants.length === 0 && (
                  <p className="py-4 text-xs text-[#758195]">
                    No accountant accounts found.
                  </p>
                )}
              </div>
            </section>
          )}

          {/* CEO-only Security & Change Own Password */}
          {currentUser?.role === 'CEO' && (
            <section className="bg-white rounded-xl border border-[#e8edf3] p-3 sm:p-4 md:p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">

              <div className="flex items-center gap-2.5 pb-3 border-b border-[#e8edf3]">
                <div className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48] shrink-0">
                  <Lock className="h-4 w-4" />
                </div>

                <div className="min-w-0">
                  <h3 className="font-bold text-xs text-[#17223a]">
                    Security & Password
                  </h3>
                  <p className="text-[10px] text-[#758195] mt-0.5">
                    Update your account password
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleChangePassword}
                className="space-y-3 w-full"
              >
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
                  Use at least 8 characters. Choose a password different from your current one.
                </p>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">

                  <div className="min-h-[18px]">
                    {passwordMessage && (
                      <p
                        role="status"
                        className="flex items-center gap-1.5 text-xs font-medium text-green-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        {passwordMessage}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={changingPassword}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-[#173e48] hover:bg-[#214e58] text-white rounded-md text-xs font-semibold transition-colors disabled:opacity-50"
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
