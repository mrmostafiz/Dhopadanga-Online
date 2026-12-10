import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Clock,
  FileScan,
  HardDrive,
  LayoutDashboard,
  ListFilter,
  LogOut,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AuditLogsView,
  OfflineStatusView,
  ProfileView,
  SettingsView,
  UserManagementView,
} from './components/AdminAndSystemViews.tsx';
import { BookmarksAndHistory } from './components/BookmarksAndHistory.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DataAndOcrView } from './components/DataAndOcrView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { VoterDetailModal } from './components/VoterDetailModal.tsx';
import { VoterSearchAndResults } from './components/VoterSearchAndResults.tsx';
import { useOnlineStatus } from './hooks/usePWA.ts';
import { TRANSLATIONS } from './i18n.ts';
import {
  apiFetch,
  getMemorySessionToken,
  setMemorySessionToken,
} from './lib/api.ts';
import { auth, logOutFirebase } from './lib/firebase.ts';
import { clearDecryptedMemoryCache } from './lib/offline-db.ts';
import {
  EMPTY_FILTERS,
  type AppLanguage,
  type AppPage,
  type AppTheme,
  type AuthUser,
  type BookmarkGroupItem,
  type BookmarkItem,
  type SearchFilters,
  type VoterRecord,
} from './types.ts';

export default function App() {
  const isOnline = useOnlineStatus();
  const [lang, setLang] = useState<AppLanguage>(() => {
    try {
      return window.localStorage.getItem('vlps_lang') === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });
  const [theme, setTheme] = useState<AppTheme>(() => {
    try {
      return window.localStorage.getItem('vlps_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [page, setPage] = useState<AppPage>('dashboard');
  const [filters, setFilters] = useState<SearchFilters>(EMPTY_FILTERS);
  const [maskOnScreen, setMaskOnScreen] = useState(() => {
    try {
      return window.localStorage.getItem('vlps_mask') === '1';
    } catch {
      return false;
    }
  });
  const [selectedVoter, setSelectedVoter] = useState<VoterRecord | null>(null);
  const [modalVoter, setModalVoter] = useState<VoterRecord | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [groups, setGroups] = useState<BookmarkGroupItem[]>([]);
  const [dataRevision, setDataRevision] = useState(0);

  const t = TRANSLATIONS[lang];

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('vlps_theme', theme);
    } catch {
      // Ignore storage failures
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem('vlps_lang', lang);
    } catch {
      // Ignore storage failures
    }
  }, [lang]);

  useEffect(() => {
    try {
      window.localStorage.setItem('vlps_mask', maskOnScreen ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
  }, [maskOnScreen]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        await auth.authStateReady();
        if (auth.currentUser || getMemorySessionToken()) {
          const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
          if (active) setUser(res.user);
        }
      } catch {
        // Not signed in yet
      } finally {
        if (active) setCheckingAuth(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  const refreshBookmarks = async () => {
    if (!user || !isOnline) return;
    try {
      const [bRes, gRes] = await Promise.all([
        apiFetch<{ bookmarks: BookmarkItem[] }>('/api/bookmarks'),
        apiFetch<{ groups: BookmarkGroupItem[] }>('/api/bookmark-groups'),
      ]);
      setBookmarks(bRes.bookmarks);
      setGroups(gRes.groups);
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    if (user) {
      refreshBookmarks();
    }
  }, [user, isOnline]);

  const handleLogout = async () => {
    try {
      if (isOnline) {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      }
      await logOutFirebase().catch(() => {});
    } finally {
      clearDecryptedMemoryCache();
      setMemorySessionToken(null);
      setUser(null);
      setBookmarks([]);
      setGroups([]);
      setPage('dashboard');
      setSelectedVoter(null);
      setModalVoter(null);
    }
  };

  const bookmarkedVoterIds = new Set(bookmarks.map((b) => b.voterId));

  const handleToggleBookmark = async (voter: VoterRecord) => {
    try {
      const existing = bookmarks.find((b) => b.voterId === voter.id);
      if (existing) {
        await apiFetch(`/api/bookmarks/${existing.id}`, { method: 'DELETE' });
      } else {
        await apiFetch('/api/bookmarks', {
          method: 'POST',
          body: JSON.stringify({ voterId: voter.id, note: '' }),
        });
      }
      refreshBookmarks();
    } catch {
      // Ignore transient network errors on quick bookmark toggle
    }
  };

  const handleSaveBookmark = async (
    voterId: number,
    groupId: number | null,
    note: string
  ) => {
    await apiFetch('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify({ voterId, groupId, note }),
    });
    refreshBookmarks();
  };

  const handleOpenVoter = async (voter: VoterRecord) => {
    setSelectedVoter(voter);
    setModalVoter(voter);
    if (isOnline) {
      apiFetch<{ record: VoterRecord }>(`/api/voters/${voter.id}`)
        .then((res) => {
          setSelectedVoter(res.record);
          setModalVoter(res.record);
        })
        .catch(() => {});
    }
  };

  const handleRunHistoryFilters = (raw: Record<string, string>) => {
    setFilters({
      ...EMPTY_FILTERS,
      ...raw,
      matchMode: raw.matchMode === 'exact' ? 'exact' : 'partial',
    });
    setPage('results');
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-semibold text-blue-700 dark:text-blue-400">
          {t.common.loading}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        lang={lang}
        setLang={setLang}
        theme={theme}
        setTheme={setTheme}
        onAuthenticated={(u) => {
          setUser(u);
          setPage('dashboard');
        }}
      />
    );
  }

  const isAdmin = user.role === 'admin' || user.permissions.canManageUsers;
  const canOcr = isAdmin || user.permissions.canImportOcr;

  const navItems: Array<{
    id: AppPage;
    label: string;
    icon: React.FC<{ className?: string }>;
    visible: boolean;
  }> = [
    { id: 'dashboard', label: t.nav.dashboard, icon: LayoutDashboard, visible: true },
    { id: 'search', label: t.nav.search, icon: Search, visible: true },
    { id: 'results', label: t.nav.results, icon: ListFilter, visible: true },
    { id: 'bookmarks', label: t.nav.bookmarks, icon: Bookmark, visible: true },
    { id: 'history', label: t.nav.history, icon: Clock, visible: true },
    { id: 'data', label: t.nav.data, icon: FileScan, visible: canOcr },
    { id: 'users', label: t.nav.users, icon: Users, visible: isAdmin },
    { id: 'audit', label: t.nav.audit, icon: ShieldAlert, visible: isAdmin },
    { id: 'offline', label: t.nav.offline, icon: HardDrive, visible: true },
    { id: 'profile', label: t.nav.profile, icon: UserIcon, visible: true },
    { id: 'settings', label: t.nav.settings, icon: Settings, visible: true },
  ];

  const mobileNavItems = navItems.filter((i) =>
    ['dashboard', 'search', 'bookmarks', 'data', 'offline'].includes(i.id) &&
    i.visible
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-sm font-bold tracking-tight truncate">
            {t.appShort}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setPage(item.id)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
              {user.displayName}
            </span>
            <span className="text-slate-500 capitalize">{user.role}</span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t.auth.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar (3-zone contract) */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-6 py-3 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex lg:hidden h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
              {t.appName}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPage('offline')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                isOnline
                  ? 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
                  : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isOnline ? t.common.online : t.common.offline}
              </span>
            </button>

            <PWAInstallButton lang={lang} compact />

            <button
              type="button"
              onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              {lang === 'bn' ? 'EN' : 'বাংলা'}
            </button>

            <button
              type="button"
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              aria-label="Toggle theme"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              {theme === 'light' ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setPage('settings')}
              className="lg:hidden rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">
          {page === 'dashboard' && (
            <DashboardView
              key={dataRevision}
              lang={lang}
              user={user}
              isOnline={isOnline}
              onNavigate={setPage}
              onOpenVoter={handleOpenVoter}
            />
          )}

          {(page === 'search' || page === 'results') && (
            <VoterSearchAndResults
              lang={lang}
              user={user}
              isOnline={isOnline}
              dataRevision={dataRevision}
              mode={page}
              filters={filters}
              setFilters={setFilters}
              maskOnScreen={maskOnScreen}
              setMaskOnScreen={setMaskOnScreen}
              bookmarkedVoterIds={bookmarkedVoterIds}
              onToggleBookmark={handleToggleBookmark}
              onOpenVoter={handleOpenVoter}
              onNavigate={setPage}
            />
          )}

          {page === 'detail' && selectedVoter && (
            <VoterDetailModal
              lang={lang}
              user={user}
              voter={selectedVoter}
              isBookmarked={bookmarkedVoterIds.has(selectedVoter.id)}
              groups={groups}
              onClose={() => setPage('results')}
              onUpdated={(u) => {
                setSelectedVoter(u);
                setDataRevision((r) => r + 1);
              }}
              onSaveBookmark={handleSaveBookmark}
              asPage
            />
          )}

          {(page === 'bookmarks' || page === 'history') && (
            <BookmarksAndHistory
              lang={lang}
              initialTab={page === 'history' ? 'history' : 'bookmarks'}
              bookmarks={bookmarks}
              groups={groups}
              onRefreshBookmarks={refreshBookmarks}
              onOpenVoter={handleOpenVoter}
              onRunHistoryFilters={handleRunHistoryFilters}
            />
          )}

          {page === 'data' && canOcr && (
            <DataAndOcrView
              lang={lang}
              user={user}
              onDataMutated={() => setDataRevision((r) => r + 1)}
            />
          )}

          {page === 'users' && isAdmin && (
            <UserManagementView lang={lang} currentUser={user} />
          )}

          {page === 'audit' && isAdmin && <AuditLogsView lang={lang} />}

          {page === 'profile' && <ProfileView lang={lang} user={user} />}

          {page === 'settings' && (
            <SettingsView
              lang={lang}
              setLang={setLang}
              theme={theme}
              setTheme={setTheme}
              maskOnScreen={maskOnScreen}
              setMaskOnScreen={setMaskOnScreen}
            />
          )}

          {page === 'offline' && (
            <OfflineStatusView lang={lang} user={user} isOnline={isOnline} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur flex items-center justify-around py-1.5 px-2 dark:border-slate-800 dark:bg-slate-900/95">
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              type="button"
              key={item.id}
              onClick={() => setPage(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                active
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-[68px]">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Voter Detail Sheet Modal */}
      {modalVoter && (
        <VoterDetailModal
          lang={lang}
          user={user}
          voter={modalVoter}
          isBookmarked={bookmarkedVoterIds.has(modalVoter.id)}
          groups={groups}
          onClose={() => setModalVoter(null)}
          onUpdated={(u) => {
            setModalVoter(u);
            setSelectedVoter(u);
            setDataRevision((r) => r + 1);
          }}
          onSaveBookmark={handleSaveBookmark}
        />
      )}
    </div>
  );
}
