import { motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  Copy,
  Edit3,
  FolderPlus,
  History,
  Info,
  Play,
  Plus,
  RotateCcw,
  Search,
  Star,
  Swords,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { AppView, DuelStage } from '../../hooks/useCinePickStore';
import {
  type DuelMode,
  type DuelSessionState,
  getWorstCasePicksForCount,
} from '../../lib/duelRanking';
import {
  formatRatingStrip,
  formatRuntimeEn,
} from '../../lib/assets';
import {
  type AppLanguage,
  COPY,
  formatMediaTypeLocalized,
  getGenreLineLocalized,
  translateAwardSummary,
} from '../../lib/i18n';
import type { DuelHistoryRecord, MovieList, MovieSummary, MovieUserState, SelectionItem, WatchStatus } from '../../types/movie';
import { MovieArtwork } from '../movie/MovieArtwork';

interface DuelHubViewProps {
  lang: AppLanguage;
  lists: MovieList[];
  activeList: MovieList;
  selection: SelectionItem[];
  movieUserStates: Record<string, MovieUserState>;
  userRatingMap: Map<string, number>;
  activeDuelSession: { listId: string; state: DuelSessionState } | null;
  duelHistory: DuelHistoryRecord[];
  duelMode: DuelMode;
  onChangeDuelMode: (mode: DuelMode) => void;
  onSelectList: (listId: string) => void;
  onCreateList: (name: string) => string;
  onDuplicateList: (listId: string) => void;
  onRenameList: (listId: string, name: string) => void;
  onDeleteList: (listId: string) => void;
  onNavigate: (view: AppView) => void;
  onSetDuelStage: (stage: DuelStage) => void;
  onStartSession: () => void;
  onResetSession: () => void;
  onRemove: (movieId: string, listId?: string) => void;
  onClearAll: () => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onOpenDetails: (movieId: string) => void;
  onSetWatchStatus: (movie: MovieSummary, status: WatchStatus) => void;
  onOpenCustomAdd: (prefill?: string) => void;
}

export function DuelHubView({
  lang,
  lists,
  activeList,
  selection,
  movieUserStates,
  userRatingMap,
  activeDuelSession,
  duelHistory,
  duelMode,
  onChangeDuelMode,
  onSelectList,
  onCreateList,
  onDuplicateList,
  onRenameList,
  onDeleteList,
  onNavigate,
  onSetDuelStage,
  onStartSession,
  onResetSession,
  onRemove,
  onClearAll,
  onReorder,
  onOpenDetails,
  onOpenCustomAdd,
}: DuelHubViewProps) {
  const t = COPY[lang];
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(activeList.name);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const rankIndexMap = new Map(activeList.rankedIds.map((id, idx) => [id, idx + 1]));
  const hasRanking = activeList.rankedIds.length > 0;
  const hasResumableDuel =
    Boolean(activeDuelSession) &&
    activeDuelSession?.listId === activeList.id &&
    !activeDuelSession.state.completed &&
    activeDuelSession.state.totalPicksDone > 0;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newListName.trim();
    if (!clean) return;
    onCreateList(clean);
    setNewListName('');
    setCreatingList(false);
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = renameValue.trim();
    if (!clean) return;
    onRenameList(activeList.id, clean);
    setRenaming(false);
  };

  return (
    <div className="space-y-6 pb-20">
      {/* Lists Collection Strip */}
      <section className="cp-surface space-y-3 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[var(--accent)]">{t.mylist.eyebrow}</p>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {t.mylist.title} ({lists.length})
            </h2>
          </div>

          {!creatingList ? (
            <button
              type="button"
              onClick={() => setCreatingList(true)}
              className="cp-accent-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>{t.common.newList}</span>
            </button>
          ) : (
            <form onSubmit={handleCreateSubmit} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                autoFocus
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder={t.common.listNamePlaceholder}
                className="h-9 w-48 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newListName.trim()}
                className="cp-accent-btn inline-flex h-9 items-center gap-1 rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{t.common.save}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingList(false);
                  setNewListName('');
                }}
                aria-label={t.common.cancel}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {lists.map((list) => {
            const isActive = list.id === activeList.id;
            return (
              <button
                key={list.id}
                type="button"
                onClick={() => {
                  onSelectList(list.id);
                  setRenaming(false);
                  setRenameValue(list.name);
                }}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{list.name}</span>
                <span className="font-mono-num text-[11px] font-semibold text-[var(--accent)]">
                  ({list.items.length})
                </span>
                {list.rankedIds.length > 0 && <Trophy className="h-3.5 w-3.5 text-[var(--accent)]" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* Active List Header & Primary Duel Action Bar */}
      <div className="cp-surface cp-hero-glow flex flex-col gap-5 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="space-y-1.5 min-w-0 flex-1">
          {!renaming ? (
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl truncate">
                {activeList.name}
              </h1>
              <button
                type="button"
                onClick={() => {
                  setRenameValue(activeList.name);
                  setRenaming(true);
                }}
                aria-label={t.mylist.rename}
                title={t.mylist.rename}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDuplicateList(activeList.id)}
                aria-label={t.mylist.duplicate}
                title={t.mylist.duplicate}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              {lists.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteList(activeList.id)}
                  aria-label={t.mylist.deleteList}
                  title={t.mylist.deleteList}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleRenameSubmit} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                className="cp-accent-btn h-10 rounded-lg px-3.5 text-xs font-semibold"
              >
                {t.common.save}
              </button>
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="h-10 rounded-lg border border-[var(--border-subtle)] px-3 text-xs text-[var(--text-secondary)]"
              >
                {t.common.cancel}
              </button>
            </form>
          )}

          <p className="text-sm text-[var(--text-secondary)]">
            <span className="font-mono-num font-semibold text-[var(--accent)]">
              {t.mylist.itemsCount.replace('{count}', String(selection.length))}
            </span>
            {hasRanking
              ? ` · ${activeList.rankedIds.length} ${lang === 'uz' ? "o'rin reytinglangan" : 'ranked'}`
              : ''}
          </p>
        </div>

        <div className="flex flex-col items-stretch sm:items-end gap-2.5 shrink-0">
          {/* Duel Mode Switcher: Full Ranking vs Winner Only */}
          <div className="flex flex-col sm:items-end gap-1">
            <div
              role="group"
              aria-label={t.nav.duel}
              className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1"
            >
              <button
                type="button"
                onClick={() => onChangeDuelMode('full_ranking')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  duelMode === 'full_ranking'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.swipe.modeFullRanking}
              </button>
              <button
                type="button"
                onClick={() => onChangeDuelMode('winner_only')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  duelMode === 'winner_only'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.swipe.modeWinnerOnly}
              </button>
            </div>
            {selection.length >= 2 && (
              <p className="text-[11px] text-[var(--text-muted)]">
                {(duelMode === 'winner_only' ? t.swipe.modeWinnerHint : t.swipe.modeFullHint)
                  .replace('{total}', String(selection.length))
                  .replace('{max}', String(getWorstCasePicksForCount(selection.length, duelMode)))}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {hasResumableDuel && (
              <button
                type="button"
                onClick={() => onSetDuelStage('swipe')}
                className="cp-accent-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold whitespace-nowrap"
              >
                <Play className="h-4 w-4" />
                <span>{t.mylist.resumeDuel}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onStartSession}
              disabled={selection.length === 0}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selection.length > 0
                  ? hasResumableDuel
                    ? 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                    : 'cp-accent-btn'
                  : 'cursor-not-allowed border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
              }`}
            >
              {selection.length >= 2 ? <Swords className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>{t.mylist.startDuel.replace('{count}', String(selection.length))}</span>
            </button>

            {hasRanking && (
              <button
                type="button"
                onClick={() => onSetDuelStage('final')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
              >
                <Trophy className="h-4 w-4 text-[var(--accent)]" />
                <span>{t.mylist.viewRanking}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Secondary Toolbar */}
      {selection.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="cp-surface inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{t.mylist.goSearch}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenCustomAdd()}
              className="cp-surface inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>{t.search.addManualBtn}</span>
            </button>
            {hasRanking && (
              <button
                type="button"
                onClick={onResetSession}
                className="cp-surface inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t.swipe.restart}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:border-red-500/40 hover:text-[var(--danger)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t.mylist.clearList}</span>
          </button>
        </div>
      )}

      {/* List Items or Empty State */}
      {selection.length === 0 ? (
        <div className="cp-surface rounded-2xl p-10 text-center space-y-4">
          <p className="font-display text-xl font-semibold text-[var(--text-primary)]">{t.mylist.emptyTitle}</p>
          <p className="mx-auto max-w-md text-sm text-[var(--text-secondary)]">{t.mylist.emptyDesc}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="cp-accent-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold"
            >
              <Search className="h-4 w-4" />
              <span>{t.mylist.goSearch}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenCustomAdd()}
              className="cp-surface inline-flex min-h-[42px] items-center gap-2 rounded-xl px-5 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Plus className="h-4 w-4 text-[var(--accent)]" />
              <span>{t.search.addManualBtn}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {selection.map((item, idx) => {
            const m = item.movie;
            const myRating = userRatingMap.get(m.id) ?? null;
            const scoreParts = formatRatingStrip({ personalRating: myRating, movie: m, lang });
            const awardsText = translateAwardSummary(m.awards, lang);
            const rankPos = rankIndexMap.get(item.movieId);
            const meta = [
              formatMediaTypeLocalized(m.mediaType, m.genres, lang),
              m.releaseYear ? String(m.releaseYear) : null,
              m.runtime ? formatRuntimeEn(m.runtime) : null,
              getGenreLineLocalized(m.genres, lang, 2),
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <motion.div
                key={item.movieId}
                layout="position"
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== idx) {
                    onReorder(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                transition={{ duration: 0.16 }}
                className="cp-surface cp-card-glow flex flex-col gap-3 rounded-xl p-3.5 transition-colors hover:border-[var(--border-strong)] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <div className="w-9 shrink-0 text-center">
                    {rankPos ? (
                      <span
                        className={`font-mono-num inline-block text-xs font-bold ${
                          rankPos <= 3 ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        #{rankPos}
                      </span>
                    ) : (
                      <span className="font-mono-num text-xs font-medium text-[var(--text-muted)]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDetails(m.id)}
                    className="w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
                  >
                    <MovieArtwork
                      src={m.posterPath}
                      imdbId={m.imdbId}
                      alt={m.title}
                      variant="poster"
                      compact={true}
                      className="w-full"
                    />
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenDetails(m.id)}
                        className="truncate text-left font-display text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)] sm:text-base"
                      >
                        {m.title}
                      </button>
                      {rankPos === 1 && (
                        <span className="text-[11px] font-semibold text-[var(--accent)]">
                          {t.mylist.winnerBadge}
                        </span>
                      )}
                    </div>

                    <p className="truncate text-xs text-[var(--text-secondary)]">{meta}</p>

                    {scoreParts.length > 0 && (
                      <p className="font-mono-num flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--accent)]">
                        <Star className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" />
                        <span>{scoreParts.join(' · ')}</span>
                      </p>
                    )}

                    {awardsText && (
                      <p className="flex items-center gap-1 truncate text-[11px] text-[var(--accent)]">
                        <Award className="h-3 w-3 shrink-0" />
                        <span className="truncate">{awardsText}</span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onReorder(idx, idx - 1)}
                    disabled={idx === 0}
                    aria-label={t.mylist.moveUp}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onReorder(idx, idx + 1)}
                    disabled={idx === selection.length - 1}
                    aria-label={t.mylist.moveDown}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDetails(m.id)}
                    aria-label={`${m.title} ${t.common.moreInfo}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(m.id, activeList.id)}
                    aria-label={`${t.common.remove} ${m.title}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-[var(--danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Recent Duel Sessions History */}
      {duelHistory.length > 0 && (
        <section className="cp-surface space-y-3 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <History className="h-4 w-4 text-[var(--accent)]" />
            <span>{t.mylist.pastDuelsTitle}</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {duelHistory.slice(0, 6).map((rec) => (
              <div
                key={rec.id}
                className="cp-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[var(--text-primary)]">{rec.listName}</p>
                  <p className="truncate text-[var(--text-secondary)]">
                    {rec.winnerTitle
                      ? lang === 'uz'
                        ? `G'olib: ${rec.winnerTitle}`
                        : `Winner: ${rec.winnerTitle}`
                      : lang === 'uz'
                      ? `${rec.rankedIds.length} ta saralangan`
                      : `${rec.rankedIds.length} ranked`}
                  </p>
                </div>
                <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                  {new Date(rec.completedAt || rec.updatedAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
