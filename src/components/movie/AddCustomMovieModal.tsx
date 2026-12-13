import { Loader2, Plus, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { enrichMovieApi } from '../../lib/api/client';
import { type AppLanguage, COPY, translateGenreName } from '../../lib/i18n';
import type { MovieList, MovieSummary } from '../../types/movie';
import { StyledSelect } from '../common/StyledSelect';

interface AddCustomMovieModalProps {
  isOpen: boolean;
  lang?: AppLanguage;
  initialTitle?: string;
  lists?: MovieList[];
  activeListId?: string;
  onSelectList?: (listId: string) => void;
  onClose: () => void;
  onAddMovie: (movie: MovieSummary, targetListId?: string) => void;
}

const QUICK_GENRES = [
  'Action',
  'Drama',
  'Comedy',
  'Thriller',
  'Sci-Fi',
  'Mystery',
  'Crime',
  'Adventure',
  'Animation',
  'Romance',
];

export function AddCustomMovieModal({
  isOpen,
  lang = 'en',
  initialTitle = '',
  lists = [],
  activeListId = '',
  onSelectList,
  onClose,
  onAddMovie,
}: AddCustomMovieModalProps) {
  const t = COPY[lang];
  const [title, setTitle] = useState(initialTitle);
  const [year, setYear] = useState('');
  const [runtime, setRuntime] = useState('');
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [overview, setOverview] = useState('');
  const [targetListId, setTargetListId] = useState(activeListId);
  const [enriching, setEnriching] = useState(false);
  const [enrichedMatch, setEnrichedMatch] = useState<MovieSummary | null>(null);
  const [enrichNote, setEnrichNote] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTitle(initialTitle);
      setYear('');
      setRuntime('');
      setSelectedGenres([]);
      setOverview('');
      setTargetListId(activeListId);
      setEnrichedMatch(null);
      setEnrichNote(null);
    }
  }, [isOpen, initialTitle, activeListId]);

  if (!isOpen) return null;

  const toggleGenre = (g: string) => {
    setSelectedGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g].slice(0, 3)));
  };

  const handleAutoEnrich = async () => {
    const q = title.trim();
    if (!q || enriching) return;
    setEnriching(true);
    setEnrichNote(null);
    try {
      const yr = year.trim() ? Number(year.trim()) : null;
      const res = await enrichMovieApi(q, yr && Number.isFinite(yr) ? yr : null, lang);
      if (res.match) {
        setEnrichedMatch(res.match);
        setTitle(res.match.title);
        if (res.match.releaseYear) setYear(String(res.match.releaseYear));
        if (res.match.runtime) setRuntime(String(res.match.runtime));
        if (res.match.genres.length > 0) {
          setSelectedGenres(res.match.genres.slice(0, 3).map((g) => g.name));
        }
        if (res.match.overview) setOverview(res.match.overview);
        setEnrichNote(t.customModal.enrichOk);
      } else {
        setEnrichNote(t.customModal.enrichMiss);
      }
    } catch {
      setEnrichNote(t.customModal.enrichErr);
    } finally {
      setEnriching(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    const parsedYear = year.trim() ? Number(year.trim()) : null;
    const parsedRuntime = runtime.trim() ? Number(runtime.trim()) : null;

    if (enrichedMatch && enrichedMatch.title.toLowerCase() === cleanTitle.toLowerCase()) {
      onAddMovie(
        {
          ...enrichedMatch,
          releaseYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : enrichedMatch.releaseYear,
          runtime: parsedRuntime && Number.isFinite(parsedRuntime) ? parsedRuntime : enrichedMatch.runtime,
          overview: overview.trim() || enrichedMatch.overview,
          genres:
            selectedGenres.length > 0
              ? selectedGenres.map((name, i) => ({ id: i + 1, name }))
              : enrichedMatch.genres,
        },
        targetListId || undefined
      );
      onClose();
      return;
    }

    const customMovie: MovieSummary = {
      id: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tmdbId: null,
      imdbId: null,
      wikidataId: null,
      sourceProvider: 'custom',
      title: cleanTitle,
      originalTitle: cleanTitle,
      releaseDate: parsedYear && Number.isFinite(parsedYear) ? `${parsedYear}-01-01` : null,
      releaseYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
      overview:
        overview.trim() ||
        (lang === 'uz' ? "Foydalanuvchi tomonidan qo'shilgan film." : 'Added manually by user.'),
      runtime: parsedRuntime && Number.isFinite(parsedRuntime) ? parsedRuntime : null,
      genres: selectedGenres.map((name, i) => ({ id: i + 1, name })),
      posterPath: enrichedMatch?.posterPath || null,
      backdropPath: enrichedMatch?.backdropPath || null,
      originalLanguage: lang,
      ratings: enrichedMatch?.ratings || [],
      popularity: 50,
    };

    onAddMovie(customMovie, targetListId || undefined);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.customModal.title}
      className="fixed inset-0 z-(--z-modal) flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cp-surface w-full max-w-lg rounded-2xl p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">{t.customModal.title}</h2>
            <p className="text-xs text-[var(--text-secondary)]">{t.customModal.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="custom-title" className="block text-xs font-medium text-[var(--text-primary)]">
              {t.customModal.movieTitle}
            </label>
            <div className="flex gap-2">
              <input
                id="custom-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.customModal.placeholder}
                className="h-11 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAutoEnrich}
                disabled={!title.trim() || enriching}
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40 whitespace-nowrap"
              >
                {enriching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                ) : (
                  <Search className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                <span>{t.customModal.autoFill}</span>
              </button>
            </div>
            {enrichNote && <p className="text-xs text-[var(--accent)]">{enrichNote}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="custom-year" className="block text-xs font-medium text-[var(--text-primary)]">
                {t.customModal.year}
              </label>
              <input
                id="custom-year"
                type="number"
                min={1895}
                max={2030}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="2024"
                className="font-mono-num h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="custom-runtime" className="block text-xs font-medium text-[var(--text-primary)]">
                {t.customModal.runtime}
              </label>
              <input
                id="custom-runtime"
                type="number"
                min={1}
                max={500}
                value={runtime}
                onChange={(e) => setRuntime(e.target.value)}
                placeholder="120"
                className="font-mono-num h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-[var(--text-primary)]">{t.customModal.genres}</span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_GENRES.map((g) => {
                const active = selectedGenres.includes(g);
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => toggleGenre(g)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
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

          <div className="space-y-1.5">
            <label htmlFor="custom-overview" className="block text-xs font-medium text-[var(--text-primary)]">
              {t.customModal.overview}
            </label>
            <textarea
              id="custom-overview"
              rows={2}
              value={overview}
              onChange={(e) => setOverview(e.target.value)}
              placeholder={t.customModal.overviewPlaceholder}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {lists.length > 1 && (
            <div className="space-y-1.5">
              <label htmlFor="custom-list-target" className="block text-xs font-medium text-[var(--text-primary)]">
                {t.customModal.targetList}
              </label>
              <StyledSelect
                id="custom-list-target"
                value={targetListId}
                onChange={(e) => {
                  setTargetListId(e.target.value);
                  onSelectList?.(e.target.value);
                }}
                className="h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)]"
              >
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.items.length})
                  </option>
                ))}
              </StyledSelect>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] px-4 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={!title.trim()}
              className="cp-accent-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-5 text-xs font-semibold disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              <span>{t.customModal.submit}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
