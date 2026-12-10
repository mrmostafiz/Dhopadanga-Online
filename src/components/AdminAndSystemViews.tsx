import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  HardDrive,
  Key,
  MonitorSmartphone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { toDisplayDigits, TRANSLATIONS } from '../i18n.ts';
import { apiFetch, getOrCreateDeviceId } from '../lib/api.ts';
import {
  clearOfflineVault,
  clearPendingOfflineChanges,
  getPendingOfflineChanges,
  getValidOfflineVaultMeta,
  saveApprovedOfflineRecords,
  type OfflineVaultMeta,
} from '../lib/offline-db.ts';
import type {
  AppLanguage,
  AppTheme,
  AuditLogItem,
  AuthUser,
  DatasetInfo,
  DeviceSessionItem,
  VoterRecord,
} from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

// ==================== 9. USER MANAGEMENT & DEVICES ====================
export const UserManagementView: React.FC<{
  lang: AppLanguage;
  currentUser: AuthUser;
}> = ({ lang, currentUser }) => {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    password: '',
    role: 'viewer',
    canViewSensitive: false,
    canExportExcel: false,
    canImportOcr: false,
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = async () => {
    try {
      const [uRes, dRes] = await Promise.all([
        apiFetch<{ users: AuthUser[] }>('/api/admin/users'),
        apiFetch<{ devices: DeviceSessionItem[] }>('/api/admin/devices'),
      ]);
      setUsers(uRes.users);
      setDevices(dRes.devices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: form.username,
          email: form.email,
          displayName: form.displayName,
          password: form.password,
          role: form.role,
          permissions: {
            canViewSensitive: form.canViewSensitive || form.role === 'admin',
            canExportExcel: form.canExportExcel || form.role === 'admin',
            canPrint: true,
            canImportOcr:
              form.canImportOcr || form.role === 'admin' || form.role === 'operator',
            canApproveOffline: form.role === 'admin',
            canManageUsers: form.role === 'admin',
            allowedDistricts: [],
          },
        }),
      });
      setForm({
        username: '',
        email: '',
        displayName: '',
        password: '',
        role: 'viewer',
        canViewSensitive: false,
        canExportExcel: false,
        canImportOcr: false,
      });
      setNotice(lang === 'bn' ? 'নতুন ব্যবহারকারী তৈরি হয়েছে।' : 'User created.');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create user failed.');
    }
  };

  const handleToggleActive = async (u: AuthUser) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleRoleChange = async (u: AuthUser, role: string) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleDeleteUser = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    }
  };

  const handleRevokeDevice = async (d: DeviceSessionItem) => {
    setError('');
    try {
      await apiFetch(`/api/admin/devices/${d.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ isRevoked: !d.isRevoked }),
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update device.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          {TRANSLATIONS[lang].nav.users}
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {lang === 'bn'
            ? 'নতুন ইউজার তৈরি, রোল ও অনুমতি নির্ধারণ, অ্যাকাউন্ট সক্রিয়/নিষ্ক্রিয় এবং ডিভাইস অ্যাক্সেস বাতিল'
            : 'Create authorized users, assign roles & permissions, toggle activation, and revoke device access'}
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          {notice}
        </div>
      )}

      {/* Create User Form */}
      <form
        onSubmit={handleCreateUser}
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold">
          <UserPlus className="h-4 w-4 text-blue-700" />
          <span>{lang === 'bn' ? 'নতুন অনুমোদিত ব্যবহারকারী তৈরি' : 'Create Authorized User'}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <input
            type="text"
            required
            placeholder="Username"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            className="rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="text"
            required
            placeholder="Display Name"
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            className="rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="email"
            placeholder="Email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder="Password (8+ chars)"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            className="rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="viewer">Viewer (Masked PII)</option>
            <option value="operator">Operator (OCR + Entry)</option>
            <option value="verifier">Verifier (Unmasked + Export)</option>
            <option value="admin">Admin (Full Control)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.canViewSensitive}
                onChange={(e) =>
                  setForm({ ...form, canViewSensitive: e.target.checked })
                }
              />
              <span>{lang === 'bn' ? 'সংবেদনশীল তথ্য দেখা' : 'View Sensitive PII'}</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.canExportExcel}
                onChange={(e) =>
                  setForm({ ...form, canExportExcel: e.target.checked })
                }
              />
              <span>{lang === 'bn' ? 'এক্সেল এক্সপোর্ট' : 'Export Excel'}</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.canImportOcr}
                onChange={(e) =>
                  setForm({ ...form, canImportOcr: e.target.checked })
                }
              />
              <span>{lang === 'bn' ? 'PDF OCR ও সংশোধন' : 'OCR & Edit'}</span>
            </label>
          </div>
          <button
            type="submit"
            className="rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 cursor-pointer"
          >
            {lang === 'bn' ? 'ইউজার যোগ করুন' : 'Create User'}
          </button>
        </div>
      </form>

      {/* Users Table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 dark:bg-slate-800/60 dark:border-slate-800">
            <tr>
              <th className="p-3.5 font-semibold">User</th>
              <th className="p-3.5 font-semibold">Role</th>
              <th className="p-3.5 font-semibold">Status</th>
              <th className="p-3.5 font-semibold">Last Login</th>
              <th className="p-3.5 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="p-3.5">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {u.displayName}
                  </p>
                  <p className="text-slate-500">
                    {u.username ? `@${u.username} · ` : ''}
                    {u.email}
                  </p>
                </td>
                <td className="p-3.5">
                  <select
                    disabled={u.id === currentUser.id}
                    value={u.role}
                    onChange={(e) => handleRoleChange(u, e.target.value)}
                    className="rounded-lg border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="viewer">viewer</option>
                    <option value="operator">operator</option>
                    <option value="verifier">verifier</option>
                    <option value="admin">admin</option>
                  </select>
                </td>
                <td className="p-3.5">
                  <button
                    type="button"
                    disabled={u.id === currentUser.id}
                    onClick={() => handleToggleActive(u)}
                    className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                      u.isActive
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                        : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'
                    }`}
                  >
                    {u.isActive ? 'Active' : 'Deactivated'}
                  </button>
                </td>
                <td className="p-3.5 font-mono-tabular text-slate-500">
                  {u.lastLoginAt
                    ? new Date(u.lastLoginAt).toLocaleString()
                    : 'Never'}
                </td>
                <td className="p-3.5 text-right">
                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={() => handleDeleteUser(u.id)}
                      className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Device Sessions & Revocation */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold">
          <MonitorSmartphone className="h-4 w-4 text-blue-700" />
          <span>
            {lang === 'bn'
              ? 'অনুমোদিত ডিভাইস ও অ্যাক্সেস নিয়ন্ত্রণ'
              : 'Registered Devices & Access Revocation'}
          </span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {devices.map((d) => (
            <div
              key={d.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">
                  {d.userName} ({d.userEmail}) — {d.deviceLabel}
                </p>
                <p className="text-slate-500 font-mono-tabular">
                  ID: {d.deviceId.slice(0, 12)}... · Active:{' '}
                  {new Date(d.lastActiveAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleRevokeDevice(d)}
                className={`rounded-xl px-3 py-1.5 font-semibold cursor-pointer ${
                  d.isRevoked
                    ? 'bg-blue-700 text-white'
                    : 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300'
                }`}
              >
                {d.isRevoked
                  ? lang === 'bn'
                    ? 'পুনরায় অনুমোদন দিন'
                    : 'Restore Access'
                  : lang === 'bn'
                    ? 'ডিভাইস বাতিল করুন'
                    : 'Revoke Device'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// ==================== 10. SECURITY & AUDIT LOGS ====================
export const AuditLogsView: React.FC<{ lang: AppLanguage }> = ({ lang }) => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [severity, setSeverity] = useState('all');

  useEffect(() => {
    apiFetch<{ logs: AuditLogItem[] }>(
      `/api/admin/audit-logs?severity=${severity}`
    )
      .then((res) => setLogs(res.logs))
      .catch(() => {});
  }, [severity]);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {TRANSLATIONS[lang].nav.audit}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'bn'
              ? 'লগইন, অনুসন্ধান, OCR যাচাই, এক্সেল এক্সপোর্ট এবং ডিভাইস অ্যাক্সেসের পূর্ণ অডিট লগ'
              : 'Immutable security & compliance log for logins, sensitive reads, OCR, exports, and revocations'}
          </p>
        </div>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="all">All Severities</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800">
        {logs.map((log) => (
          <div key={log.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start gap-3">
              <ShieldAlert
                className={`h-4 w-4 mt-0.5 shrink-0 ${
                  log.severity === 'critical'
                    ? 'text-red-600'
                    : log.severity === 'warning'
                      ? 'text-amber-600'
                      : 'text-blue-700'
                }`}
              />
              <div>
                <p className="font-bold text-slate-900 dark:text-white">
                  {log.action} · {log.actorEmail || 'System'}
                </p>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                  {log.details}
                </p>
              </div>
            </div>
            <div className="font-mono-tabular text-slate-500 shrink-0">
              {new Date(log.createdAt).toLocaleString()} · {log.ipAddress || '—'}
            </div>
          </div>
        ))}
        {logs.length === 0 && (
          <div className="p-8 text-center text-sm text-slate-500">
            {TRANSLATIONS[lang].common.noData}
          </div>
        )}
      </div>
    </div>
  );
};

// ==================== 11. PROFILE ====================
export const ProfileView: React.FC<{
  lang: AppLanguage;
  user: AuthUser;
}> = ({ lang, user }) => {
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setNewPassword('');
      setMsg(
        lang === 'bn'
          ? 'পাসওয়ার্ড সফলভাবে আপডেট হয়েছে।'
          : 'Password updated successfully.'
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to update password.');
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-700 text-white font-bold text-lg">
            {user.displayName.charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">
              {user.displayName}
            </h1>
            <p className="text-xs text-slate-500">
              {user.email} · Role: <span className="font-semibold">{user.role}</span>
            </p>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
          <h2 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
            {lang === 'bn' ? 'অ্যাকাউন্ট অনুমতিসমূহ' : 'Role Permissions'}
          </h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>Sensitive PII: {user.permissions.canViewSensitive ? 'Allowed' : 'Masked'}</div>
            <div>Excel Export: {user.permissions.canExportExcel ? 'Allowed' : 'Restricted'}</div>
            <div>PDF OCR & Edit: {user.permissions.canImportOcr ? 'Allowed' : 'Restricted'}</div>
            <div>User Admin: {user.permissions.canManageUsers ? 'Allowed' : 'Restricted'}</div>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleChangePassword}
        className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-bold">
          <Key className="h-4 w-4 text-blue-700" />
          <span>{lang === 'bn' ? 'পাসওয়ার্ড পরিবর্তন' : 'Change Password'}</span>
        </div>
        <input
          type="password"
          required
          minLength={8}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="New password (min 8 chars)"
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
        />
        {errMsg && <p className="text-xs text-red-600 font-semibold">{errMsg}</p>}
        {msg && <p className="text-xs text-blue-700 font-semibold">{msg}</p>}
        <button
          type="submit"
          className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
        >
          {lang === 'bn' ? 'পাসওয়ার্ড আপডেট করুন' : 'Update Password'}
        </button>
      </form>
    </div>
  );
};

// ==================== 12. SETTINGS ====================
export const SettingsView: React.FC<{
  lang: AppLanguage;
  setLang: (l: AppLanguage) => void;
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
  maskOnScreen: boolean;
  setMaskOnScreen: (m: boolean) => void;
}> = ({ lang, setLang, theme, setTheme, maskOnScreen, setMaskOnScreen }) => {
  return (
    <div className="max-w-2xl space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-5">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          {TRANSLATIONS[lang].nav.settings}
        </h1>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold">
              {lang === 'bn' ? 'ভাষা নির্বাচন' : 'Application Language'}
            </p>
            <p className="text-xs text-slate-500">Bangla / English</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setLang('bn')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                lang === 'bn'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700'
              }`}
            >
              বাংলা
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                lang === 'en'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700'
              }`}
            >
              English
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold">
              {lang === 'bn' ? 'থিম মোড' : 'Appearance Theme'}
            </p>
            <p className="text-xs text-slate-500">Light / Dark</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                theme === 'light'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700'
              }`}
            >
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                theme === 'dark'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700'
              }`}
            >
              Dark
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold">
              {lang === 'bn' ? 'ডিফল্ট গোপনীয়তা মাস্কিং' : 'Default Screen Masking'}
            </p>
            <p className="text-xs text-slate-500">
              {lang === 'bn'
                ? 'তালিকায় ভোটার নম্বর ও ঠিকানা মাস্ক করে রাখুন'
                : 'Hide sensitive digits in search result cards'}
            </p>
          </div>
          <input
            type="checkbox"
            checked={maskOnScreen}
            onChange={(e) => setMaskOnScreen(e.target.checked)}
            className="h-4 w-4"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold">
              {lang === 'bn' ? 'অ্যাপ ইনস্টল (PWA)' : 'Install Application (PWA)'}
            </p>
            <p className="text-xs text-slate-500">Android, Windows, iOS Safari</p>
          </div>
          <PWAInstallButton lang={lang} />
        </div>
      </div>
    </div>
  );
};

// ==================== 13. OFFLINE PWA STATUS ====================
export const OfflineStatusView: React.FC<{
  lang: AppLanguage;
  user: AuthUser;
  isOnline: boolean;
}> = ({ lang, user, isOnline }) => {
  const [vaultMeta, setVaultMeta] = useState<OfflineVaultMeta | null>(null);
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<number>(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const refreshLocalState = async () => {
    const [meta, pending] = await Promise.all([
      getValidOfflineVaultMeta(user.uid, getOrCreateDeviceId()),
      getPendingOfflineChanges(),
    ]);
    setVaultMeta(meta);
    setPendingCount(pending.length);
  };

  useEffect(() => {
    refreshLocalState();
    if (isOnline) {
      apiFetch<{ datasets: DatasetInfo[] }>('/api/datasets')
        .then((res) => {
          const approved = res.datasets.filter((d) => d.isActive && d.offlineAllowed);
          setDatasets(approved);
          if (approved[0]) setSelectedDatasetId(approved[0].id);
        })
        .catch(() => {});
    }
  }, [isOnline]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setError('');
    setMsg('');
    try {
      const pending = await getPendingOfflineChanges();
      const res = await apiFetch<{
        dataset: DatasetInfo;
        syncedAt: string;
        records: VoterRecord[];
      }>('/api/offline/sync', {
        method: 'POST',
        body: JSON.stringify({
          datasetId: selectedDatasetId,
          pendingBookmarkNotes: pending,
        }),
      });

      await saveApprovedOfflineRecords({
        ownerUid: user.uid,
        deviceId: getOrCreateDeviceId(),
        datasetId: res.dataset.id,
        datasetName: res.dataset.name,
        syncedAt: res.syncedAt,
        records: res.records,
      });
      await clearPendingOfflineChanges();
      await refreshLocalState();
      setMsg(
        lang === 'bn'
          ? `${toDisplayDigits(res.records.length, lang)} টি অনুমোদিত রেকর্ড এনক্রিপ্টেড IndexedDB-তে সিঙ্ক হয়েছে।`
          : `Synchronized ${res.records.length} approved records into AES-GCM encrypted IndexedDB.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleWipeVault = async () => {
    setError('');
    try {
      await clearOfflineVault();
      await refreshLocalState();
      setMsg(lang === 'bn' ? 'লোকাল ভল্ট মুছে ফেলা হয়েছে।' : 'Local offline vault wiped.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear offline vault.');
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                isOnline
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
              }`}
            >
              {isOnline ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                {TRANSLATIONS[lang].nav.offline}
              </h1>
              <p className="text-xs text-slate-500">
                {isOnline
                  ? TRANSLATIONS[lang].common.online
                  : TRANSLATIONS[lang].common.offline}{' '}
                · AES-GCM Encrypted IndexedDB Vault
              </p>
            </div>
          </div>

          <PWAInstallButton lang={lang} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-slate-500">{lang === 'bn' ? 'সংরক্ষিত রেকর্ড' : 'Vaulted Records'}</p>
            <p className="mt-1 text-lg font-bold font-mono-tabular">
              {toDisplayDigits(vaultMeta?.recordCount ?? 0, lang)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-slate-500">{TRANSLATIONS[lang].dashboard.lastSync}</p>
            <p className="mt-1 text-xs font-semibold">
              {vaultMeta?.lastSyncAt
                ? new Date(vaultMeta.lastSyncAt).toLocaleString()
                : TRANSLATIONS[lang].dashboard.neverSynced}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-slate-500">{lang === 'bn' ? 'পেন্ডিং সিঙ্ক' : 'Pending Queue'}</p>
            <p className="mt-1 text-lg font-bold font-mono-tabular">
              {toDisplayDigits(pendingCount, lang)}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200 flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            {lang === 'bn'
              ? 'নিরাপত্তা নীতি: সম্পূর্ণ ডেটাবেস কখনোই স্বয়ংক্রিয়ভাবে ডাউনলোড হয় না। শুধুমাত্র অ্যাডমিন অনুমোদিত নির্দিষ্ট ওয়ার্ডের ন্যূনতম রেকর্ড AES-GCM এনক্রিপশনে ডিভাইসে সংরক্ষিত থাকে।'
              : 'Security policy: The full database is never downloaded automatically. Only explicitly admin-approved ward datasets (capped to minimum necessary records) are stored encrypted in IndexedDB bound to your user & device.'}
          </span>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            {error}
          </div>
        )}
        {msg && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-800 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            <span>{msg}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <select
            disabled={!isOnline || datasets.length === 0}
            value={selectedDatasetId}
            onChange={(e) => setSelectedDatasetId(Number(e.target.value))}
            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            {datasets.length === 0 ? (
              <option value={0}>
                {lang === 'bn'
                  ? 'কোনো অফলাইন-অনুমোদিত ডেটাসেট নেই'
                  : 'No offline-approved datasets'}
              </option>
            ) : (
              datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.recordCount} records)
                </option>
              ))
            )}
          </select>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={!isOnline || syncing || !selectedDatasetId}
              onClick={handleSyncNow}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{TRANSLATIONS[lang].common.syncNow}</span>
            </button>
            <button
              type="button"
              onClick={handleWipeVault}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>{lang === 'bn' ? 'ভল্ট মুছুন' : 'Clear Vault'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
