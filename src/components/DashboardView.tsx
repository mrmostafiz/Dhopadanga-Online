import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Database,
  FileScan,
  HardDrive,
  MapPin,
  Search,
  Users,
} from 'lucide-react';
import { getGenderLabel, toDisplayDigits, TRANSLATIONS } from '../i18n.ts';
import { apiFetch, getOrCreateDeviceId } from '../lib/api.ts';
import { getValidOfflineVaultMeta, type OfflineVaultMeta } from '../lib/offline-db.ts';
import type {
  AppLanguage,
  AppPage,
  AuthUser,
  DatasetInfo,
  SearchHistoryItem,
  VoterRecord,
} from '../types.ts';

interface DashboardSummary {
  totalRecords: number;
  totalAreas: number;
  totalWards: number;
  totalDatasets: number;
  pendingOcrCount: number;
  genderBreakdown: Array<{ gender: string; count: number }>;
  wardBreakdown: Array<{ area: string; wardNo: string; count: number }>;
  recentSearches: SearchHistoryItem[];
  recentImports: Array<{
    id: number;
    fileName: string;
    format: string;
    insertedRows: number;
    duplicateRows: number;
    errorRows: number;
    createdAt: string;
  }>;
  recentRecords: VoterRecord[];
  offlineApprovedDatasets: DatasetInfo[];
  lastSyncAt: string | null;
}

interface DashboardViewProps {
  lang: AppLanguage;
  user: AuthUser;
  isOnline: boolean;
  onNavigate: (page: AppPage) => void;
  onOpenVoter: (voter: VoterRecord) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  lang,
  user,
  isOnline,
  onNavigate,
  onOpenVoter,
}) => {
  const t = TRANSLATIONS[lang];
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [vaultMeta, setVaultMeta] = useState<OfflineVaultMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const canOcr = user.role === 'admin' || user.permissions.canImportOcr;

  useEffect(() => {
    getValidOfflineVaultMeta(user.uid, getOrCreateDeviceId()).then(setVaultMeta);
    if (!isOnline) {
      setLoading(false);
      return;
    }
    apiFetch<DashboardSummary>('/api/dashboard/summary')
      .then(setSummary)
      .catch((err) => setError(err instanceof Error ? err.message : 'Load failed'))
      .finally(() => setLoading(false));
  }, [isOnline, user.uid]);

  const totalGender =
    summary?.genderBreakdown.reduce((acc, g) => acc + g.count, 0) || 1;
  const maxWardCount = Math.max(
    1,
    ...(summary?.wardBreakdown.map((w) => w.count) ?? [1])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            {t.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t.authorizedRoll}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('search')}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Search className="h-4 w-4" />
          <span>{t.dashboard.quickSearch}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          {error}
        </div>
      )}

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.dashboard.totalRecords}
            </span>
            <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          </div>
          <div className="mt-3 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {loading
              ? '...'
              : toDisplayDigits(
                  summary?.totalRecords ?? vaultMeta?.recordCount ?? 0,
                  lang
                )}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {toDisplayDigits(summary?.totalDatasets ?? 1, lang)}{' '}
            {lang === 'bn' ? 'টি অনুমোদিত তালিকা' : 'authorized datasets'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.dashboard.totalAreas}
            </span>
            <MapPin className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          </div>
          <div className="mt-3 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {loading ? '...' : toDisplayDigits(summary?.totalAreas ?? 0, lang)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {toDisplayDigits(summary?.totalWards ?? 0, lang)} {t.dashboard.totalWards}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.dashboard.pendingOcr}
            </span>
            <FileScan className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          </div>
          <div className="mt-3 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
            {loading ? '...' : toDisplayDigits(summary?.pendingOcrCount ?? 0, lang)}
          </div>
          {canOcr && (
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
            >
              <span>{lang === 'bn' ? 'PDF OCR ওয়ার্কবেঞ্চ' : 'Open PDF OCR'}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.dashboard.offlineStatus}
            </span>
            <HardDrive className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          </div>
          <div className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            {vaultMeta
              ? `${toDisplayDigits(vaultMeta.recordCount, lang)} ${lang === 'bn' ? 'টি সংরক্ষিত' : 'vaulted'}`
              : lang === 'bn'
                ? 'অনুমোদন প্রস্তুত'
                : 'Vault Ready'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {t.dashboard.lastSync}:{' '}
            {vaultMeta?.lastSyncAt || summary?.lastSyncAt
              ? new Date(
                  (vaultMeta?.lastSyncAt || summary?.lastSyncAt)!
                ).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')
              : t.dashboard.neverSynced}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t.dashboard.genderChart}
          </h2>
          <div className="mt-5 space-y-4">
            {(summary?.genderBreakdown ?? []).map((item) => {
              const pct = Math.round((item.count / totalGender) * 100);
              return (
                <div key={item.gender} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {getGenderLabel(item.gender, lang)}
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                      {toDisplayDigits(item.count, lang)} ({toDisplayDigits(pct, lang)}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.gender === 'female' ? 'bg-sky-500' : 'bg-blue-700'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {(!summary || summary.genderBreakdown.length === 0) && (
              <p className="text-sm text-slate-500">{t.common.noData}</p>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t.dashboard.wardChart}
          </h2>
          <div className="mt-5 space-y-3">
            {(summary?.wardBreakdown ?? []).map((row) => {
              const widthPct = Math.max(8, Math.round((row.count / maxWardCount) * 100));
              return (
                <div key={`${row.area}-${row.wardNo}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {row.area} · {lang === 'bn' ? 'ওয়ার্ড' : 'Ward'}{' '}
                      {toDisplayDigits(row.wardNo, lang)}
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                      {toDisplayDigits(row.count, lang)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recent Activity Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t.dashboard.recentRecords}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('results')}
              className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
            >
              {lang === 'bn' ? 'সব দেখুন' : 'View All'}
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(summary?.recentRecords ?? []).map((rec) => (
              <button
                type="button"
                key={rec.id}
                onClick={() => onOpenVoter(rec)}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-2 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {rec.voterNameBn}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {getGenderLabel(rec.gender, lang)} · {t.common.serial}{' '}
                    {toDisplayDigits(rec.serialNo, lang)} · {rec.area}
                  </p>
                </div>
                <span className="text-xs font-mono-tabular text-blue-700 dark:text-blue-400 shrink-0">
                  {rec.voterNo}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t.dashboard.recentSearches} & {t.dashboard.importStatus}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
            >
              {t.nav.history}
            </button>
          </div>
          <div className="space-y-3">
            {(summary?.recentSearches ?? []).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    {item.querySummary}
                  </span>
                </div>
                <span className="font-mono-tabular text-slate-500 shrink-0">
                  {toDisplayDigits(item.resultCount, lang)}
                </span>
              </div>
            ))}

            {(summary?.recentImports ?? []).map((imp) => (
              <div
                key={imp.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Database className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    {imp.fileName}
                  </span>
                </div>
                <span className="font-mono-tabular text-blue-700 dark:text-blue-400 shrink-0">
                  +{toDisplayDigits(imp.insertedRows, lang)}
                </span>
              </div>
            ))}

            {(!summary ||
              (summary.recentSearches.length === 0 &&
                summary.recentImports.length === 0)) && (
              <p className="text-sm text-slate-500">
                {lang === 'bn'
                  ? 'সাম্প্রতিক কোনো সার্চ বা ইমপোর্ট নেই।'
                  : 'No recent searches or imports yet.'}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
