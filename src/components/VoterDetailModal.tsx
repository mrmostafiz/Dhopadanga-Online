import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Edit3,
  Home,
  MapPin,
  Printer,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  getGenderLabel,
  getParentsStatusLabel,
  toDisplayDigits,
  TRANSLATIONS,
} from '../i18n.ts';
import { apiFetch } from '../lib/api.ts';
import type {
  AppLanguage,
  AuthUser,
  BookmarkGroupItem,
  VoterRecord,
} from '../types.ts';

interface VoterDetailModalProps {
  lang: AppLanguage;
  user: AuthUser;
  voter: VoterRecord;
  isBookmarked: boolean;
  groups: BookmarkGroupItem[];
  onClose: () => void;
  onUpdated: (updated: VoterRecord) => void;
  onSaveBookmark: (voterId: number, groupId: number | null, note: string) => Promise<void>;
  asPage?: boolean;
}

export const VoterDetailModal: React.FC<VoterDetailModalProps> = ({
  lang,
  user,
  voter,
  isBookmarked,
  groups,
  onClose,
  onUpdated,
  onSaveBookmark,
  asPage = false,
}) => {
  const t = TRANSLATIONS[lang];
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [modalError, setModalError] = useState('');
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [bookmarkGroupId, setBookmarkGroupId] = useState<string>('');
  const [showBookmarkBox, setShowBookmarkBox] = useState(false);
  const [form, setForm] = useState({
    voterNameBn: voter.voterNameBn,
    voterNameEn: voter.voterNameEn || '',
    voterNo: voter.voterNo,
    serialNo: voter.serialNo,
    fatherName: voter.fatherName || '',
    motherName: voter.motherName || '',
    dateOfBirth: voter.dateOfBirth || '',
    occupation: voter.occupation || '',
    houseAddress: voter.houseAddress || '',
    parentsStatus: voter.parentsStatus,
    gender: voter.gender || 'male',
    area: voter.area,
    wardNo: voter.wardNo,
    unionMunicipality: voter.unionMunicipality,
    upazila: voter.upazila,
    district: voter.district,
  });

  useEffect(() => {
    setForm({
      voterNameBn: voter.voterNameBn,
      voterNameEn: voter.voterNameEn || '',
      voterNo: voter.voterNo,
      serialNo: voter.serialNo,
      fatherName: voter.fatherName || '',
      motherName: voter.motherName || '',
      dateOfBirth: voter.dateOfBirth || '',
      occupation: voter.occupation || '',
      houseAddress: voter.houseAddress || '',
      parentsStatus: voter.parentsStatus,
      gender: voter.gender || 'male',
      area: voter.area,
      wardNo: voter.wardNo,
      unionMunicipality: voter.unionMunicipality,
      upazila: voter.upazila,
      district: voter.district,
    });
    setModalError('');
  }, [voter]);

  useEffect(() => {
    setEditing(false);
    setShowBookmarkBox(false);
    setModalError('');
  }, [voter.id]);

  const canEdit =
    (user.role === 'admin' || user.permissions.canImportOcr) &&
    !voter.isSensitiveMasked;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(voter.voterNo);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError('');
    try {
      const res = await apiFetch<{ record: VoterRecord }>(`/api/voters/${voter.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...form, verificationStatus: 'corrected' }),
      });
      onUpdated(res.record);
      setEditing(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleBookmarkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBookmark(true);
    setModalError('');
    try {
      await onSaveBookmark(
        voter.id,
        bookmarkGroupId ? Number(bookmarkGroupId) : null,
        bookmarkNote
      );
      setShowBookmarkBox(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save bookmark.');
    } finally {
      setSavingBookmark(false);
    }
  };

  const cardBody = (
    <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white shadow-xl overflow-hidden dark:border-slate-800 dark:bg-slate-900">
      {/* Header matching Screenshot 1 */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 shrink-0">
            <User className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                {voter.voterNameBn}
              </h2>
              <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-bold font-mono-tabular text-blue-800 dark:bg-blue-950 dark:text-blue-300 shrink-0">
                {toDisplayDigits(voter.serialNo, lang)}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {getGenderLabel(voter.gender, lang)} · {t.common.serial}{' '}
              {toDisplayDigits(voter.serialNo, lang)} · {voter.area}
            </p>
          </div>
        </div>

        <div className="no-print flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowBookmarkBox(!showBookmarkBox)}
            className={`rounded-lg p-2 cursor-pointer ${
              isBookmarked
                ? 'text-blue-700 bg-blue-50 dark:text-blue-400 dark:bg-blue-950'
                : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bookmark className={`h-4 w-4 ${isBookmarked ? 'fill-current' : ''}`} />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => setEditing(!editing)}
              title={t.detail.editRecord}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Edit3 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            title={t.detail.printSlip}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {modalError && (
        <div className="no-print mx-5 mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {modalError}
        </div>
      )}

      {showBookmarkBox && (
        <form
          onSubmit={handleBookmarkSubmit}
          className="no-print border-b border-slate-100 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-800/50"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              value={bookmarkGroupId}
              onChange={(e) => setBookmarkGroupId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">
                {lang === 'bn' ? 'কোনো গ্রুপ ছাড়া' : 'No group'}
              </option>
              {groups.map((g) => (
                <option key={g.id} value={String(g.id)}>
                  {g.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={bookmarkNote}
              onChange={(e) => setBookmarkNote(e.target.value)}
              placeholder={t.detail.bookmarkNote}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={savingBookmark}
            className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
          >
            {savingBookmark ? t.common.loading : t.detail.saveBookmark}
          </button>
        </form>
      )}

      {editing ? (
        <form onSubmit={handleSaveEdit} className="p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.voterName}
              </label>
              <input
                type="text"
                required
                value={form.voterNameBn}
                onChange={(e) => setForm({ ...form, voterNameBn: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {lang === 'bn' ? 'নাম (ইংরেজি)' : 'Name (English)'}
              </label>
              <input
                type="text"
                value={form.voterNameEn}
                onChange={(e) => setForm({ ...form, voterNameEn: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.detail.voterNo}
              </label>
              <input
                type="text"
                required
                value={form.voterNo}
                onChange={(e) => setForm({ ...form, voterNo: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.serialNo}
              </label>
              <input
                type="text"
                required
                value={form.serialNo}
                onChange={(e) => setForm({ ...form, serialNo: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.detail.fatherName}
              </label>
              <input
                type="text"
                value={form.fatherName}
                onChange={(e) => setForm({ ...form, fatherName: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.detail.motherName}
              </label>
              <input
                type="text"
                value={form.motherName}
                onChange={(e) => setForm({ ...form, motherName: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.parentsStatus}
              </label>
              <select
                value={form.parentsStatus}
                onChange={(e) => setForm({ ...form, parentsStatus: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="both_alive">{t.search.bothAlive}</option>
                <option value="father_deceased">{t.search.fatherDeceased}</option>
                <option value="mother_deceased">{t.search.motherDeceased}</option>
                <option value="both_deceased">{t.search.bothDeceased}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.selectGender}
              </label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="male">{t.search.male}</option>
                <option value="female">{t.search.female}</option>
                <option value="other">{t.search.other}</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.detail.dob}
              </label>
              <input
                type="text"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.detail.occupation}
              </label>
              <input
                type="text"
                value={form.occupation}
                onChange={(e) => setForm({ ...form, occupation: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.selectArea}
              </label>
              <input
                type="text"
                value={form.area}
                onChange={(e) => setForm({ ...form, area: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600 dark:text-slate-300">
                {t.search.ward}
              </label>
              <input
                type="text"
                value={form.wardNo}
                onChange={(e) => setForm({ ...form, wardNo: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {t.detail.address}
            </label>
            <input
              type="text"
              value={form.houseAddress}
              onChange={(e) => setForm({ ...form, houseAddress: e.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              {saving ? t.common.loading : t.detail.saveChanges}
            </button>
          </div>
        </form>
      ) : (
        /* Structured Key-Value Detail Rows matching Screenshot 1 */
        <div className="p-5 space-y-3.5 text-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <CreditCard className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>{t.detail.voterNo}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                {toDisplayDigits(voter.voterNo, lang)}
              </span>
              {!voter.isSensitiveMasked && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="no-print inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-blue-700" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copied ? t.detail.copied : t.detail.copy}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <User className="h-4 w-4 text-slate-400" />
              <span>{t.detail.fatherName}</span>
            </div>
            <span className="font-semibold text-slate-900 dark:text-white text-right">
              {voter.fatherName || '—'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <User className="h-4 w-4 text-slate-400" />
              <span>{t.detail.motherName}</span>
            </div>
            <span className="font-semibold text-slate-900 dark:text-white text-right">
              {voter.motherName || '—'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <Calendar className="h-4 w-4 text-slate-400" />
              <span>{t.detail.dob}</span>
            </div>
            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
              {voter.dateOfBirth ? toDisplayDigits(voter.dateOfBirth, lang) : '—'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <Users className="h-4 w-4 text-slate-400" />
              <span>{t.detail.ageIdentity}</span>
            </div>
            <span className="font-semibold text-slate-900 dark:text-white text-right">
              {voter.age ? `${toDisplayDigits(voter.age, lang)} ${lang === 'bn' ? 'বছর · ' : 'yrs · '}` : ''}
              {getGenderLabel(voter.gender, lang)} ·{' '}
              {getParentsStatusLabel(voter.parentsStatus, lang)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <Briefcase className="h-4 w-4 text-slate-400" />
              <span>{t.detail.occupation}</span>
            </div>
            <span className="font-semibold text-slate-900 dark:text-white">
              {voter.occupation || '—'}
            </span>
          </div>

          <div className="flex items-start justify-between gap-4 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 shrink-0">
              <Home className="h-4 w-4 text-slate-400" />
              <span>{t.detail.address}</span>
            </div>
            <span className="text-right font-medium text-slate-900 dark:text-white leading-relaxed">
              {voter.houseAddress || '—'}
            </span>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 shrink-0">
              <MapPin className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>{t.detail.adminArea}</span>
            </div>
            <span className="text-right font-medium text-slate-900 dark:text-white leading-relaxed">
              {voter.area}, {lang === 'bn' ? 'ওয়ার্ড' : 'Ward'}{' '}
              {toDisplayDigits(voter.wardNo, lang)}, {voter.unionMunicipality},{' '}
              {voter.upazila}, {voter.district}
            </span>
          </div>
        </div>
      )}

      {/* Prominent Full-Width Close Button matching Screenshot 1 */}
      <div className="no-print border-t border-slate-100 p-4 dark:border-slate-800">
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-2xl bg-slate-900 py-3 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-blue-700 dark:hover:bg-blue-800 cursor-pointer"
        >
          {t.detail.close}
        </button>
      </div>
    </div>
  );

  if (asPage) {
    return <div className="flex justify-center py-2">{cardBody}</div>;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 overflow-y-auto">
      {cardBody}
    </div>
  );
};
