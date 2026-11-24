
'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';

import api from '../../lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showRecoveryCode, setShowRecoveryCode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const handleSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();

    setErrorMessage('');
    setSuccessMessage('');

    if (!email.trim() || !recoveryCode.trim() || !newPassword || !confirmPassword) {
      setErrorMessage('Please fill in all fields.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirm password do not match.');
      return;
    }

    if (newPassword.length > 128) {
      setErrorMessage('Password cannot exceed 128 characters.');
      return;
    }

    if (recoveryCode.trim().length > 128) {
      setErrorMessage('Invalid recovery code.');
      return;
    }

    try {
      setLoading(true);

      const response = await api.post('/auth/forgot-password', {
        email: email.trim(),
        recoveryCode: recoveryCode.trim(),
        newPassword,
      });

      const message =
        response.data?.data?.message ||
        'Password recovered successfully. Please log in again.';

      setSuccessMessage(message);

      setEmail('');
      setRecoveryCode('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error: unknown) {
      if (axios.isAxiosError(error)) {
        const message =
          error.response?.data?.message ||
          error.response?.data?.data?.message;

        setErrorMessage(
          typeof message === 'string'
            ? message
            : Array.isArray(message)
              ? message.join(', ')
              : 'Password recovery failed. Please check your details and try again.',
        );
      } else {
        setErrorMessage(
          'Something went wrong. Please try again.',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#174955] px-4 py-8">
      <div className="w-full max-w-md">
        {/* Brand */}
        <div className="mb-6 text-center">
          <h1 className="text-3xl font-bold tracking-[0.18em] text-white">
            DUROZEN
          </h1>
          <p className="mt-2 text-xs tracking-wide text-white/70">
            ACCOUNTS MANAGEMENT SYSTEM
          </p>
        </div>

        {/* Recovery Card */}
        <div className="rounded-2xl bg-white p-6 shadow-2xl sm:p-8">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#e8f2f1]">
              <ShieldCheck className="h-7 w-7 text-[#287c78]" />
            </div>

            <h2 className="text-xl font-semibold text-gray-800">
              Forgot Password?
            </h2>

            <p className="mt-2 text-xs leading-5 text-gray-500">
              Enter your registered email, saved recovery code,
              and a new password to recover your CEO account.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label
                htmlFor="email"
                className="mb-1.5 block text-xs font-medium text-gray-700"
              >
                Registered Email
              </label>

              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />

                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your registered email"
                  maxLength={254}
                  required
                  disabled={loading}
                  className="w-full rounded-lg border border-gray-200 py-2.5 pl-10 pr-3 text-sm text-gray-800 outline-none transition focus:border-[#287c78] focus:ring-2 focus:ring-[#287c78]/10 disabled:bg-gray-50"
                />
              </div>
            </div>

            {/* Recovery Code */}
            <div>
              <label
                htmlFor="recoveryCode"
                className="mb-1.5 block text-xs font-medium text-gray-700"
              >
                Recovery Code
              </label>

              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />

                <input
                  id="recoveryCode"
                  type={showRecoveryCode ? 'text' : 'password'}
                  autoComplete="off"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  placeholder="Enter your saved recovery code"
                  maxLength={128}
                  required
                  disabled={loading}
                  className="w-full rounded-lg border border-gray-200 py-2.5 pl-10 pr-11 text-sm text-gray-800 outline-none transition focus:border-[#287c78] focus:ring-2 focus:ring-[#287c78]/10 disabled:bg-gray-50"
                />

                <button
                  type="button"
                  onClick={() => setShowRecoveryCode(!showRecoveryCode)}
                  aria-label={showRecoveryCode ? 'Hide recovery code' : 'Show recovery code'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showRecoveryCode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* New Password */}
            <div>
              <label
                htmlFor="newPassword"
                className="mb-1.5 block text-xs font-medium text-gray-700"
              >
                New Password
              </label>

              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />

                <input
                  id="newPassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter your new password"
                  maxLength={128}
                  required
                  disabled={loading}
                  className="w-full rounded-lg border border-gray-200 py-2.5 pl-10 pr-11 text-sm text-gray-800 outline-none transition focus:border-[#287c78] focus:ring-2 focus:ring-[#287c78]/10 disabled:bg-gray-50"
                />

                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Confirm Password */}
            <div>
              <label
                htmlFor="confirmPassword"
                className="mb-1.5 block text-xs font-medium text-gray-700"
              >
                Confirm New Password
              </label>

              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />

                <input
                  id="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm your new password"
                  maxLength={128}
                  required
                  disabled={loading}
                  className="w-full rounded-lg border border-gray-200 py-2.5 pl-10 pr-11 text-sm text-gray-800 outline-none transition focus:border-[#287c78] focus:ring-2 focus:ring-[#287c78]/10 disabled:bg-gray-50"
                />

                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Error Message */}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"
              >
                {errorMessage}
              </div>
            )}

            {/* Success Message */}
            {successMessage && (
              <div
                role="status"
                className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-xs text-green-700"
              >
                {successMessage}
              </div>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={loading || !!successMessage}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#287c78] py-3 text-sm font-semibold text-white transition hover:bg-[#206965] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Recovering Password...' : 'Reset Password'}
            </button>
          </form>

          {/* Back to Login */}
          <div className="mt-6 border-t border-gray-100 pt-4 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 text-xs font-medium text-[#287c78] transition hover:text-[#174955]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Login
            </Link>
          </div>
        </div>

        <p className="mt-5 text-center text-[10px] text-white/60">
          Secure Account Recovery · DUROZEN
        </p>
      </div>
    </main>
  );
}
