import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { TopNav } from './components/layout/TopNav';
import { HomeView } from './components/HomeView';
import { MovieDetailModal } from './components/movie/MovieDetailModal';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import { useCinePickStore } from './hooks/useCinePickStore';
import { fetchSharedRankingApi } from './lib/api/client';
import { COPY } from './lib/i18n';
import type { DiscoverFilters, SharedRankingSnapshot } from './types/movie';

const SearchView = lazy(() => import('./components/SearchView').then((m) => ({ default: m.SearchView })));
const DuelHubView = lazy(() => import('./components/duel/DuelHubView').then((m) => ({ default: m.DuelHubView })));
const SwipeDeckView = lazy(() => import('./components/swipe/SwipeDeckView').then((m) => ({ default: m.SwipeDeckView })));
const FinalSelectionView = lazy(() => import('./components/swipe/FinalSelectionView').then((m) => ({ default: m.FinalSelectionView })));
const AssistantView = lazy(() => import('./components/assistant/AssistantView').then((m) => ({ default: m.AssistantView })));
const ProfileView = lazy(() => import('./components/profile/ProfileView').then((m) => ({ default: m.ProfileView })));
const SharedRankingModal = lazy(() => import('./components/swipe/SharedRankingModal').then((m) => ({ default: m.SharedRankingModal })));
const AddCustomMovieModal = lazy(() => import('./components/movie/AddCustomMovieModal').then((m) => ({ default: m.AddCustomMovieModal })));

export default function App() {
  const store = useCinePickStore();
  const lang = store.language;
  const t = COPY[lang];

  const [fitView, setFitView] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [searchSeed, setSearchSeed] = useState('');
  const [discoverSeed, setDiscoverSeed] = useState<DiscoverFilters['category']>('trending');
  const [pendingAssistantPrompt, setPendingAssistantPrompt] = useState('');
  const [systemPrefersReduced, setSystemPrefersReduced] = useState(false);
  const [customAddOpen, setCustomAddOpen] = useState(false);
  const [customAddPrefill, setCustomAddPrefill] = useState('');
  const [sharedModalOpen, setSharedModalOpen] = useState(false);
  const [sharedSnapshot, setSharedSnapshot] = useState<SharedRankingSnapshot | null>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);

  const openCustomAdd = (prefill = '') => {
    setCustomAddPrefill(prefill);
    setCustomAddOpen(true);
  };

  const toggleBrowserFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        } else if ((document.documentElement as any).webkitRequestFullscreen) {
          await (document.documentElement as any).webkitRequestFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen();
        }
      }
    } catch {
      // Fallback toggle for browsers/iframes restricting fullscreen
      setFitView((prev) => !prev);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const activeFs = Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);
      setIsFullscreen(activeFs);
      if (activeFs) setFitView(true);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = document.activeElement;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target as HTMLElement).isContentEditable);
      if (isInput) return;

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleBrowserFullscreen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [toggleBrowserFullscreen]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setSystemPrefersReduced(mq.matches);
    const listener = (e: MediaQueryListEvent) => setSystemPrefersReduced(e.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const shareSlug = sp.get('share')?.trim();
    if (!shareSlug) return;

    let cancelled = false;
    setSharedModalOpen(true);
    setSharedLoading(true);
    setSharedError(null);
    fetchSharedRankingApi(shareSlug)
      .then((snap) => {
        if (!cancelled) setSharedSnapshot(snap);
      })
      .catch((err) => {
        if (!cancelled) {
          setSharedError(err instanceof Error ? err.message : COPY[lang].sharedModal.notFound);
        }
      })
      .finally(() => {
        if (!cancelled) setSharedLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCloseSharedModal = useCallback(() => {
    setSharedModalOpen(false);
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('share')) {
        sp.delete('share');
        const nextSearch = sp.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
        window.history.replaceState(null, '', nextUrl);
      }
    }
  }, []);

  const handleSaveSharedAsWatchlist = useCallback(
    (snapshot: SharedRankingSnapshot) => {
      store.importSharedRankingList(snapshot);
      store.pushToast(t.sharedModal.savedToLists, 'success');
      handleCloseSharedModal();
      store.setDuelStage('lists');
      store.setActiveView('duel');
    },
    [store, t.sharedModal.savedToLists, handleCloseSharedModal]
  );

  const creatorDisplayName =
    [store.state.userProfile.firstName, store.state.userProfile.lastName].filter(Boolean).join(' ').trim() ||
    store.state.userProfile.username ||
    '';

  const effectiveReduceMotion =
    store.state.reduceMotion === 'on' || (store.state.reduceMotion === 'system' && systemPrefersReduced);

  const handleQuickSearch = (query: string) => {
    setSearchSeed(query);
    store.addSearchHistory(query);
    store.setActiveView('search');
  };

  const handleQuickDiscover = (category: string) => {
    setSearchSeed('');
    setDiscoverSeed(category as DiscoverFilters['category']);
    store.setActiveView('search');
  };

  const handleCompareWithAssistant = (prompt: string) => {
    setPendingAssistantPrompt(prompt);
    store.setActiveView('assistant');
  };

  const confirmDialogCopy = (() => {
    const p = store.pendingConfirm;
    if (!p) return null;
    if (p.type === 'remove-movie') {
      return {
        title: t.confirm.removeMovieTitle.replace('{title}', p.movieTitle),
        message: t.confirm.removeMovieDesc.replace('{list}', p.listName),
        confirmLabel: t.confirm.confirmRemove,
        tone: 'danger' as const,
      };
    }
    if (p.type === 'clear-list') {
      return {
        title: t.confirm.clearListTitle.replace('{list}', p.listName),
        message: t.confirm.clearListDesc.replace('{count}', String(p.count)),
        confirmLabel: t.confirm.confirmClear,
        tone: 'danger' as const,
      };
    }
    return {
      title: t.confirm.deleteListTitle.replace('{list}', p.listName),
      message: t.confirm.deleteListDesc.replace('{count}', String(p.count)),
      confirmLabel: t.confirm.confirmDelete,
      tone: 'danger' as const,
    };
  })();

  const activeStageKey =
    store.activeView === 'duel' ? `duel-${store.duelStage}` : store.activeView;

  return (
    <div className="min-h-screen bg-transparent relative text-[var(--text-primary)] flex flex-col">
      <TopNav
        activeView={store.activeView}
        onNavigate={store.setActiveView}
        selectionCount={store.activeSelection.length}
        lists={store.lists}
        activeListId={store.activeList.id}
        onSelectList={store.setActiveList}
        lang={lang}
        languageSwitching={store.languageSwitching}
        onChangeLang={store.setLanguage}
        theme={store.theme}
        onChangeTheme={store.setTheme}
        fitView={fitView || isFullscreen}
        onToggleFitView={() => setFitView((v) => !v)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleBrowserFullscreen}
        authUser={store.authUser}
        userProfile={store.state.userProfile}
        onSignInGoogle={store.signInWithGoogleAccount}
      />

      <main className={`mx-auto w-full ${fitView ? 'max-w-none px-3' : 'max-w-7xl'} flex-1 px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-8 md:pb-10 lg:px-8`}>
        <Suspense
          fallback={
            <div className="flex min-h-[60vh] items-center justify-center" aria-busy="true">
              <span className="h-7 w-7 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)] motion-reduce:animate-none" />
            </div>
          }
        >
        <AnimatePresence mode="wait">
          <motion.div
            key={activeStageKey}
            initial={effectiveReduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={effectiveReduceMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: effectiveReduceMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            {store.activeView === 'home' && (
              <HomeView
                lang={lang}
                lists={store.lists}
                activeListId={store.activeList.id}
                selectionCount={store.activeSelection.length}
                movieUserStates={store.movieUserStates}
                homeRecommendations={store.homeRecommendations}
                homeRecsLoading={store.homeRecsLoading}
                homeHasMore={store.homeHasMore}
                homeRecsLoadingMore={store.homeRecsLoadingMore}
                selectionIds={store.selectionIds}
                savedIds={store.savedIds}
                userRatingMap={store.userRatingMap}
                onNavigate={store.setActiveView}
                onStartSession={() => store.startDecisionSession()}
                onSelectList={store.setActiveList}
                onCreateList={store.createList}
                onQuickSearch={handleQuickSearch}
                onQuickDiscover={handleQuickDiscover}
                onRefreshRecommendations={store.refreshHomeRecommendations}
                onLoadMoreRecommendations={store.loadMoreHomeRecommendations}
                onAdd={store.addToSelection}
                onRemove={store.removeFromSelection}
                onTogglePlanned={store.togglePlannedMovie}
                onOpenDetails={store.setDetailMovieId}
                onToggleSave={store.toggleSavedMovie}
                onSetWatchStatus={store.setMovieWatchStatus}
                onRateDecimal={store.setMovieDecimalRating}
                onOpenCustomAdd={openCustomAdd}
                onRememberMovies={store.rememberMovies}
              />
            )}

            {store.activeView === 'search' && (
              <SearchView
                lang={lang}
                initialQuery={searchSeed}
                initialCategory={discoverSeed}
                lists={store.lists}
                activeListId={store.activeList.id}
                recentSearches={store.state.recentSearches}
                movieUserStates={store.movieUserStates}
                selectionIds={store.selectionIds}
                savedIds={store.savedIds}
                userRatingMap={store.userRatingMap}
                onSelectList={store.setActiveList}
                onCreateList={store.createList}
                onAddSearchHistory={store.addSearchHistory}
                onClearSearchHistory={store.clearSearchHistory}
                onAdd={store.addToSelection}
                onRemove={store.removeFromSelection}
                onTogglePlanned={store.togglePlannedMovie}
                onOpenDetails={store.setDetailMovieId}
                onToggleSave={store.toggleSavedMovie}
                onSetWatchStatus={store.setMovieWatchStatus}
                onRateDecimal={store.setMovieDecimalRating}
                onOpenCustomAdd={openCustomAdd}
                onRememberMovies={store.rememberMovies}
              />
            )}

            {store.activeView === 'duel' && store.duelStage === 'lists' && (
              <DuelHubView
                lang={lang}
                lists={store.lists}
                activeList={store.activeList}
                selection={store.activeSelection}
                movieUserStates={store.movieUserStates}
                userRatingMap={store.userRatingMap}
                activeDuelSession={store.activeDuelSession}
                duelHistory={store.duelHistory}
                duelMode={store.duelMode}
                onChangeDuelMode={store.setDuelMode}
                onSelectList={store.setActiveList}
                onCreateList={store.createList}
                onDuplicateList={store.duplicateList}
                onRenameList={store.renameList}
                onDeleteList={store.requestDeleteList}
                onNavigate={store.setActiveView}
                onSetDuelStage={store.setDuelStage}
                onStartSession={() => store.startDecisionSession(undefined, { fresh: true })}
                onResetSession={store.resetSwipeSession}
                onRemove={store.removeFromSelection}
                onClearAll={() => store.clearSelection()}
                onReorder={store.reorderSelection}
                onOpenDetails={store.setDetailMovieId}
                onSetWatchStatus={store.setMovieWatchStatus}
                onOpenCustomAdd={openCustomAdd}
              />
            )}

            {store.activeView === 'duel' && store.duelStage === 'swipe' && (
              <SwipeDeckView
                listId={store.activeList.id}
                listName={store.activeList.name}
                selection={store.activeSelection}
                duelMode={store.duelMode}
                initialSession={
                  store.activeDuelSession?.listId === store.activeList.id
                    ? store.activeDuelSession.state
                    : null
                }
                isPaused={store.sessionPaused}
                reduceMotion={effectiveReduceMotion}
                lang={lang}
                userRatingMap={store.userRatingMap}
                onChangeDuelMode={store.setDuelMode}
                onTogglePause={() => store.setSessionPaused((p) => !p)}
                onSaveProgress={store.saveActiveDuelProgress}
                onOpenDetails={store.setDetailMovieId}
                onRecordTasteChoice={store.recordDuelTasteChoice}
                onCompleteRanking={(rankedIds, winnerId, totalPicksDone) => {
                  store.saveListRanking(rankedIds, winnerId, store.activeList.id, totalPicksDone);
                  store.setDuelStage('final');
                }}
                onExit={() => store.setDuelStage('lists')}
              />
            )}

            {store.activeView === 'duel' && store.duelStage === 'final' && (
              <FinalSelectionView
                lang={lang}
                activeList={store.activeList}
                creatorName={creatorDisplayName}
                movieUserStates={store.movieUserStates}
                userRatingMap={store.userRatingMap}
                onSelectWinner={store.setFinalWinnerId}
                onOpenDetails={store.setDetailMovieId}
                onRestartSession={() => {
                  store.resetSwipeSession();
                  store.setDuelStage('swipe');
                }}
                onBackToList={() => store.setDuelStage('lists')}
                onSetWatchStatus={store.setMovieWatchStatus}
                onToggleLiked={store.toggleMovieLiked}
                onRateDecimal={store.setMovieDecimalRating}
                onCompareWithAssistant={handleCompareWithAssistant}
              />
            )}

            {store.activeView === 'assistant' && (
              <AssistantView
                lang={lang}
                conversations={store.assistantConversations}
                activeConversationId={store.activeConversationId}
                streamingConvId={store.assistantStreamingConvId}
                lists={store.lists}
                activeListId={store.activeList.id}
                spoilerFree={store.spoilerFree}
                onToggleSpoilerFree={() => store.setSpoilerFree((v) => !v)}
                initialPrompt={pendingAssistantPrompt}
                onConsumeInitialPrompt={() => setPendingAssistantPrompt('')}
                getKnownMovie={store.getKnownMovie}
                onSelectList={store.setActiveList}
                onCreateConversation={store.createAssistantConversation}
                onSelectConversation={store.selectAssistantConversation}
                onRenameConversation={store.renameAssistantConversation}
                onDeleteConversation={store.deleteAssistantConversation}
                onSendMessage={store.sendAssistantMessage}
                onStopGeneration={store.stopAssistantGeneration}
                onOpenDetails={store.setDetailMovieId}
              />
            )}

            {store.activeView === 'profile' && (
              <ProfileView
                lang={lang}
                theme={store.theme}
                authUser={store.authUser}
                cloudSyncing={store.cloudSyncing}
                userProfile={store.state.userProfile}
                movieUserStates={store.movieUserStates}
                duelHistory={store.duelHistory}
                health={store.health}
                reduceMotion={store.state.reduceMotion}
                preferences={store.state.preferences}
                weights={store.state.weights}
                fullState={store.state}
                onSignInGoogle={store.signInWithGoogleAccount}
                onSignOut={store.signOutAccount}
                onUpdateProfile={store.updateProfileFields}
                onOpenDetails={store.setDetailMovieId}
                onRateDecimal={store.setMovieDecimalRating}
                onSetWatchStatus={store.setMovieWatchStatus}
                onRefreshHealth={store.refreshHealth}
                onChangeTheme={store.setTheme}
                onChangeLanguage={store.setLanguage}
                onChangeReduceMotion={store.setReduceMotion}
                onUpdatePreferences={store.updatePreferences}
                onUpdateWeights={store.updateWeights}
                onImportBackup={store.importBackupState}
                onResetStorage={store.resetAllStorage}
                onToast={store.pushToast}
              />
            )}
          </motion.div>
        </AnimatePresence>
        </Suspense>
      </main>

      <footer className="hidden md:block border-t border-[var(--border-subtle)] py-5 text-center text-xs text-[var(--text-muted)]">
        {lang === 'uz'
          ? 'CinePick · Ma’lumotlar: TMDB, OMDb, Wikidata'
          : 'CinePick · Data: TMDB, OMDb, Wikidata'}
      </footer>

      <MovieDetailModal
        movieId={store.detailMovieId}
        lang={lang}
        lists={store.lists}
        selectionIds={store.selectionIds}
        savedIds={store.savedIds}
        userState={store.detailMovieId ? store.movieUserStates[store.detailMovieId] ?? null : null}
        userRating={store.detailMovieId ? store.userRatingMap.get(store.detailMovieId) ?? null : null}
        knownSummaries={[...store.allListsMovies, ...store.state.savedMovies]}
        previewMovie={store.getKnownMovie(store.detailMovieId)}
        onClose={() => store.setDetailMovieId(null)}
        onOpenMovie={store.setDetailMovieId}
        onAdd={store.addToSelection}
        onRemove={store.removeFromSelection}
        onToggleSave={store.toggleSavedMovie}
        onSetWatchStatus={store.setMovieWatchStatus}
        onToggleLiked={store.toggleMovieLiked}
        onToggleDisliked={store.toggleMovieDisliked}
        onRateDecimal={store.setMovieDecimalRating}
      />

      {customAddOpen && (
      <Suspense fallback={null}>
      <AddCustomMovieModal
        isOpen={customAddOpen}
        lang={lang}
        initialTitle={customAddPrefill}
        lists={store.lists}
        activeListId={store.activeList.id}
        onSelectList={store.setActiveList}
        onClose={() => setCustomAddOpen(false)}
        onAddMovie={store.addToSelection}
      />
      </Suspense>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDialogCopy)}
        lang={lang}
        title={confirmDialogCopy?.title || ''}
        message={confirmDialogCopy?.message || ''}
        confirmLabel={confirmDialogCopy?.confirmLabel}
        tone={confirmDialogCopy?.tone}
        onConfirm={store.confirmPendingAction}
        onCancel={store.cancelPendingAction}
      />

      {sharedModalOpen && (
      <Suspense fallback={null}>
      <SharedRankingModal
        isOpen={sharedModalOpen}
        lang={lang}
        snapshot={sharedSnapshot}
        loading={sharedLoading}
        error={sharedError}
        onClose={handleCloseSharedModal}
        onSaveAsWatchlist={handleSaveSharedAsWatchlist}
        onOpenDetails={store.setDetailMovieId}
      />
      </Suspense>
      )}

      {/* Theme-aware Toast Feedback */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-16 right-4 z-(--z-toast) flex flex-col gap-2 md:bottom-5"
      >
        {store.toasts.map((toast) => (
          <div
            key={toast.id}
            className={`cp-surface rounded-xl px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
              toast.tone === 'success'
                ? 'border-[var(--success)]/60 text-[var(--text-primary)]'
                : toast.tone === 'warning'
                ? 'border-[var(--accent)]/60 text-[var(--text-primary)]'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
