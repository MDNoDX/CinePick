import {
  Bookmark,
  Check,
  CheckCircle2,
  Crop,
  Database,
  Download,
  Edit3,
  Globe,
  History,
  Info,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Star,
  Sun,
  Trash2,
  Trophy,
  Upload,
  XCircle,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clearServerCache } from '../../lib/api/client';
import { getAutoAvatarStyle, getPrimaryRating, getRottenTomatoesRating, getMetacriticRating } from '../../lib/assets';
import { ImdbBadge, RottenTomatoesCriticsBadge, MetascoreBadge } from '../common/StudioRatingBadges';
import { type AppLanguage, COPY, translateGenreName } from '../../lib/i18n';
import {
  DEFAULT_WEIGHTS,
  exportPersistedBackupJson,
  parseAndMigrateBackupJson,
  type PersistedState,
} from '../../lib/storage/persistence';
import type {
  DuelHistoryRecord,
  MovieSummary,
  MovieUserState,
  ScoringWeights,
  SystemHealthResponse,
  ThemeMode,
  UserPreferences,
  UserProfile,
  WatchStatus,
} from '../../types/movie';
import { DecimalRating10 } from '../common/DecimalRating10';
import { ImdbRatingModal } from '../common/ImdbRatingModal';
import { StyledSelect } from '../common/StyledSelect';
import { MovieArtwork } from '../movie/MovieArtwork';

interface ProfileViewProps {
  lang: AppLanguage;
  theme: ThemeMode;
  authUser: FirebaseUser | null;
  cloudSyncing: boolean;
  userProfile: UserProfile;
  movieUserStates: Record<string, MovieUserState>;
  duelHistory: DuelHistoryRecord[];
  health: SystemHealthResponse | null;
  reduceMotion: 'system' | 'on' | 'off';
  preferences: UserPreferences;
  weights: ScoringWeights;
  fullState: PersistedState;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onUpdateProfile: (
    patch: Partial<Pick<UserProfile, 'username' | 'firstName' | 'lastName' | 'avatarUrl' | 'bio'>>
  ) => Promise<UserProfile>;
  onOpenDetails: (movieId: string) => void;
  onRateDecimal: (movie: MovieSummary, rating: number | null) => void;
  onSetWatchStatus: (movie: MovieSummary, status: WatchStatus) => void;
  onRefreshHealth: () => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeLanguage: (lang: AppLanguage) => void;
  onChangeReduceMotion: (mode: 'system' | 'on' | 'off') => void;
  onUpdatePreferences: (updater: (prev: UserPreferences) => UserPreferences) => void;
  onUpdateWeights: (weights: ScoringWeights) => void;
  onImportBackup: (state: PersistedState) => Promise<void>;
  onResetStorage: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning') => void;
}

type ProfileTab = 'overview' | 'ratings' | 'shelves' | 'duels' | 'settings' | 'backup';

const GENRE_CHOICES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Fantasy',
  'History',
  'Horror',
  'Mystery',
  'Romance',
  'Science Fiction',
  'Thriller',
];

const ATMOSPHERE_CHOICES: Array<{ id: string; en: string; uz: string }> = [
  { id: 'Qorongʻi va jiddiy', en: 'Dark & serious', uz: 'Qorongʻi va jiddiy' },
  { id: 'Dinamik va shiddatli', en: 'Fast & intense', uz: 'Dinamik va shiddatli' },
  { id: 'Falsafiy va chuqur', en: 'Philosophical & deep', uz: 'Falsafiy va chuqur' },
  { id: 'Sirli va detektiv', en: 'Mysterious & investigative', uz: 'Sirli va detektiv' },
  { id: 'Yengil va koʻngilochar', en: 'Light & entertaining', uz: 'Yengil va koʻngilochar' },
  { id: 'Ilmiy va epik', en: 'Sci-fi & epic', uz: 'Ilmiy va epik' },
];

const DECADE_CHOICES = ['1970s', '1980s', '1990s', '2000s', '2010s', '2020s'];

export function ProfileView({
  lang,
  theme,
  authUser,
  cloudSyncing,
  userProfile,
  movieUserStates,
  duelHistory,
  health,
  reduceMotion,
  preferences,
  weights,
  fullState,
  onSignInGoogle,
  onSignOut,
  onUpdateProfile,
  onOpenDetails,
  onRateDecimal,
  onRefreshHealth,
  onChangeTheme,
  onChangeLanguage,
  onChangeReduceMotion,
  onUpdatePreferences,
  onUpdateWeights,
  onImportBackup,
  onResetStorage,
  onToast,
}: ProfileViewProps) {
  const t = COPY[lang];
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [editingProfile, setEditingProfile] = useState(false);

  const [firstName, setFirstName] = useState(userProfile.firstName);
  const [lastName, setLastName] = useState(userProfile.lastName);
  const [username, setUsername] = useState(userProfile.username);
  const [bio, setBio] = useState(userProfile.bio);
  const [avatarDraft, setAvatarDraft] = useState(userProfile.avatarUrl);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Avatar square crop state
  const [rawCropImage, setRawCropImage] = useState<string | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);

  // Ratings sort & filter
  const [ratingSort, setRatingSort] = useState<'score_desc' | 'recent' | 'title'>('score_desc');
  const [ratingFilter, setRatingFilter] = useState('');
  const [editingRatingId, setEditingRatingId] = useState<string | null>(null);
  const [shelfRatingTarget, setShelfRatingTarget] = useState<{
    movie: MovieSummary;
    rating: number | null;
  } | null>(null);
  const [highlightedMovieId, setHighlightedMovieId] = useState<string | null>(null);
  const ratingRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingScrollMovieIdRef = useRef<string | null>(null);
  const systemPrefersReduced = useReducedMotion();
  const shouldReduceMotion =
    reduceMotion === 'on' || (reduceMotion === 'system' && Boolean(systemPrefersReduced));

  // Backup state
  const [confirmReset, setConfirmReset] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const allStates = Object.values(movieUserStates);
  const ratedItems = useMemo(() => {
    const filtered = allStates.filter(
      (st) =>
        typeof st.personalRating === 'number' &&
        (!ratingFilter.trim() ||
          st.movieSnapshot.title.toLowerCase().includes(ratingFilter.trim().toLowerCase()))
    );
    return filtered.sort((a, b) => {
      if (ratingSort === 'score_desc') return (b.personalRating ?? 0) - (a.personalRating ?? 0);
      if (ratingSort === 'title') return a.movieSnapshot.title.localeCompare(b.movieSnapshot.title);
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [allStates, ratingFilter, ratingSort]);

  useEffect(() => {
    const targetId = pendingScrollMovieIdRef.current;
    if (!targetId || typeof window === 'undefined') return;
    pendingScrollMovieIdRef.current = null;

    const el = ratingRowRefs.current.get(targetId);
    if (!el) return;

    setHighlightedMovieId(targetId);
    const highlightTimer = window.setTimeout(() => {
      setHighlightedMovieId((curr) => (curr === targetId ? null : curr));
    }, 1800);

    let docTop = 0;
    let cur: HTMLElement | null = el;
    while (cur) {
      docTop += cur.offsetTop;
      cur = cur.offsetParent as HTMLElement | null;
    }

    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const targetScrollY = Math.min(maxScroll, Math.max(0, docTop - window.innerHeight * 0.34));
    const startScrollY = window.scrollY;

    if (shouldReduceMotion || Math.abs(targetScrollY - startScrollY) < 10) {
      window.scrollTo({ top: targetScrollY, behavior: 'auto' });
      return () => window.clearTimeout(highlightTimer);
    }

    let rafId = 0;
    let cancelled = false;
    const cancelOnUserScroll = () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
    window.addEventListener('wheel', cancelOnUserScroll, { passive: true, once: true });
    window.addEventListener('touchstart', cancelOnUserScroll, { passive: true, once: true });

    const duration = 640;
    const startTime = performance.now();
    const step = (now: number) => {
      if (cancelled) return;
      const elapsed = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      window.scrollTo(0, startScrollY + (targetScrollY - startScrollY) * eased);
      if (elapsed < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };
    rafId = window.requestAnimationFrame(step);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(highlightTimer);
      window.removeEventListener('wheel', cancelOnUserScroll);
      window.removeEventListener('touchstart', cancelOnUserScroll);
    };
  }, [ratedItems, shouldReduceMotion]);

  const watchlistEntries = useMemo(() => {
    const map = new Map<string, { movie: MovieSummary; listNames: string[] }>();
    for (const list of fullState.lists) {
      for (const item of list.items) {
        const existing = map.get(item.movieId);
        if (existing) {
          if (!existing.listNames.includes(list.name)) {
            existing.listNames.push(list.name);
          }
        } else {
          map.set(item.movieId, { movie: item.movie, listNames: [list.name] });
        }
      }
    }
    return Array.from(map.values());
  }, [fullState.lists]);

  const displayName =
    [userProfile.firstName, userProfile.lastName].filter(Boolean).join(' ').trim() ||
    authUser?.displayName ||
    userProfile.username ||
    (lang === 'uz' ? 'Kino ixlosmandi' : 'Cinema Enthusiast');
  const effectiveAvatar = userProfile.avatarUrl || authUser?.photoURL || '';
  const autoAvatar = getAutoAvatarStyle(displayName || userProfile.username || 'CinePick');
  const draftDisplayName =
    [firstName, lastName].filter(Boolean).join(' ').trim() || username.trim() || displayName;
  const draftAutoAvatar = getAutoAvatarStyle(draftDisplayName || 'CinePick');

  const startEditProfile = () => {
    setFirstName(userProfile.firstName);
    setLastName(userProfile.lastName);
    setUsername(userProfile.username);
    setBio(userProfile.bio);
    setAvatarDraft(userProfile.avatarUrl);
    setProfileError(null);
    setEditingProfile(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    try {
      await onUpdateProfile({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        username: username.trim().replace(/^@+/, ''),
        bio: bio.trim(),
        avatarUrl: avatarDraft,
      });
      setEditingProfile(false);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCropZoom(1);
        setRawCropImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const applySquareCrop = () => {
    if (!rawCropImage) return;
    const img = new Image();
    img.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const minDim = Math.min(img.width, img.height);
      const cropSide = minDim / cropZoom;
      const sx = (img.width - cropSide) / 2;
      const sy = (img.height - cropSide) / 2;
      ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/webp', 0.85);
      setAvatarDraft(dataUrl);
      setRawCropImage(null);
    };
    img.src = rawCropImage;
  };

  const handleExportBackup = () => {
    try {
      const json = exportPersistedBackupJson(fullState);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cinepick-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(
        lang === 'uz' ? 'Zaxira fayli yuklab olindi' : 'JSON backup downloaded',
        'success'
      );
    } catch {
      onToast('Export failed', 'warning');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parseAndMigrateBackupJson(text);
      await onImportBackup(restored);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid JSON backup', 'warning');
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const res = await clearServerCache();
      onToast(res.message, 'success');
      onRefreshHealth();
    } catch {
      onToast('Cache flush failed', 'warning');
    } finally {
      setClearingCache(false);
    }
  };

  const toggleItem = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  return (
    <div className="space-y-6 pb-20">
      {/* Identity & Account Header */}
      <section className="cp-surface cp-hero-glow rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4 min-w-0">
            {effectiveAvatar ? (
              <img
                src={effectiveAvatar}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-16 w-16 rounded-full border border-[var(--border-subtle)] object-cover shrink-0 shadow-md"
              />
            ) : (
              <div
                aria-hidden="true"
                style={{ backgroundImage: autoAvatar.backgroundImage, color: autoAvatar.color }}
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-white/15 font-display text-2xl font-bold shadow-md select-none"
              >
                {autoAvatar.initial}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold text-[var(--text-primary)] sm:text-2xl truncate">
                  {displayName}
                </h1>
                {userProfile.username && (
                  <span className="font-mono-num text-xs text-[var(--accent)]">
                    @{userProfile.username}
                  </span>
                )}
              </div>
              {userProfile.bio && (
                <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{userProfile.bio}</p>
              )}
              <p className="text-[11px] text-[var(--text-muted)]">
                {authUser
                  ? cloudSyncing
                    ? t.common.loading
                    : `${t.common.syncedCloud} · ${authUser.email || ''}`
                  : t.common.guestMode}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={startEditProfile}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Edit3 className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>{t.profile.editProfile}</span>
            </button>

            {authUser ? (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--danger)]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.common.signOut}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignInGoogle}
                className="cp-accent-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{t.common.signInGoogle}</span>
              </button>
            )}
          </div>
        </div>

        {!authUser && (
          <div className="cp-inset rounded-xl px-4 py-3 text-xs text-[var(--text-secondary)]">
            {t.profile.guestCloudCallout}
          </div>
        )}

        {/* Quick Stats Strip */}
        <div className="grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-4">
          {[
            { label: lang === 'uz' ? "Ro'yxatlar" : 'Watchlists', value: fullState.lists.length },
            { label: t.common.planned, value: watchlistEntries.length },
            { label: lang === 'uz' ? 'Baholangan' : 'Rated', value: ratedItems.length },
            { label: t.profile.tabs.duels, value: duelHistory.length },
          ].map((stat) => (
            <div key={stat.label} className="cp-inset rounded-xl px-3.5 py-2.5">
              <p className="font-mono-num text-lg font-bold text-[var(--accent)]">{stat.value}</p>
              <p className="text-[11px] text-[var(--text-muted)]">{stat.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Inline Profile Editor + Avatar Cropper */}
      {editingProfile && (
        <section className="cp-surface rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
              {t.profile.editProfile}
            </h2>
            <button
              type="button"
              onClick={() => setEditingProfile(false)}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {t.common.close}
            </button>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="flex flex-wrap items-center gap-4">
              {avatarDraft ? (
                <img
                  src={avatarDraft}
                  alt="Avatar preview"
                  className="h-16 w-16 rounded-full border border-[var(--border-subtle)] object-cover shadow-md"
                />
              ) : (
                <div
                  aria-hidden="true"
                  style={{ backgroundImage: draftAutoAvatar.backgroundImage, color: draftAutoAvatar.color }}
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-white/15 font-display text-2xl font-bold shadow-md select-none"
                >
                  {draftAutoAvatar.initial}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={avatarFileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarFileSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => avatarFileInputRef.current?.click()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <Upload className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span>{t.profile.uploadAvatar}</span>
                  </button>

                  {avatarDraft && (
                    <button
                      type="button"
                      onClick={() => setAvatarDraft('')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>{t.profile.useAutoAvatar}</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">{t.profile.autoAvatarHint}</p>
              </div>
            </div>

            {rawCropImage && (
              <div className="cp-inset rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Crop className="h-4 w-4 text-[var(--accent)]" />
                  <span>{lang === 'uz' ? 'Kvadrat rasm qirqish' : 'Square Avatar Crop'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="h-28 w-28 overflow-hidden rounded-xl border border-[var(--accent)] bg-black">
                    <img
                      src={rawCropImage}
                      alt={lang === 'uz' ? 'Qirqish namoyishi' : 'Crop preview'}
                      style={{ transform: `scale(${cropZoom})` }}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="space-y-2 flex-1 min-w-[180px]">
                    <input
                      type="range"
                      min={1}
                      max={2.4}
                      step={0.05}
                      value={cropZoom}
                      onChange={(e) => setCropZoom(Number(e.target.value))}
                      className="w-full accent-[var(--accent)]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={applySquareCrop}
                        className="cp-accent-btn rounded-lg px-3 py-1.5 text-xs font-semibold"
                      >
                        <Check className="inline h-3.5 w-3.5 mr-1" />
                        {lang === 'uz' ? 'Qirqishni qo‘llash' : 'Apply Crop'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRawCropImage(null)}
                        className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                      >
                        {t.common.cancel}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.firstName}</label>
                <input
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.lastName}</label>
                <input
                  type="text"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.username}</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="cinephile"
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.bio}</label>
              <textarea
                rows={2}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {profileError && <p className="text-xs font-medium text-[var(--danger)]">{profileError}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="min-h-[38px] rounded-xl border border-[var(--border-subtle)] px-4 text-xs text-[var(--text-secondary)]"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="cp-accent-btn min-h-[38px] rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
              >
                {t.profile.saveProfile}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Profile Section Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-3">
        {(
          [
            ['overview', t.profile.tabs.overview],
            ['ratings', `${t.profile.tabs.ratings} (${ratedItems.length})`],
            ['shelves', `${t.profile.tabs.shelves} (${ratedItems.length + watchlistEntries.length})`],
            ['duels', `${t.profile.tabs.duels} (${duelHistory.length})`],
            ['settings', t.profile.tabs.settings],
            ['backup', t.profile.tabs.backup],
          ] as Array<[ProfileTab, string]>
        ).map(([tabId, label]) => {
          const active = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'cp-accent-btn'
                  : 'cp-surface text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Overview */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="cp-surface rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                {t.profile.tabs.ratings}
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('ratings')}
                className="text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                {t.common.moreInfo}
              </button>
            </div>
            {ratedItems.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">{t.profile.noRatingsYet}</p>
            ) : (
              <div className="space-y-2">
                {ratedItems.slice(0, 5).map((st) => (
                  <button
                    key={st.movieId}
                    type="button"
                    onClick={() => onOpenDetails(st.movieId)}
                    className="cp-inset flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-left text-xs hover:border-[var(--accent)]"
                  >
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {st.movieSnapshot.title}
                      {st.movieSnapshot.releaseYear ? ` (${st.movieSnapshot.releaseYear})` : ''}
                    </span>
                    <span className="font-mono-num shrink-0 font-bold text-[var(--accent)]">
                      {st.personalRating?.toFixed(1)}/10
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="cp-surface rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                {t.profile.tabs.duels}
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('duels')}
                className="text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                {t.common.moreInfo}
              </button>
            </div>
            {duelHistory.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">{t.profile.noDuelsYet}</p>
            ) : (
              <div className="space-y-2">
                {duelHistory.slice(0, 5).map((d) => (
                  <div
                    key={d.id}
                    className="cp-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--text-primary)]">{d.listName}</p>
                      <p className="truncate text-[var(--text-secondary)]">
                        {d.winnerTitle ||
                          (lang === 'uz'
                            ? `${d.rankedIds.length} ta saralangan`
                            : `${d.rankedIds.length} ranked`)}
                      </p>
                    </div>
                    <Trophy className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Rating History */}
      {activeTab === 'ratings' && (
        <section className="cp-surface rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={ratingFilter}
              onChange={(e) => setRatingFilter(e.target.value)}
              placeholder={t.search.placeholder}
              className="h-9 w-full sm:w-64 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <StyledSelect
              value={ratingSort}
              onChange={(e) => setRatingSort(e.target.value as typeof ratingSort)}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="score_desc">{t.discover.sortRating}</option>
              <option value="recent">{t.discover.sortNewest}</option>
              <option value="title">A–Z</option>
            </StyledSelect>
          </div>

          {ratedItems.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-6 text-center">{t.profile.noRatingsYet}</p>
          ) : (
            <LayoutGroup>
              <div className="space-y-2.5">
                {ratedItems.map((st) => {
                  const isOpen = editingRatingId === st.movieId;
                  const isHighlighted = highlightedMovieId === st.movieId;
                  return (
                    <motion.div
                      key={st.movieId}
                      layout="position"
                      transition={{
                        duration: shouldReduceMotion ? 0 : 0.62,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      ref={(node) => {
                        if (node) ratingRowRefs.current.set(st.movieId, node);
                        else ratingRowRefs.current.delete(st.movieId);
                      }}
                      className={`cp-inset rounded-xl p-3 space-y-2.5 transition-shadow ${
                        isHighlighted
                          ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]/35'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenDetails(st.movieId)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <div className="w-11 shrink-0 overflow-hidden rounded bg-[var(--bg-surface)]">
                            <MovieArtwork
                              src={st.movieSnapshot.posterPath}
                              imdbId={st.movieSnapshot.imdbId}
                              alt={st.movieSnapshot.title}
                              variant="poster"
                              compact={true}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]">
                              {st.movieSnapshot.title}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              {st.movieSnapshot.releaseYear || ''} ·{' '}
                              {new Date(st.updatedAt).toLocaleDateString()}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                          {(() => {
                            const imdbR = getPrimaryRating(st.movieSnapshot);
                            const rtR = getRottenTomatoesRating(st.movieSnapshot);
                            const mR = getMetacriticRating(st.movieSnapshot);
                            return (
                              <div className="hidden sm:flex items-center gap-1.5">
                                {imdbR?.value != null && (
                                  <ImdbBadge score={imdbR.value} lang={lang} />
                                )}
                                {rtR?.value != null && (
                                  <RottenTomatoesCriticsBadge
                                    score={rtR.value}
                                    isCertified={Boolean(rtR.breakdown?.certified)}
                                  />
                                )}
                                {mR?.value != null && (
                                  <MetascoreBadge score={mR.value} />
                                )}
                              </div>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => setEditingRatingId(isOpen ? null : st.movieId)}
                            className="font-mono-num inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent)]"
                          >
                            <Star className="h-3.5 w-3.5 fill-current" />
                            <span>{st.personalRating?.toFixed(1)}/10</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenDetails(st.movieId)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <DecimalRating10
                          value={st.personalRating}
                          requireSave={true}
                          onDraftCancel={() => setEditingRatingId(null)}
                          onChange={(val) => {
                            pendingScrollMovieIdRef.current = st.movieId;
                            setEditingRatingId(null);
                            onRateDecimal(st.movieSnapshot, val);
                          }}
                          lang={lang}
                          size="sm"
                        />
                      )}
                    </motion.div>
                  );
                })}
              </div>
            </LayoutGroup>
          )}
        </section>
      )}

      {/* TAB 3: Rated & Watchlist Shelves */}
      {activeTab === 'shelves' && (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Shelf 1: Rated */}
            <section className="cp-surface rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
                <span>{`${t.common.watched} (${ratedItems.length})`}</span>
              </div>
              {ratedItems.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">{t.profile.noShelvesYet}</p>
              ) : (
                <div className="space-y-2">
                  {ratedItems.map((st) => (
                    <div
                      key={st.movieId}
                      className="cp-inset flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenDetails(st.movieId)}
                        className="min-w-0 flex-1 truncate text-left font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                      >
                        {st.movieSnapshot.title}
                        {st.movieSnapshot.releaseYear ? ` (${st.movieSnapshot.releaseYear})` : ''}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setShelfRatingTarget({
                            movie: st.movieSnapshot,
                            rating: st.personalRating ?? null,
                          })
                        }
                        aria-label={t.common.rateOutOf10}
                        className="font-mono-num inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--accent)]"
                      >
                        <Star className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" />
                        <span>{st.personalRating?.toFixed(1)}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Shelf 2: In Watchlists */}
            <section className="cp-surface rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                <Bookmark className="h-4 w-4 text-[var(--accent)]" />
                <span>{`${t.common.planned} (${watchlistEntries.length})`}</span>
              </div>
              {watchlistEntries.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">{t.profile.noShelvesYet}</p>
              ) : (
                <div className="space-y-2">
                  {watchlistEntries.map((entry) => {
                    const score = movieUserStates[entry.movie.id]?.personalRating ?? null;
                    return (
                      <div
                        key={entry.movie.id}
                        className="cp-inset flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenDetails(entry.movie.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-medium text-[var(--text-primary)] hover:text-[var(--accent)]">
                            {entry.movie.title}
                            {entry.movie.releaseYear ? ` (${entry.movie.releaseYear})` : ''}
                          </p>
                          <p className="truncate text-[10px] text-[var(--text-muted)]">
                            {entry.listNames.join(', ')}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setShelfRatingTarget({
                              movie: entry.movie,
                              rating: score,
                            })
                          }
                          aria-label={t.common.rateOutOf10}
                          className={`font-mono-num inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                            typeof score === 'number'
                              ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                          }`}
                        >
                          <Star
                            className={`h-3 w-3 text-[var(--accent)] ${
                              typeof score === 'number' ? 'fill-[var(--accent)]' : ''
                            }`}
                          />
                          {typeof score === 'number' && <span>{score.toFixed(1)}</span>}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <ImdbRatingModal
            open={Boolean(shelfRatingTarget)}
            title={shelfRatingTarget?.movie.title || ''}
            releaseYear={shelfRatingTarget?.movie.releaseYear}
            initialRating={shelfRatingTarget?.rating ?? null}
            lang={lang}
            onClose={() => setShelfRatingTarget(null)}
            onCommit={(val) => {
              if (shelfRatingTarget) {
                onRateDecimal(shelfRatingTarget.movie, val);
              }
            }}
          />
        </>
      )}

      {/* TAB 4: Duel History */}
      {activeTab === 'duels' && (
        <section className="cp-surface rounded-2xl p-5 space-y-3">
          {duelHistory.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-6 text-center">{t.profile.noDuelsYet}</p>
          ) : (
            <div className="space-y-2.5">
              {duelHistory.map((d) => (
                <div
                  key={d.id}
                  className="cp-inset flex flex-col gap-2 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-[var(--accent)]" />
                      <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                        {d.listName}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {d.winnerTitle
                        ? lang === 'uz'
                          ? `G'olib: ${d.winnerTitle} · `
                          : `Winner: ${d.winnerTitle} · `
                        : ''}
                      {lang === 'uz'
                        ? `${d.rankedIds.length} ta saralangan · ${d.totalPicksDone} ta tanlov`
                        : `${d.rankedIds.length} ranked · ${d.totalPicksDone} picks`}
                    </p>
                  </div>
                  <span className="font-mono-num text-xs text-[var(--text-muted)]">
                    {new Date(d.completedAt || d.updatedAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 5: Settings & Taste */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          {/* Theme, Language, Motion */}
          <section className="cp-surface grid grid-cols-1 gap-5 rounded-2xl p-6 sm:grid-cols-3">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-[var(--text-primary)]">
                {t.profile.themeTitle}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'dark', label: t.theme.dark, Icon: Moon },
                    { id: 'light', label: t.theme.light, Icon: Sun },
                    { id: 'system', label: t.theme.system, Icon: Monitor },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChangeTheme(id)}
                    className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold ${
                      theme === id
                        ? 'cp-accent-btn border-transparent'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Globe className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>{t.profile.languageTitle}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { code: 'en', label: 'English' },
                    { code: 'uz', label: "O'zbekcha" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => onChangeLanguage(opt.code)}
                    className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold ${
                      lang === opt.code
                        ? 'cp-accent-btn border-transparent'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="pref-motion" className="block text-xs font-semibold text-[var(--text-primary)]">
                {t.profile.motionTitle}
              </label>
              <StyledSelect
                id="pref-motion"
                value={reduceMotion}
                onChange={(e) => onChangeReduceMotion(e.target.value as 'system' | 'on' | 'off')}
                className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="system">{t.profile.motionSystem}</option>
                <option value="on">{t.profile.motionOn}</option>
                <option value="off">{t.profile.motionOff}</option>
              </StyledSelect>
            </div>
          </section>

          {/* Taste Preferences */}
          <section className="cp-surface space-y-5 rounded-2xl p-6">
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              {t.profile.preferencesTitle}
            </h2>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.favoriteGenres}</p>
              <div className="flex flex-wrap gap-2">
                {GENRE_CHOICES.map((g) => {
                  const active = preferences.favoriteGenres.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        onUpdatePreferences((prev) => ({
                          ...prev,
                          favoriteGenres: toggleItem(prev.favoriteGenres, g),
                          dislikedGenres: prev.dislikedGenres.filter((x) => x !== g),
                        }))
                      }
                      className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-medium ${
                        active
                          ? 'cp-accent-btn'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {translateGenreName(g, lang)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">{t.profile.dislikedGenres}</p>
              <div className="flex flex-wrap gap-2">
                {GENRE_CHOICES.map((g) => {
                  const active = preferences.dislikedGenres.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        onUpdatePreferences((prev) => ({
                          ...prev,
                          dislikedGenres: toggleItem(prev.dislikedGenres, g),
                          favoriteGenres: prev.favoriteGenres.filter((x) => x !== g),
                        }))
                      }
                      className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-medium ${
                        active
                          ? 'border border-red-500/60 bg-red-500/15 text-[var(--danger)]'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {translateGenreName(g, lang)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  {lang === 'uz' ? 'Sevimli rejissyorlar' : 'Favorite Directors'}
                </label>
                <input
                  type="text"
                  value={preferences.favoriteDirectors.join(', ')}
                  onChange={(e) =>
                    onUpdatePreferences((prev) => ({
                      ...prev,
                      favoriteDirectors: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }))
                  }
                  placeholder="Christopher Nolan, Denis Villeneuve..."
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  {lang === 'uz' ? 'Sevimli aktyorlar' : 'Favorite Actors'}
                </label>
                <input
                  type="text"
                  value={preferences.favoriteActors.join(', ')}
                  onChange={(e) =>
                    onUpdatePreferences((prev) => ({
                      ...prev,
                      favoriteActors: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }))
                  }
                  placeholder="Cillian Murphy, Robert Pattinson..."
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {lang === 'uz' ? 'Afzal atmosfera' : 'Preferred Atmosphere'}
              </p>
              <div className="flex flex-wrap gap-2">
                {ATMOSPHERE_CHOICES.map((atm) => {
                  const active = preferences.preferredAtmosphere.includes(atm.id);
                  return (
                    <button
                      key={atm.id}
                      type="button"
                      onClick={() =>
                        onUpdatePreferences((prev) => ({
                          ...prev,
                          preferredAtmosphere: toggleItem(prev.preferredAtmosphere, atm.id),
                        }))
                      }
                      className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-medium ${
                        active
                          ? 'cp-accent-btn'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {lang === 'uz' ? atm.uz : atm.en}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {lang === 'uz' ? "O'n yilliklar" : 'Preferred Decades'}
              </p>
              <div className="flex flex-wrap gap-2">
                {DECADE_CHOICES.map((dec) => {
                  const active = preferences.preferredDecades.includes(dec);
                  return (
                    <button
                      key={dec}
                      type="button"
                      onClick={() =>
                        onUpdatePreferences((prev) => ({
                          ...prev,
                          preferredDecades: toggleItem(prev.preferredDecades, dec),
                        }))
                      }
                      className={`font-mono-num min-h-[32px] rounded-lg px-3 py-1 text-xs font-medium ${
                        active
                          ? 'cp-accent-btn'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {dec}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* AI Scoring Weights */}
          <section className="cp-surface space-y-4 rounded-2xl p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                  {t.profile.weightsTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onUpdateWeights(DEFAULT_WEIGHTS)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t.profile.weightsReset}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  ['genrePreference', lang === 'uz' ? 'Janr mosligi' : 'Genre Fit'],
                  ['moodMatch', lang === 'uz' ? 'Kayfiyat mosligi' : 'Mood Match'],
                  ['atmosphereAndPacing', lang === 'uz' ? 'Atmosfera va temp' : 'Atmosphere & Pacing'],
                  ['runtimeSuitability', lang === 'uz' ? 'Davomiylik' : 'Runtime Fit'],
                  ['verifiedRatingQuality', lang === 'uz' ? 'Reyting sifati' : 'Verified Ratings'],
                  ['castAndDirector', lang === 'uz' ? 'Aktyor va rejissyor' : 'Cast & Director'],
                  ['historyPreference', lang === 'uz' ? 'Tarix va baholar' : 'History & Ratings'],
                ] as Array<[keyof ScoringWeights, string]>
              ).map(([key, label]) => (
                <div key={key} className="cp-inset rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-primary)]">{label}</span>
                    <span className="font-mono-num font-bold text-[var(--accent)]">{weights[key]}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    value={weights[key]}
                    onChange={(e) => onUpdateWeights({ ...weights, [key]: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Connected Providers */}
          <section className="cp-surface space-y-4 rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                  {t.profile.providersTitle}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onRefreshHealth}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t.discover.refresh}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearCache}
                  disabled={clearingCache}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)]"
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>{t.profile.clearCacheBtn}</span>
                </button>
              </div>
            </div>

            {health && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {health.providers.map((p) => (
                  <div key={p.id} className="cp-inset rounded-xl p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        {p.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium ${
                          p.operational ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {p.operational ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        <span>
                          {p.operational
                            ? lang === 'uz'
                              ? 'Faol'
                              : 'Active'
                            : lang === 'uz'
                            ? 'Kutish'
                            : 'Standby'}
                        </span>
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">{p.note}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 6: Data & Backup */}
      {activeTab === 'backup' && (
        <section className="cp-surface rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                {t.profile.tabs.backup}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">{t.profile.importDropHint}</p>
            </div>
            <button
              type="button"
              onClick={handleExportBackup}
              className="cp-accent-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold"
            >
              <Download className="h-4 w-4" />
              <span>{t.profile.exportBtn}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Upload className="h-4 w-4 text-[var(--accent)]" />
              <span>{t.profile.importBtn}</span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-xs font-medium text-[var(--danger)]"
              >
                <Trash2 className="h-4 w-4" />
                <span>{t.profile.clearAllBtn}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await onResetStorage();
                    setConfirmReset(false);
                  }}
                  className="min-h-[40px] rounded-xl bg-red-600 px-4 text-xs font-semibold text-white"
                >
                  {t.profile.clearConfirmHint}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] px-3 text-xs text-[var(--text-secondary)]"
                >
                  {t.common.cancel}
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
