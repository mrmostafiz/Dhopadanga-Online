import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Clock,
  FolderPlus,
  Search,
  Trash2,
  User,
} from 'lucide-react';
import { normalizeSearchString, toDisplayDigits, TRANSLATIONS } from '../i18n.ts';
import { apiFetch } from '../lib/api.ts';
import type {
  AppLanguage,
  BookmarkGroupItem,
  BookmarkItem,
  SearchHistoryItem,
  VoterRecord,
} from '../types.ts';

interface BookmarksAndHistoryProps {
  lang: AppLanguage;
  initialTab: 'bookmarks' | 'history';
  bookmarks: BookmarkItem[];
  groups: BookmarkGroupItem[];
  onRefreshBookmarks: () => void;
  onOpenVoter: (voter: VoterRecord) => void;
  onRunHistoryFilters: (filters: Record<string, string>) => void;
}

export const BookmarksAndHistory: React.FC<BookmarksAndHistoryProps> = ({
  lang,
  initialTab,
  bookmarks,
  groups,
  onRefreshBookmarks,
  onOpenVoter,
  onRunHistoryFilters,
}) => {
  const t = TRANSLATIONS[lang];
  const [tab, setTab] = useState<'bookmarks' | 'history'>(initialTab);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [searchBookmarks, setSearchBookmarks] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [newGroupName, setNewGroupName] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadHistory = () => {
    apiFetch<{ history: SearchHistoryItem[] }>('/api/history')
      .then((res) => setHistory(res.history))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load search history.');
      });
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || busy) return;
    setError('');
    setBusy(true);
    try {
      await apiFetch('/api/bookmark-groups', {
        method: 'POST',
        body: JSON.stringify({ name: newGroupName.trim() }),
      });
      setNewGroupName('');
      onRefreshBookmarks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create group.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBookmark = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/bookmarks/${id}`, { method: 'DELETE' });
      onRefreshBookmarks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bookmark.');
    }
  };

  const handleSaveNote = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/bookmarks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ note: noteDraft }),
      });
      setEditingNoteId(null);
      onRefreshBookmarks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save note.');
    }
  };

  const handleDeleteHistory = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/history/${id}`, { method: 'DELETE' });
      loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete history entry.');
    }
  };

  const handleClearHistory = async () => {
    setError('');
    try {
      await apiFetch('/api/history', { method: 'DELETE' });
      setHistory([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear history.');
    }
  };

  const filteredBookmarks = bookmarks.filter((b) => {
    if (selectedGroup !== 'all' && String(b.groupId || '') !== selectedGroup) {
      return false;
    }
    const q = normalizeSearchString(searchBookmarks);
    if (!q) return true;
    return (
      normalizeSearchString(b.voter.voterNameBn).includes(q) ||
      normalizeSearchString(b.voter.voterNo).includes(q) ||
      normalizeSearchString(b.voter.area).includes(q) ||
      normalizeSearchString(b.note).includes(q)
    );
  });

  return (
    <div className="space-y-5">
      {/* Header + Segmented Tabs matching Screenshot 2 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {lang === 'bn' ? 'সংরক্ষিত ও হিস্ট্রি' : 'Saved Bookmarks & History'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {lang === 'bn'
                ? 'আপনার বুকমার্ক করা ভোটার এবং সর্বশেষ দেখা অনুসন্ধান তালিকা'
                : 'Your saved bookmark groups, personal notes, and masked search history'}
            </p>
          </div>

          <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800 w-full sm:w-72">
            <button
              type="button"
              onClick={() => setTab('bookmarks')}
              className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'bookmarks'
                  ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              <span>{t.nav.bookmarks}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'history'
                  ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>{t.nav.history}</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {tab === 'bookmarks' ? (
        <div className="space-y-4">
          {/* Group Creation & Search Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col lg:flex-row gap-3 justify-between">
            <div className="flex flex-1 gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchBookmarks}
                  onChange={(e) => setSearchBookmarks(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'সংরক্ষিত বুকমার্কে খুঁজুন...'
                      : 'Search saved bookmarks...'
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <select
                value={selectedGroup}
                onChange={(e) => setSelectedGroup(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="all">{lang === 'bn' ? 'সব গ্রুপ' : 'All Groups'}</option>
                {groups.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handleCreateGroup} className="flex gap-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder={
                  lang === 'bn' ? 'নতুন গ্রুপের নাম' : 'New bookmark group'
                }
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>{lang === 'bn' ? 'গ্রুপ যোগ' : 'Add Group'}</span>
              </button>
            </form>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800">
            {filteredBookmarks.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 shrink-0">
                    <User className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenVoter(item.voter)}
                      className="text-sm font-bold text-slate-900 hover:text-blue-700 dark:text-white cursor-pointer"
                    >
                      {item.voter.voterNameBn}
                    </button>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                      # {toDisplayDigits(item.voter.serialNo, lang)} ·{' '}
                      {toDisplayDigits(item.voter.voterNo, lang)} · {item.voter.area}
                      {item.groupName ? ` · ${item.groupName}` : ''}
                    </p>
                    {editingNoteId === item.id ? (
                      <div className="mt-2 flex gap-2">
                        <input
                          type="text"
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveNote(item.id)}
                          className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs text-white cursor-pointer"
                        >
                          {t.common.save}
                        </button>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {item.note || (lang === 'bn' ? 'কোনো নোট নেই' : 'No note')}{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(item.id);
                            setNoteDraft(item.note);
                          }}
                          className="ml-1 text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
                        >
                          {lang === 'bn' ? 'নোট লিখুন' : 'Edit note'}
                        </button>
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDeleteBookmark(item.id)}
                  className="self-end sm:self-center rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {filteredBookmarks.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {t.common.noData}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-xs dark:border-slate-800">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'bn' ? 'সর্বশেষ অনুসন্ধান:' : 'Recent searches:'}{' '}
              {toDisplayDigits(history.length, lang)}
            </span>
            {history.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1.5 font-semibold text-red-600 hover:underline cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{lang === 'bn' ? 'সব হিস্ট্রি মুছুন' : 'Clear All History'}</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <button
                  type="button"
                  onClick={() => h.filtersJson && onRunHistoryFilters(h.filtersJson)}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {h.querySummary}
                  </p>
                  <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                    {new Date(h.createdAt).toLocaleString(
                      lang === 'bn' ? 'bn-BD' : 'en-US'
                    )}{' '}
                    · {toDisplayDigits(h.resultCount, lang)}{' '}
                    {lang === 'bn' ? 'টি ফলাফল' : 'results'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteHistory(h.id)}
                  className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {history.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {t.common.noData}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
