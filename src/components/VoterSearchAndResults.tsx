import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Hash,
  History,
  Home,
  LayoutGrid,
  List,
  MapPin,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  getGenderLabel,
  getParentsStatusLabel,
  normalizeSearchString,
  toDisplayDigits,
  TRANSLATIONS,
} from '../i18n.ts';
import { apiFetch, getOrCreateDeviceId } from '../lib/api.ts';
import { exportVotersToExcel } from '../lib/export-utils.ts';
import { loadDecryptedOfflineRecords } from '../lib/offline-db.ts';
import {
  EMPTY_FILTERS,
  type AppLanguage,
  type AppPage,
  type AuthUser,
  type DatasetInfo,
  type SearchFilters,
  type VoterRecord,
} from '../types.ts';

interface FilterMetadata {
  districts: string[];
  upazilas: string[];
  unions: string[];
  wards: string[];
  areas: string[];
  datasets: DatasetInfo[];
}

interface VoterSearchAndResultsProps {
  lang: AppLanguage;
  user: AuthUser;
  isOnline: boolean;
  dataRevision?: number;
  mode: 'search' | 'results';
  filters: SearchFilters;
  setFilters: React.Dispatch<React.SetStateAction<SearchFilters>>;
  maskOnScreen: boolean;
  setMaskOnScreen: (v: boolean) => void;
  bookmarkedVoterIds: Set<number>;
  onToggleBookmark: (voter: VoterRecord) => void;
  onOpenVoter: (voter: VoterRecord) => void;
  onNavigate: (page: AppPage) => void;
}

export const VoterSearchAndResults: React.FC<VoterSearchAndResultsProps> = ({
  lang,
  user,
  isOnline,
  dataRevision = 0,
  mode,
  filters,
  setFilters,
  maskOnScreen,
  setMaskOnScreen,
  bookmarkedVoterIds,
  onToggleBookmark,
  onOpenVoter,
  onNavigate,
}) => {
  const t = TRANSLATIONS[lang];
  const [meta, setMeta] = useState<FilterMetadata>({
    districts: [],
    upazilas: [],
    unions: [],
    wards: [],
    areas: [],
    datasets: [],
  });
  const [records, setRecords] = useState<VoterRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [grandTotal, setGrandTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showMoreAdminFilters, setShowMoreAdminFilters] = useState(false);
  const [viewLayout, setViewLayout] = useState<'cards' | 'table'>('cards');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [exporting, setExporting] = useState(false);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hasMountedRef = useRef(false);

  const canExport = user.role === 'admin' || user.permissions.canExportExcel;
  const canSearchSensitive =
    user.role === 'admin' || user.permissions.canViewSensitive;

  useEffect(() => {
    if (!isOnline) return;
    apiFetch<FilterMetadata>('/api/voters/filters')
      .then(setMeta)
      .catch(() => {});
  }, [isOnline, dataRevision]);

  const executeSearch = async (targetPage = page, saveHistory = false) => {
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    try {
      if (!isOnline) {
        const offlineList = await loadDecryptedOfflineRecords(
          user.uid,
          getOrCreateDeviceId()
        );
        if (seq !== requestSeqRef.current) return;

        const normExact = (a: string | null | undefined, b: string) =>
          normalizeSearchString(a) === normalizeSearchString(b);

        const match = (val: string | null | undefined, needle: string) => {
          const b = normalizeSearchString(needle);
          if (!b) return true;
          const a = normalizeSearchString(val);
          return filters.matchMode === 'exact' ? a === b : a.includes(b);
        };

        const filtered = offlineList.filter((r) => {
          if (filters.datasetId !== 'all' && String(r.datasetId || '') !== filters.datasetId) {
            return false;
          }
          if (filters.area !== 'all' && !normExact(r.area, filters.area)) return false;
          if (filters.gender !== 'all' && r.gender !== filters.gender) return false;
          if (filters.wardNo !== 'all' && !normExact(r.wardNo, filters.wardNo)) return false;
          if (filters.district !== 'all' && !normExact(r.district, filters.district)) return false;
          if (filters.upazila !== 'all' && !normExact(r.upazila, filters.upazila)) return false;
          if (
            filters.unionMunicipality !== 'all' &&
            !normExact(r.unionMunicipality, filters.unionMunicipality)
          ) {
            return false;
          }
          if (
            filters.parentsStatus !== 'all' &&
            r.parentsStatus !== filters.parentsStatus
          ) {
            return false;
          }
          if (
            filters.voterName &&
            !match(`${r.voterNameBn} ${r.voterNameEn || ''}`, filters.voterName)
          ) {
            return false;
          }
          if (!match(r.voterNo, filters.voterNo)) return false;
          if (!match(r.serialNo, filters.serialNo)) return false;
          if (!match(r.fatherName, filters.fatherName)) return false;
          if (!match(r.motherName, filters.motherName)) return false;
          if (!match(r.houseAddress, filters.houseAddress)) return false;
          if (!match(r.dateOfBirth, filters.dateOfBirth)) return false;
          return true;
        });

        const start = (targetPage - 1) * limit;
        setRecords(filtered.slice(start, start + limit));
        setTotal(filtered.length);
        setGrandTotal(offlineList.length);
        setTotalPages(Math.max(1, Math.ceil(filtered.length / limit)));
        return;
      }

      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v && v !== 'all') params.set(k, v);
      });
      params.set('page', String(targetPage));
      params.set('limit', String(limit));
      if (saveHistory) params.set('saveHistory', 'true');

      const res = await apiFetch<{
        records: VoterRecord[];
        total: number;
        grandTotal: number;
        page: number;
        totalPages: number;
      }>(`/api/voters/search?${params.toString()}`, {
        signal: controller.signal,
      });

      if (seq !== requestSeqRef.current) return;
      setRecords(res.records);
      setTotal(res.total);
      setGrandTotal(res.grandTotal);
      setTotalPages(res.totalPages);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      executeSearch(page, false);
      return () => {
        abortRef.current?.abort();
      };
    }
    const timer = window.setTimeout(() => {
      executeSearch(page, false);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [filters, page, limit, isOnline, dataRevision]);

  const handleReset = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
    setSelectedIds(new Set());
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    executeSearch(1, true);
    if (mode === 'search') {
      onNavigate('results');
    }
  };

  const handleExportExcel = async () => {
    if (!canExport) return;
    setExporting(true);
    try {
      const ids = Array.from(selectedIds);
      const res = await apiFetch<{ records: VoterRecord[] }>('/api/voters/export', {
        method: 'POST',
        body: JSON.stringify({
          ids: ids.length > 0 ? ids : undefined,
          datasetId:
            filters.datasetId !== 'all' ? Number(filters.datasetId) : undefined,
          wardNo: filters.wardNo !== 'all' ? filters.wardNo : undefined,
          area: filters.area !== 'all' ? filters.area : undefined,
        }),
      });
      await exportVotersToExcel(res.records, 'authorized-voters-export.xlsx');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const formatFieldMask = (val: string | null) => {
    if (!val) return '—';
    if (!maskOnScreen) return val;
    if (val.length <= 4) return '••••';
    return `${'•'.repeat(Math.min(8, val.length - 3))}${val.slice(-3)}`;
  };

  const startIndex = total === 0 ? 0 : (page - 1) * limit + 1;
  const endIndex = Math.min(total, page * limit);

  return (
    <div className="space-y-5">
      {/* Top Contextual Header Card (matching Screenshot 3 header) */}
      <div className="no-print flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 shrink-0">
            <UserCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {filters.wardNo !== 'all'
                ? `${toDisplayDigits(filters.wardNo, lang)} ${lang === 'bn' ? 'নং ওয়ার্ড' : 'Ward'}`
                : lang === 'bn'
                  ? 'অনুমোদিত ভোটার তালিকা'
                  : 'Authorized Voter Roll'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {filters.unionMunicipality !== 'all'
                ? `${filters.unionMunicipality} · ${filters.upazila !== 'all' ? filters.upazila : ''}`
                : t.authorizedRoll}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMaskOnScreen(!maskOnScreen)}
            title={t.search.privacyMask}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
              maskOnScreen
                ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            {maskOnScreen ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            <span className="hidden sm:inline">{t.search.privacyMask}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            title={t.nav.history}
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('bookmarks')}
            title={t.nav.bookmarks}
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <Bookmark className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!isOnline && (
        <div className="no-print rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
          {t.search.offlineModeNote}
        </div>
      )}

      {/* Search & Filter Grid (matching Screenshot 3 2-column icon layout) */}
      <form
        onSubmit={handleSearchSubmit}
        className="no-print rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {t.search.panelTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
              {t.search.foundCount}:{' '}
              <span className="font-bold text-blue-700 dark:text-blue-400">
                {toDisplayDigits(total, lang)} {lang === 'bn' ? 'জন' : ''}
              </span>{' '}
              ({t.search.ofTotal} {toDisplayDigits(grandTotal, lang)}{' '}
              {lang === 'bn' ? 'জনের মধ্যে' : 'records'})
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMoreAdminFilters(!showMoreAdminFilters)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{lang === 'bn' ? 'প্রশাসনিক ফিল্টার' : 'Admin Filters'}</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t.search.clearFilters}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Row 1: Area | Gender */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <MapPin className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.selectArea}</span>
            </label>
            <select
              value={filters.area}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, area: e.target.value }));
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="all">{t.search.allAreas}</option>
              {meta.areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Users className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.selectGender}</span>
            </label>
            <select
              value={filters.gender}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, gender: e.target.value }));
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="all">{t.search.allGenders}</option>
              <option value="male">{t.search.male}</option>
              <option value="female">{t.search.female}</option>
              <option value="other">{t.search.other}</option>
            </select>
          </div>

          {/* Row 2: Voter Name | Address */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Search className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.voterName}</span>
            </label>
            <div className="relative">
              <input
                type="text"
                value={filters.voterName}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, voterName: e.target.value }));
                }}
                placeholder={t.search.voterNamePh}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-8 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              {filters.voterName && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, voterName: '' }))}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Home className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.houseAddress}</span>
            </label>
            <input
              type="text"
              disabled={!canSearchSensitive}
              value={filters.houseAddress}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, houseAddress: e.target.value }));
              }}
              placeholder={
                canSearchSensitive
                  ? t.search.houseAddressPh
                  : lang === 'bn'
                    ? 'সংরক্ষিত (অনুমোদিত রোল)'
                    : 'Protected (Authorized role only)'
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:disabled:bg-slate-800/50"
            />
          </div>

          {/* Row 3: Father's Name | Mother's Name */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <User className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.fatherName}</span>
            </label>
            <input
              type="text"
              disabled={!canSearchSensitive}
              value={filters.fatherName}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, fatherName: e.target.value }));
              }}
              placeholder={
                canSearchSensitive ? t.search.fatherNamePh : 'Protected'
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <User className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.motherName}</span>
            </label>
            <input
              type="text"
              disabled={!canSearchSensitive}
              value={filters.motherName}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, motherName: e.target.value }));
              }}
              placeholder={
                canSearchSensitive ? t.search.motherNamePh : 'Protected'
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          {/* Row 4: Date of Birth | Parents Status */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Calendar className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.dob}</span>
            </label>
            <input
              type="text"
              disabled={!canSearchSensitive}
              value={filters.dateOfBirth}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, dateOfBirth: e.target.value }));
              }}
              placeholder={canSearchSensitive ? t.search.dobPh : 'Protected'}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Users className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.parentsStatus}</span>
            </label>
            <select
              value={filters.parentsStatus}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, parentsStatus: e.target.value }));
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="all">{t.search.parentsAll}</option>
              <option value="both_alive">{t.search.bothAlive}</option>
              <option value="father_deceased">{t.search.fatherDeceased}</option>
              <option value="mother_deceased">{t.search.motherDeceased}</option>
              <option value="both_deceased">{t.search.bothDeceased}</option>
            </select>
          </div>

          {/* Row 5: Voter No | Serial No */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <CreditCard className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.voterNo}</span>
            </label>
            <div className="relative">
              <input
                type="text"
                value={filters.voterNo}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, voterNo: e.target.value }));
                }}
                placeholder={t.search.voterNoPh}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-8 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              {filters.voterNo && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, voterNo: '' }))}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Hash className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              <span>{t.search.serialNo}</span>
            </label>
            <input
              type="text"
              value={filters.serialNo}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, serialNo: e.target.value }));
              }}
              placeholder={t.search.serialNoPh}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        {/* Collapsible Administrative Filters */}
        {showMoreAdminFilters && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {t.search.district}
              </label>
              <select
                value={filters.district}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, district: e.target.value }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="all">{lang === 'bn' ? 'সব জেলা' : 'All Districts'}</option>
                {meta.districts.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {t.search.upazila}
              </label>
              <select
                value={filters.upazila}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, upazila: e.target.value }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="all">{lang === 'bn' ? 'সব উপজেলা' : 'All Upazilas'}</option>
                {meta.upazilas.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {t.search.union}
              </label>
              <select
                value={filters.unionMunicipality}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, unionMunicipality: e.target.value }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="all">{lang === 'bn' ? 'সব ইউনিয়ন' : 'All Unions'}</option>
                {meta.unions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {t.search.ward}
              </label>
              <select
                value={filters.wardNo}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({ ...f, wardNo: e.target.value }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="all">{lang === 'bn' ? 'সব ওয়ার্ড' : 'All Wards'}</option>
                {meta.wards.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {t.search.matchMode}
              </label>
              <select
                value={filters.matchMode}
                onChange={(e) => {
                  setPage(1);
                  setFilters((f) => ({
                    ...f,
                    matchMode: e.target.value as 'partial' | 'exact',
                  }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="partial">{t.search.partialMatch}</option>
                <option value="exact">{t.search.exactMatch}</option>
              </select>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>{lang === 'bn' ? 'তালিকা:' : 'Dataset:'}</span>
            <select
              value={filters.datasetId}
              onChange={(e) => {
                setPage(1);
                setFilters((f) => ({ ...f, datasetId: e.target.value }));
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="all">{lang === 'bn' ? 'সব অনুমোদিত তালিকা' : 'All Authorized Datasets'}</option>
              {meta.datasets.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name} ({d.version})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 transition-colors cursor-pointer"
          >
            <Search className="h-4 w-4" />
            <span>{t.search.searchBtn}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Pagination & Action Bar (matching Screenshot 3) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3 font-mono-tabular text-slate-700 dark:text-slate-300">
          <span>
            {toDisplayDigits(startIndex, lang)}–{toDisplayDigits(endIndex, lang)} (
            {t.search.ofTotal} {toDisplayDigits(total, lang)}) · {t.search.page}{' '}
            {toDisplayDigits(page, lang)}/{toDisplayDigits(totalPages, lang)}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">{t.search.perPage}:</span>
            <select
              value={limit}
              onChange={(e) => {
                setPage(1);
                setLimit(Number(e.target.value));
              }}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            >
              <option value={10}>
                {toDisplayDigits(10, lang)}
                {t.search.perPageUnit}
              </option>
              <option value={25}>
                {toDisplayDigits(25, lang)}
                {t.search.perPageUnit}
              </option>
              <option value={50}>
                {toDisplayDigits(50, lang)}
                {t.search.perPageUnit}
              </option>
            </select>
          </div>

          <div className="flex items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewLayout('cards')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewLayout === 'cards'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('table')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewLayout === 'table'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>

          {canExport && isOnline && (
            <button
              type="button"
              disabled={exporting || records.length === 0}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{t.search.exportExcel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{t.search.printList}</span>
          </button>
        </div>
      </div>

      {/* Results Display */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className="h-36 rounded-2xl border border-slate-200 bg-white animate-pulse dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
      ) : records.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {t.common.noData}
          </p>
        </div>
      ) : viewLayout === 'cards' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {records.map((rec) => {
            const isBookmarked = bookmarkedVoterIds.has(rec.id);
            const isSelected = selectedIds.has(rec.id);
            return (
              <div
                key={rec.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 hover:border-blue-300 transition-colors dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-700"
              >
                {/* Card Header matching Screenshot 3 */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {canExport && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(rec.id)}
                        className="no-print h-4 w-4 rounded border-slate-300 text-blue-700"
                      />
                    )}
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-full shrink-0 ${
                        rec.gender === 'female'
                          ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                          : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                      }`}
                    >
                      <User className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenVoter(rec)}
                        className="text-left text-base font-bold text-slate-900 hover:text-blue-700 dark:text-white dark:hover:text-blue-400 truncate block w-full cursor-pointer"
                      >
                        {rec.voterNameBn}
                      </button>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        <span>{getGenderLabel(rec.gender, lang)}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-tabular">
                          {t.common.serial}: {toDisplayDigits(rec.serialNo, lang)}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>{rec.area}</span>
                      </p>
                    </div>
                  </div>

                  <div className="no-print flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(rec)}
                      aria-label="Bookmark"
                      className={`rounded-lg p-2 transition-colors cursor-pointer ${
                        isBookmarked
                          ? 'text-blue-700 bg-blue-50 dark:text-blue-400 dark:bg-blue-950/60'
                          : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Bookmark
                        className={`h-4 w-4 ${isBookmarked ? 'fill-current' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenVoter(rec)}
                      aria-label="Details"
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Key-Value Rows matching Screenshot 3 */}
                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3.5 text-sm dark:border-slate-800">
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <CreditCard className="h-4 w-4 text-blue-700 dark:text-blue-400 shrink-0" />
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.detail.voterNo}:
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                      {formatFieldMask(toDisplayDigits(rec.voterNo, lang))}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <User className="h-4 w-4 text-slate-400 shrink-0" />
                    <span className="text-slate-500 dark:text-slate-400">
                      {lang === 'bn' ? 'পিতা:' : 'Father:'}
                    </span>
                    <span className="truncate">{formatFieldMask(rec.fatherName)}</span>
                  </div>

                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <User className="h-4 w-4 text-slate-400 shrink-0" />
                    <span className="text-slate-500 dark:text-slate-400">
                      {lang === 'bn' ? 'মাতা:' : 'Mother:'}
                    </span>
                    <span className="truncate">{formatFieldMask(rec.motherName)}</span>
                  </div>

                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.detail.dob}:
                    </span>
                    <span className="font-mono-tabular">
                      {formatFieldMask(
                        rec.dateOfBirth ? toDisplayDigits(rec.dateOfBirth, lang) : null
                      )}
                    </span>
                    <span className="text-xs text-slate-400">
                      · {getParentsStatusLabel(rec.parentsStatus, lang)}
                    </span>
                  </div>

                  {rec.occupation && (
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <Briefcase className="h-4 w-4 text-slate-400 shrink-0" />
                      <span className="text-slate-500 dark:text-slate-400">
                        {t.detail.occupation}:
                      </span>
                      <span>{rec.occupation}</span>
                    </div>
                  )}

                  <div className="flex items-start gap-2 text-slate-700 dark:text-slate-300">
                    <Home className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">
                      {t.detail.address}:
                    </span>
                    <span className="text-xs leading-relaxed">
                      {maskOnScreen
                        ? `${rec.area}, ${lang === 'bn' ? 'ওয়ার্ড' : 'Ward'} ${toDisplayDigits(rec.wardNo, lang)}, ${rec.upazila}`
                        : rec.houseAddress || `${rec.area}, ${rec.upazila}`}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Compact Data Table View */
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3 font-semibold">{t.common.serial}</th>
                <th className="px-4 py-3 font-semibold">{t.search.voterName}</th>
                <th className="px-4 py-3 font-semibold">{t.detail.voterNo}</th>
                <th className="px-4 py-3 font-semibold">{t.detail.fatherName}</th>
                <th className="px-4 py-3 font-semibold">{t.search.selectArea}</th>
                <th className="px-4 py-3 font-semibold">{t.search.selectGender}</th>
                <th className="px-4 py-3 font-semibold text-right no-print">
                  {lang === 'bn' ? 'অ্যাকশন' : 'Action'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {records.map((rec) => (
                <tr
                  key={rec.id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-3 font-mono-tabular font-semibold">
                    {toDisplayDigits(rec.serialNo, lang)}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                    {rec.voterNameBn}
                  </td>
                  <td className="px-4 py-3 font-mono-tabular">
                    {formatFieldMask(toDisplayDigits(rec.voterNo, lang))}
                  </td>
                  <td className="px-4 py-3">{formatFieldMask(rec.fatherName)}</td>
                  <td className="px-4 py-3">
                    {rec.area} · W{toDisplayDigits(rec.wardNo, lang)}
                  </td>
                  <td className="px-4 py-3">{getGenderLabel(rec.gender, lang)}</td>
                  <td className="px-4 py-3 text-right no-print">
                    <button
                      type="button"
                      onClick={() => onOpenVoter(rec)}
                      className="font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
                    >
                      {lang === 'bn' ? 'বিস্তারিত' : 'Details'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
