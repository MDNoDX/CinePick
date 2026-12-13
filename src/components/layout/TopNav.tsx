import {
  Check,
  Globe,
  Home,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Search,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { AppView } from '../../hooks/useCinePickStore';
import { getAutoAvatarStyle } from '../../lib/assets';
import { type AppLanguage, COPY } from '../../lib/i18n';
import type { MovieList, ThemeMode, UserProfile } from '../../types/movie';
import { StyledSelect } from '../common/StyledSelect';

interface TopNavProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  selectionCount: number;
  lists: MovieList[];
  activeListId: string;
  onSelectList: (listId: string) => void;
  lang: AppLanguage;
  languageSwitching?: boolean;
  onChangeLang: (lang: AppLanguage) => void;
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  fitView?: boolean;
  onToggleFitView?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  authUser: FirebaseUser | null;
  userProfile: UserProfile;
  onSignInGoogle: () => void;
}

export function TopNav({
  activeView,
  onNavigate,
  selectionCount,
  lists,
  activeListId,
  onSelectList,
  lang,
  languageSwitching = false,
  onChangeLang,
  theme,
  onChangeTheme,
  fitView = false,
  onToggleFitView,
  isFullscreen = false,
  onToggleFullscreen,
  authUser,
  userProfile,
  onSignInGoogle,
}: TopNavProps) {
  const t = COPY[lang];

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'home', label: t.nav.home },
    { id: 'search', label: t.nav.search },
    { id: 'duel', label: t.nav.duel },
    { id: 'assistant', label: t.nav.assistant },
    { id: 'profile', label: t.nav.profile },
  ];

  const cycleTheme = () => {
    const order: ThemeMode[] = ['dark', 'light', 'system'];
    const idx = order.indexOf(theme);
    onChangeTheme(order[(idx + 1) % order.length]);
  };

  const displayName =
    [userProfile.firstName, userProfile.lastName].filter(Boolean).join(' ').trim() ||
    userProfile.username ||
    authUser?.displayName ||
    t.nav.profile;
  const avatarSrc = userProfile.avatarUrl || authUser?.photoURL || '';
  const autoAvatar = getAutoAvatarStyle(displayName);

  return (
    <>
      <header className="cp-header-glass sticky top-0 z-40">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="font-display inline-flex min-h-[40px] items-center gap-2 text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-md px-1"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0 text-[var(--accent)]"
              fill="none"
            >
              <rect
                x="2.5"
                y="4"
                width="19"
                height="16"
                rx="4"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <path
                d="M10 8.8L15.6 12L10 15.2V8.8Z"
                fill="currentColor"
              />
              <circle cx="6.2" cy="8" r="0.9" fill="currentColor" opacity="0.65" />
              <circle cx="6.2" cy="16" r="0.9" fill="currentColor" opacity="0.65" />
            </svg>
            <span>
              Cine<span className="text-[var(--accent)]">Pick</span>
            </span>
          </button>

          {/* Desktop 5-item Navigation */}
          <nav
            className="hidden md:flex items-center gap-6"
            aria-label={lang === 'uz' ? 'Asosiy navigatsiya' : 'Primary navigation'}
          >
            {navItems.map((link) => {
              const isActive = activeView === link.id;
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onNavigate(link.id)}
                  className={`relative inline-flex min-h-[40px] items-center px-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-sm ${
                    isActive
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{link.label}</span>
                  {link.id === 'duel' && selectionCount > 0 && (
                    <span className="font-mono-num ml-1.5 text-[11px] font-semibold text-[var(--accent)]">
                      ({selectionCount})
                    </span>
                  )}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 left-0 right-0 h-0.5 bg-[var(--accent)] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Controls: Active List Switch + Fit View + Theme + Globe Language Dropdown + Auth/Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {lists.length > 0 && (
              <StyledSelect
                aria-label={t.common.activeListLabel}
                value={activeListId}
                onChange={(e) => onSelectList(e.target.value)}
                wrapperClassName="hidden lg:inline-flex"
                className="h-10 max-w-[175px] cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none truncate transition-colors"
              >
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.items.length})
                  </option>
                ))}
              </StyledSelect>
            )}

            {(onToggleFullscreen || onToggleFitView) && (
              <button
                type="button"
                onClick={onToggleFullscreen || onToggleFitView}
                title={
                  lang === 'uz'
                    ? isFullscreen || fitView
                      ? "To'liq ekrandan chiqish (F)"
                      : "Butun ekranni qoplash (F)"
                    : isFullscreen || fitView
                    ? "Exit Fullscreen (F)"
                    : "Enter Fullscreen (F)"
                }
                aria-label="Toggle Fullscreen"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                  isFullscreen || fitView
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] shadow-sm'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isFullscreen || fitView ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              onClick={cycleTheme}
              title={`${t.profile.themeTitle}: ${t.theme[theme]}`}
              aria-label={`${t.profile.themeTitle}: ${t.theme[theme]}`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors"
            >
              {theme === 'dark' ? (
                <Moon className="h-4 w-4 text-[var(--accent)]" />
              ) : theme === 'light' ? (
                <Sun className="h-4 w-4 text-[var(--accent)]" />
              ) : (
                <Monitor className="h-4 w-4 text-[var(--accent)]" />
              )}
            </button>

            {/* Globe Icon One-Click Language Toggle */}
            <button
              type="button"
              disabled={languageSwitching}
              onClick={() => onChangeLang(lang === 'uz' ? 'en' : 'uz')}
              title={lang === 'uz' ? "Switch to English" : "O'zbek tiliga o'tish"}
              aria-label={t.langToggle.label}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {languageSwitching ? (
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              ) : (
                <Globe className="h-4 w-4 text-[var(--accent)]" />
              )}
              <span className="uppercase font-semibold">{lang}</span>
            </button>

            {authUser ? (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                aria-label={displayName}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-1.5 pr-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors max-w-[140px]"
              >
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <span
                    style={{
                      backgroundImage: autoAvatar.backgroundImage,
                      color: autoAvatar.color,
                    }}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold shadow-xs"
                  >
                    {autoAvatar.initial}
                  </span>
                )}
                <span className="hidden sm:inline truncate">{displayName}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignInGoogle}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
              >
                <User className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.common.signInGoogle}</span>
                <span className="sm:hidden">Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile 5-Item Bottom Navigation */}
      <nav
        aria-label={lang === 'uz' ? 'Mobil navigatsiya' : 'Mobile navigation'}
        className="cp-mobile-glass md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              activeView === 'home' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <Home className="h-4 w-4" />
            <span className="truncate max-w-[68px]">{t.nav.home}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('search')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              activeView === 'search' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <Search className="h-4 w-4" />
            <span className="truncate max-w-[68px]">{t.nav.search}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('duel')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              activeView === 'duel' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <Layers className="h-4 w-4" />
            <span className="truncate max-w-[68px]">
              {t.nav.duel}
              {selectionCount > 0 ? ` (${selectionCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              activeView === 'assistant' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span className="truncate max-w-[68px]">{t.nav.assistant}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              activeView === 'profile' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
          >
            <User className="h-4 w-4" />
            <span className="truncate max-w-[68px]">{t.nav.profile}</span>
          </button>
        </div>
      </nav>
    </>
  );
}
