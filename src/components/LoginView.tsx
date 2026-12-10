import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  KeyRound,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { TRANSLATIONS } from '../i18n.ts';
import { apiFetch, getDeviceMetadata, setMemorySessionToken } from '../lib/api.ts';
import { signInWithGoogle } from '../lib/firebase.ts';
import type { AppLanguage, AppTheme, AuthUser } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface LoginViewProps {
  lang: AppLanguage;
  setLang: (l: AppLanguage) => void;
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  lang,
  setLang,
  theme,
  setTheme,
  onAuthenticated,
}) => {
  const t = TRANSLATIONS[lang];
  const [mode, setMode] = useState<'login' | 'claim' | 'reset'>('login');
  const [needsClaim, setNeedsClaim] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('System Administrator');
  const [password, setPassword] = useState('');
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    apiFetch<{ needsInitialAdminClaim: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        if (res.needsInitialAdminClaim) {
          setNeedsClaim(true);
          setMode('claim');
        }
      })
      .catch(() => {
        // Ignore if offline
      });
  }, []);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { deviceLabel, platform } = getDeviceMetadata();
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/claim-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            username,
            email,
            displayName,
            password,
            deviceLabel,
            platform,
          }),
        }
      );
      setMemorySessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { deviceLabel, platform } = getDeviceMetadata();
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          deviceLabel,
          platform,
        }),
      });
      setMemorySessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      setMemorySessionToken(null);
      await signInWithGoogle();
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/request-reset', {
        method: 'POST',
        body: JSON.stringify({ identifier: resetIdentifier }),
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
      setNotice(
        lang === 'bn'
          ? 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে। এখন সাইন ইন করুন।'
          : 'Password updated. You can now sign in.'
      );
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-base font-bold tracking-tight whitespace-nowrap">
            {t.appName}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton lang={lang} compact />
          <button
            type="button"
            onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            {lang === 'bn' ? 'English' : 'বাংলা'}
          </button>
          <button
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label="Toggle theme"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          {/* Left Blue Context Column */}
          <div className="lg:col-span-5 bg-blue-700 text-white p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-blue-100">
                {t.authorizedRoll}
              </p>
              <h1 className="mt-3 text-2xl font-bold leading-snug text-balance">
                {t.appName}
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-blue-100">
                {lang === 'bn'
                  ? 'আইনানুগভাবে অনুমোদিত ভোটার তালিকা দ্রুত অনুসন্ধান, স্ক্যান করা বাংলা পিডিএফ থেকে স্বয়ংক্রিয় ওসিআর এক্সট্রাকশন, যাচাই ও সংশোধন এবং নিরাপদ অফলাইন ব্যবহারের জন্য সমন্বিত প্ল্যাটফর্ম।'
                  : 'Fast bilingual search across lawfully authorized voter rolls, high-accuracy Bengali PDF OCR extraction & verification, Excel export, and encrypted offline PWA access.'}
              </p>
            </div>

            <div className="mt-8 space-y-3 border-t border-blue-600/60 pt-6 text-xs text-blue-100">
              <div className="flex items-center justify-between">
                <span>{lang === 'bn' ? 'সার্চ ইঞ্জিন' : 'Search Index'}</span>
                <span className="font-semibold text-white">PostgreSQL + Bangla/EN</span>
              </div>
              <div className="flex items-center justify-between">
                <span>{lang === 'bn' ? 'পিডিএফ ওসিআর' : 'PDF Bengali OCR'}</span>
                <span className="font-semibold text-white">Multimodal + Verification</span>
              </div>
              <div className="flex items-center justify-between">
                <span>{lang === 'bn' ? 'অফলাইন ভল্ট' : 'Offline Vault'}</span>
                <span className="font-semibold text-white">AES-GCM IndexedDB</span>
              </div>
            </div>
          </div>

          {/* Right Form Column */}
          <div className="lg:col-span-7 p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2 mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {mode === 'claim'
                    ? t.auth.claimAdminTitle
                    : mode === 'reset'
                      ? t.auth.resetTitle
                      : t.auth.signInTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {mode === 'claim'
                    ? t.auth.claimAdminSubtitle
                    : t.auth.signInSubtitle}
                </p>
              </div>
            </div>

            {error && (
              <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
                {notice}
              </div>
            )}

            {mode === 'claim' && (
              <form onSubmit={handleClaimAdmin} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      {t.auth.username}
                    </label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      {t.auth.displayName}
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.auth.email}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@organization.gov.bd"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.auth.password}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                >
                  <span>{t.auth.claimBtn}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
                  >
                    {t.auth.backToLogin}
                  </button>
                </div>
              </form>
            )}

            {mode === 'login' && (
              <div className="space-y-4">
                <form onSubmit={handlePasswordLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      {t.auth.usernameOrEmail}
                    </label>
                    <div className="relative">
                      <User className="h-4 w-4 text-slate-400 absolute left-3.5 top-3" />
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="admin"
                        className="w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      {t.auth.password}
                    </label>
                    <div className="relative">
                      <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-3" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    {needsClaim ? (
                      <button
                        type="button"
                        onClick={() => setMode('claim')}
                        className="font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
                      >
                        {t.auth.claimAdminTitle}
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="font-medium text-slate-600 hover:text-blue-700 dark:text-slate-400 cursor-pointer"
                    >
                      {t.auth.forgotBtn}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                  >
                    <span>{loading ? t.common.loading : t.auth.loginBtn}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  <span className="mx-3 shrink text-xs text-slate-400">
                    {lang === 'bn' ? 'অথবা' : 'OR'}
                  </span>
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                  <span>{t.auth.googleBtn}</span>
                </button>
              </div>
            )}

            {mode === 'reset' && (
              <div className="space-y-5">
                <form onSubmit={handleRequestReset} className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.auth.usernameOrEmail}
                  </label>
                  <input
                    type="text"
                    required
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
                  >
                    {t.auth.resetSubmit}
                  </button>
                </form>

                <form
                  onSubmit={handleCompleteReset}
                  className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800"
                >
                  <p className="text-xs font-semibold text-slate-500">
                    {lang === 'bn'
                      ? 'অ্যাডমিনের দেওয়া রিসেট টোকেন থাকলে নিচে দিন:'
                      : 'Already have a reset token?'}
                  </p>
                  <input
                    type="text"
                    required
                    placeholder="Reset token"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    placeholder={t.auth.password}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl border border-blue-700 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-400 cursor-pointer"
                  >
                    {lang === 'bn' ? 'পাসওয়ার্ড আপডেট করুন' : 'Update Password'}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
                >
                  {t.auth.backToLogin}
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
