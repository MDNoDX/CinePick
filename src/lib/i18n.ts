export type AppLanguage = 'en' | 'uz';

export function formatMediaTypeLocalized(
  mediaType?: 'movie' | 'series' | 'animation' | null,
  genres?: Array<{ name: string }>,
  lang: AppLanguage = 'en'
): string {
  const isAnim =
    mediaType === 'animation' ||
    Boolean(genres?.some((g) => /animat|anime|cartoon/i.test(g.name)));
  if (isAnim) return lang === 'uz' ? 'Multfilm' : 'Animation';
  if (mediaType === 'series') return lang === 'uz' ? 'Serial' : 'Series';
  return lang === 'uz' ? 'Film' : 'Movie';
}

const UZ_GENRE_MAP: Record<string, string> = {
  action: 'Jangari',
  adventure: 'Sarguzasht',
  animation: 'Animatsiya',
  anime: 'Anime',
  biography: 'Biografiya',
  comedy: 'Komediya',
  crime: 'Jinoyat',
  documentary: 'Hujjatli',
  drama: 'Drama',
  family: 'Oilaviy',
  fantasy: 'Fantastika',
  history: 'Tarixiy',
  horror: "Qo'rqinchli",
  music: 'Musiqiy',
  musical: 'Myuzikl',
  mystery: 'Sirli',
  romance: 'Romantika',
  'sci-fi': 'Ilmiy fantastika',
  'science fiction': 'Ilmiy fantastika',
  sport: 'Sport',
  thriller: 'Triller',
  war: 'Urush',
  western: 'Vestern',
  film: 'Kino',
};

export function translateGenreName(name: string, lang: AppLanguage = 'en'): string {
  if (lang === 'en') return name;
  const key = name.trim().toLowerCase();
  return UZ_GENRE_MAP[key] || name;
}

export function getGenreLineLocalized(
  genres: Array<{ name: string }> | undefined,
  lang: AppLanguage = 'en',
  limit = 2
): string {
  if (!genres || genres.length === 0) return lang === 'uz' ? 'Kino' : 'Cinema';
  return genres
    .slice(0, limit)
    .map((g) => translateGenreName(g.name, lang))
    .join(' · ');
}

export function translateAttributionNote(note: string | undefined, lang: AppLanguage): string | undefined {
  if (!note) return undefined;
  if (lang === 'en') {
    if (note === 'Rasmiy IMDb ommaviy reyting bazasi') return 'IMDb Official Dataset';
    if (note.includes('Google Web Qidiruv')) return 'Verified via Google Web Search';
    if (note.includes('Wikidata tasdiqlangan')) return 'Verified on Wikidata';
    return note;
  }
  if (note === 'IMDb Official Dataset') return 'Rasmiy IMDb ommaviy reyting bazasi';
  if (note === 'IMDb (Cinemeta verified)') return 'IMDb rasmiy reytingi';
  if (note === 'Tomatometer via OMDb API') return 'Rotten Tomatoes (OMDb orqali)';
  if (note === 'Audience Score via OMDb') return 'Tomoshabin bahosi (OMDb)';
  if (note === 'Verified via Google Web Search') return 'Google Web Qidiruv orqali tasdiqlangan';
  if (note === 'Verified on Wikidata') return 'Wikidata orqali tasdiqlangan';
  return note;
}

const UZ_CREW_ROLE_MAP: Record<string, string> = {
  director: 'Rejissyor',
  screenplay: 'Ssenariy muallifi',
  story: 'Hikoya muallifi',
  writer: 'Ssenariy',
  producer: 'Prodyuser',
  'screenplay & story': 'Ssenariy va hikoya',
  'executive producer': 'Ijrochi prodyuser',
  'director of photography': 'Operator',
  'original music composer': 'Bastakor',
  editor: 'Montaj',
};

export function translateCrewRole(role: string | null | undefined, lang: AppLanguage = 'en'): string {
  if (!role) return lang === 'uz' ? 'Ssenariy' : 'Writer';
  if (lang === 'en') return role;
  const parts = role.split(/,|&/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    return parts.map((p) => UZ_CREW_ROLE_MAP[p.toLowerCase()] || p).join(' · ');
  }
  return UZ_CREW_ROLE_MAP[role.trim().toLowerCase()] || role;
}

const UZ_RELEASE_STATUS_MAP: Record<string, string> = {
  released: 'Chiqarilgan',
  'post production': 'Post-prodakshn',
  'in production': 'Suratga olinmoqda',
  planned: 'Rejalashtirilgan',
  rumored: 'Mish-mish',
  canceled: 'Bekor qilingan',
  ended: 'Yakunlangan',
  'returning series': 'Davom etmoqda',
};

export function translateReleaseStatus(status: string | null | undefined, lang: AppLanguage = 'en'): string {
  if (!status) return '';
  if (lang === 'en') return status;
  return UZ_RELEASE_STATUS_MAP[status.trim().toLowerCase()] || status;
}

export function translateFinancialLabel(
  metricType: string | undefined,
  fallbackKind: 'budget' | 'revenue',
  lang: AppLanguage = 'en'
): string {
  if (lang === 'en') {
    switch (metricType) {
      case 'production_budget':
        return 'Production Budget';
      case 'production_budget_estimate':
        return 'Est. Production Budget';
      case 'domestic_box_office':
        return 'Domestic Box Office';
      case 'international_box_office':
        return 'International Box Office';
      case 'worldwide_box_office':
        return 'Worldwide Box Office';
      case 'opening_weekend':
        return 'Opening Weekend';
      default:
        return fallbackKind === 'budget' ? 'Production Budget' : 'Worldwide Box Office';
    }
  }
  switch (metricType) {
    case 'production_budget':
      return 'Ishlab chiqarish byudjeti';
    case 'production_budget_estimate':
      return 'Taxminiy byudjet';
    case 'domestic_box_office':
      return 'Ichki kassa yig‘imi';
    case 'international_box_office':
      return 'Xalqaro kassa yig‘imi';
    case 'worldwide_box_office':
      return 'Jahon kassa yig‘imi';
    case 'opening_weekend':
      return 'Ilk dam olish kunlari yig‘imi';
    default:
      return fallbackKind === 'budget' ? 'Ishlab chiqarish byudjeti' : 'Jahon kassa yig‘imi';
  }
}

const UZ_AWARD_TERMS: Array<[RegExp, string]> = [
  [/\bAcademy Award for Best Picture\b/gi, 'Eng yaxshi film uchun Oscar'],
  [/\bAcademy Award for Best Director\b/gi, 'Eng yaxshi rejissyor uchun Oscar'],
  [/\bAcademy Award for Best Actor\b/gi, 'Eng yaxshi aktyor uchun Oscar'],
  [/\bAcademy Award for Best Actress\b/gi, 'Eng yaxshi aktrisa uchun Oscar'],
  [/\bAcademy Award for Best Supporting Actor\b/gi, 'Ikkinchi darajali eng yaxshi aktyor uchun Oscar'],
  [/\bAcademy Award for Best Supporting Actress\b/gi, 'Ikkinchi darajali eng yaxshi aktrisa uchun Oscar'],
  [/\bAcademy Award for Best Original Screenplay\b/gi, 'Eng yaxshi original ssenariy uchun Oscar'],
  [/\bAcademy Award for Best Adapted Screenplay\b/gi, 'Eng yaxshi moslashtirilgan ssenariy uchun Oscar'],
  [/\bAcademy Award for Best Animated Feature\b/gi, 'Eng yaxshi animatsion film uchun Oscar'],
  [/\bAcademy Award for Best Cinematography\b/gi, 'Eng yaxshi operatorlik ishi uchun Oscar'],
  [/\bAcademy Award for Best Original Score\b/gi, 'Eng yaxshi musiqa uchun Oscar'],
  [/\bAcademy Award for Best Visual Effects\b/gi, 'Eng yaxshi vizual effektlar uchun Oscar'],
  [/\bPalme d'Or\b/gi, 'Kann "Oltin palma novdasi"'],
  [/\bGolden Globe Award for Best Motion Picture\b/gi, 'Eng yaxshi film uchun "Oltin globus"'],
  [/\bGolden Globe Award\b/gi, '"Oltin globus" mukofoti'],
  [/\bBAFTA Award for Best Film\b/gi, 'Eng yaxshi film uchun BAFTA'],
  [/\bBAFTA Award\b/gi, 'BAFTA mukofoti'],
  [/\bPrimetime Emmy Award\b/gi, 'Primetime Emmy mukofoti'],
  [/\bAcademy Award\b/gi, 'Oscar mukofoti'],
  [/\bWon (\d+) Oscars?\b/gi, '$1 ta Oscar mukofotini qo‘lga kiritgan'],
  [/\bNominated for (\d+) Oscars?\b/gi, '$1 ta Oscar mukofotiga nomzod'],
  [/\bWon (\d+) Primetime Emmys?\b/gi, '$1 ta Primetime Emmy mukofotini qo‘lga kiritgan'],
  [/\bNominated for (\d+) Primetime Emmys?\b/gi, '$1 ta Primetime Emmy mukofotiga nomzod'],
  [/\bAnother (\d+) wins? & (\d+) nominations? total\b/gi, 'Jami yana $1 ta g‘alaba va $2 ta nominatsiya'],
  [/\b(\d+) wins? & (\d+) nominations?\b/gi, '$1 ta g‘alaba va $2 ta nominatsiya'],
  [/\b(\d+) wins?\b/gi, '$1 ta g‘alaba'],
  [/\b(\d+) nominations?\b/gi, '$1 ta nominatsiya'],
];

export function translateAwardSummary(raw: string | null | undefined, lang: AppLanguage = 'en'): string {
  if (!raw) return '';
  if (lang === 'en') return raw;
  let out = raw;
  for (const [pattern, replacement] of UZ_AWARD_TERMS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function translateSentiment(
  sentiment: string | null | undefined,
  lang: AppLanguage = 'en'
): string {
  if (!sentiment) return '';
  const clean = sentiment.trim();
  if (lang === 'en') {
    if (/^POSITIVE$/i.test(clean)) return 'Positive';
    if (/^NEGATIVE$/i.test(clean)) return 'Negative';
    return clean;
  }
  const lower = clean.toLowerCase();
  if (lower.includes('universal acclaim')) return "Umumiy e'tirof";
  if (lower.includes('generally favorable')) return 'Ijobiy baholar ustun';
  if (lower.includes('mixed or average') || lower === 'mixed') return 'Aralash baholar';
  if (lower.includes('generally unfavorable')) return 'Salbiy baholar ustun';
  if (lower.includes('overwhelming dislike')) return "Keskin tanqid";
  if (lower === 'positive') return 'Ijobiy';
  if (lower === 'negative') return 'Salbiy';
  return clean;
}

export const COPY = {
  en: {
    brandSubtitle: 'Cinema Decision Studio',
    nav: {
      home: 'Home',
      search: 'Search',
      duel: 'Duel',
      assistant: 'Assistant',
      profile: 'Profile',
    },
    langToggle: {
      label: 'Language',
      en: 'English',
      uz: "O'zbekcha",
      switching: 'Translating...',
      switchFailed: 'Translation unavailable — kept previous language',
    },
    theme: {
      dark: 'Dark',
      light: 'Light',
      system: 'System',
    },
    common: {
      cancel: 'Cancel',
      close: 'Close',
      save: 'Save',
      remove: 'Remove',
      add: 'Add',
      added: 'In List',
      addToList: 'Add to List',
      loading: 'Loading...',
      unavailable: 'N/A',
      noData: 'Not available',
      yearUnknown: 'Year N/A',
      clear: 'Clear',
      back: 'Back',
      moreInfo: 'Details',
      openInImdb: 'Open on IMDb',
      imdbLabel: 'IMDb',
      rtLabel: 'RT',
      metascoreShort: 'M',
      myScoreShort: 'Personal',
      rateCta: 'Rate',
      rateThis: 'RATE THIS',
      rateSubmit: 'Rate',
      removeRating: 'Remove rating',
      fineTuneDecimal: 'Fine-tune (0.0–10.0)',
      starsLabel: 'Your Score',
      rateOutOf10: 'Score 0.0–10.0',
      unrated: 'Unrated',
      ratingSaved: 'Saved {rating}/10',
      ratingCleared: 'Rating cleared',
      awardsFallback: 'No major awards recorded',
      activeListLabel: 'Active list:',
      newList: 'New List',
      listNamePlaceholder: 'List name...',
      createListAria: 'Create watchlist',
      planned: 'In Watchlist',
      watched: 'Rated',
      liked: 'Liked',
      disliked: 'Passed',
      addToPlannedTitle: 'Add to watchlist',
      removeFromPlannedTitle: 'Remove from watchlist',
      criticsLabel: 'Critics',
      audienceLabel: 'Audience',
      userScoreLabel: 'Users',
      budgetLabel: 'Budget',
      boxOfficeLabel: 'Box Office',
      undisclosed: 'Undisclosed',
      votesLabel: 'votes',
      reviewsLabel: 'reviews',
      signInGoogle: 'Sign in with Google',
      signOut: 'Sign out',
      guestMode: 'Guest mode (local)',
      syncedCloud: 'Cloud SQL synced',
      verifiedFacts: 'Verified facts',
      aiAnalysis: 'AI analysis',
    },
    home: {
      badge: 'Cinema Decision Studio',
      headline: 'Decide what to watch tonight.',
      subheadline:
        'Search any film or series, rate titles with 0.1 precision, rank watchlists in smooth duels, and talk with Assistant.',
      searchPlaceholder: 'Search any title and press Enter (e.g. Shawshank, Shoushenkdan qochish)...',
      startDuel: 'Open Duel',
      askAi: 'Open Assistant',
      activeListChip: 'Active list: {name} ({count})',
      recsEyebrow: 'Personalized Selection',
      recsTitle: '6 Picks for You Tonight',
      recsStarterBadge: 'Starter Picks · Rate films to personalize',
      recsRefresh: 'Refresh picks',
      browseSearch: 'Explore Search',
    },
    search: {
      eyebrow: '',
      title: 'Search',
      subtitle: '',
      placeholder: 'Search titles in English or Uzbek (e.g. Interstellar, Shoushenkdan qochish, Arcane)...',
      addManualBtn: 'Add Manually',
      recentTitle: 'Recent searches',
      clearHistory: 'Clear history',
      emptyHint: 'Type any title or browse curated categories below.',
      searching: 'Searching across film databases...',
      notFoundTitle: 'No exact match found',
      notFoundDesc: 'Try the English or original title, or add it manually in seconds.',
      resultsCount: '{count} results',
      loadMore: 'Load more titles',
      mediaTypes: {
        all: 'All',
        movie: 'Movie',
        series: 'Series',
        animation: 'Animation',
      },
    },
    discover: {
      categories: {
        trending: 'Trending',
        popular: 'Popular',
        top_rated: 'Top Rated',
        imdb_top_100: 'IMDb',
        box_office_top_100: 'Box Office',
        rotten_tomatoes: 'Rotten Tomatoes',
        metascore_top_100: 'Metascore',
        now_playing: 'Now Playing',
        hidden_gems: 'Hidden Gems',
        plot_twist: 'Plot Twist',
        action: 'Action',
        scifi: 'Sci-Fi',
        thriller: 'Thriller',
        mystery: 'Mystery',
        crime: 'Crime',
        animation: 'Animation',
        short: 'Under 100m',
        long: 'Epics 140m+',
        custom: 'Custom Filter',
      },
      allGenres: 'All genres',
      minScore: 'Min score',
      anyScore: 'Any rating',
      runtimeTarget: 'Duration (~30m steps)',
      runtimeAny: 'Any duration',
      runtimeWindow: '{target}m ({min}–{max}m)',
      sortPopularity: 'Most Popular',
      sortRating: 'Highest Rated',
      sortNewest: 'Newest',
      sortRevenue: 'Box Office',
      refresh: 'Refresh',
      loading: 'Loading curated titles...',
      empty: 'No titles match this filter yet.',
    },
    mylist: {
      eyebrow: 'Watchlists & Duel Hub',
      title: 'Collections & Duel Ranking',
      subtitle: 'Create multiple named lists, manage contenders, resume paused duels, or review past winners.',
      rename: 'Rename',
      duplicate: 'Duplicate',
      deleteList: 'Delete List',
      clearList: 'Clear Items',
      startDuel: 'Start Duel ({count})',
      resumeDuel: 'Resume Paused Duel',
      viewRanking: 'View Final Ranking',
      emptyTitle: 'This watchlist is empty',
      emptyDesc: 'Search or browse categories to add at least 2 titles before starting a Duel.',
      goSearch: 'Search Movies',
      itemsCount: '{count} titles',
      winnerBadge: 'Winner',
      moveUp: 'Move up',
      moveDown: 'Move down',
      pastDuelsTitle: 'Recent Duel Sessions',
    },
    swipe: {
      eyebrow: 'Head-to-Head Duel',
      title: 'Compare & Rank Your List',
      emptyTitle: 'Not enough contenders for a duel',
      emptyDesc: 'Add at least 2 titles to "{name}" to run the smart head-to-head comparison.',
      addMovies: 'Add Movies',
      pickHint: 'Press ← or →, click a poster, or drag toward your choice',
      chosenBadge: 'CHOSEN',
      vsLabel: 'VS',
      duelCompleteTitle: 'Ranking Complete!',
      progressLabel: 'Pick {done} of ~{total}',
      sortedLabel: '{sorted} of {total} ranked',
      undo: 'Undo',
      pause: 'Pause & Save',
      restart: 'Restart',
      finishNow: 'Finish Ranking Now',
      liveLeaderboard: 'Live Leaderboard',
      queueTitle: 'Duel Queue',
      awardsPrefix: 'Awards:',
      synopsisFallback: 'Verified IMDb, Rotten Tomatoes & plot metadata appear here for quick comparison.',
      roundBadge: 'Placing #{rank}',
      modeFullRanking: 'Full Ranking',
      modeWinnerOnly: 'Winner Only',
      modeFullHint: 'Ranks every title #1–#{total} (~{max} picks)',
      modeWinnerHint: 'Finds #1 winner only ({max} picks)',
      winnerProgressLabel: 'Match {done} of {total}',
      championBadge: 'Reigning #1',
      challengerBadge: 'Challenger',
      eliminatedTitle: 'Standing',
      unlockingWinner: 'Crown locked! Opening tonight’s #1 pick...',
    },
    final: {
      eyebrow: 'Final Decision & Ranking',
      title: 'Ranked Lineup',
      subtitle: 'Complete mathematical ranking from your duel choices. Score watched picks from 0.0 to 10.0.',
      winnerBanner: 'Top Pick',
      makeWinner: 'Make #1 Winner',
      currentWinner: '#1 Winner',
      markWatched: 'Watched',
      markPlanned: 'In Watchlist',
      markLiked: 'Liked',
      markDisliked: 'Passed',
      yourScoreLabel: 'Your Score (0.0–10.0)',
      rankHash: '#{n}',
      rerunDuel: 'Re-run Duel',
      askAi: 'Compare with Assistant',
      backToLists: 'Back to Lists',
      emptyTitle: 'No ranking completed yet',
      emptyDesc: 'Run a Duel or select a movie from your watchlist to lock in your top pick.',
    },
    assistant: {
      eyebrow: 'CinePick Assistant',
      title: 'Assistant',
      newChat: 'New Chat',
      searchThreads: 'Search chats...',
      noThreads: 'No conversations yet',
      emptyHeading: 'What are we watching tonight?',
      emptySubheading: 'Ask for mood picks, compare contenders from your lists, or verify film facts.',
      allowExternal: 'Allow external titles',
      spoilerFreeLabel: 'Spoiler-free',
      spoilersAllowedLabel: 'Spoilers allowed',
      placeholder: 'Message Assistant... (Enter to send, Shift+Enter for new line)',
      send: 'Send',
      stop: 'Stop',
      copy: 'Copy',
      copied: 'Copied',
      regenerate: 'Regenerate',
      retry: 'Retry',
      renameChat: 'Rename chat',
      deleteChat: 'Delete chat',
      researching: 'Checking verified movie records...',
      prompts: [
        'Compare the top 3 films in my active watchlist',
        'Recommend a tense, slow-burn thriller under 2 hours',
        'What fits my recent 8.5+ star ratings best tonight?',
      ],
    },
    profile: {
      eyebrow: 'Account, Taste & History',
      title: 'Profile & Workspace',
      tabs: {
        overview: 'Overview',
        ratings: 'Rating History',
        shelves: 'Rated & Watchlists',
        duels: 'Duel History',
        settings: 'Settings & Taste',
        backup: 'Data & Backup',
      },
      editProfile: 'Edit Profile',
      username: 'Username',
      firstName: 'First Name',
      lastName: 'Last Name',
      bio: 'Bio',
      uploadAvatar: 'Upload & Crop Photo',
      autoAvatarHint: 'Auto gradient with your initial',
      useAutoAvatar: 'Use Auto Gradient',
      saveProfile: 'Save Profile',
      profileSaved: 'Profile updated',
      noRatingsYet: 'No decimal ratings yet. Score any film from 0.0 to 10.0 from Search, Home, or Details.',
      noShelvesYet: 'No rated or watchlisted films yet.',
      noDuelsYet: 'No completed or paused duels yet.',
      languageTitle: 'Interface & Metadata Language',
      themeTitle: 'Appearance Theme',
      motionTitle: 'Animations',
      motionSystem: 'System',
      motionOn: 'Reduced',
      motionOff: 'Full',
      weightsTitle: 'Scoring Weights',
      weightsReset: 'Reset Defaults',
      preferencesTitle: 'Cinema Taste Profile',
      favoriteGenres: 'Favorite Genres',
      dislikedGenres: 'Avoided Genres',
      providersTitle: 'Connected Providers & Cache',
      clearCacheBtn: 'Flush Server Cache',
      exportBtn: 'Download JSON Backup',
      importBtn: 'Restore from JSON File',
      importDropHint: 'Select or drop a .json CinePick backup file',
      clearAllBtn: 'Reset Guest Local Data',
      clearConfirmHint: 'Click again to confirm reset',
      guestCloudCallout: 'Sign in with Google to sync your profile, ratings, lists, duel history, and chats across devices in Cloud SQL.',
    },
    detail: {
      closeAria: 'Close movie details',
      director: 'Director',
      writers: 'Writers & Story',
      screenplay: 'Screenplay',
      story: 'Story',
      countries: 'Country',
      studios: 'Studios',
      budget: 'Budget',
      boxOffice: 'Box Office',
      awards: 'Awards & Recognition',
      synopsis: 'Synopsis',
      cast: 'Top Cast',
      ratingsTitle: 'Verified Ratings & Breakdown',
      yourStarTitle: 'Your Score (0.0 – 10.0)',
      yourStarHint: 'Rating a title saves it to Rating History and personalizes Home & Assistant.',
      actionsTitle: 'Watchlists & Preferences',
      bookmark: 'Bookmark',
      bookmarked: 'Bookmarked',
      webSources: 'Verified Sources',
      loadingDetails: 'Loading full IMDb, Wikipedia, financial & cast details...',
      personFilmography: 'Filmography',
      backToMovie: 'Back to film',
      expandImage: 'Expand image',
      closeLightbox: 'Close image viewer',
      freshLabel: 'Fresh',
      rottenLabel: 'Rotten',
      positiveLabel: 'Positive',
      mixedLabel: 'Mixed',
      negativeLabel: 'Negative',
      topCriticsLabel: 'Top Critics',
      avgScoreLabel: 'Avg',
      certifiedFresh: 'Certified Fresh',
      reviewsUnit: 'reviews',
      criticsUnit: 'critics',
      ratingsUnit: 'ratings',
      usersUnit: 'users',
      tomatometerSubtitle: 'Tomatometer · Critics',
      popcornSubtitle: 'Popcornmeter · Audience',
      metascoreSubtitle: 'Metascore · Critics',
      mcUserSubtitle: 'User Score · Audience',
    },
    customModal: {
      title: 'Add Title Manually',
      subtitle: 'Add any movie, series, or anime instantly — or auto-fill verified info from the web.',
      movieTitle: 'Title *',
      placeholder: 'e.g. Interstellar, Shoushenkdan qochish, Oppenheimer...',
      autoFill: 'Auto-fill from Web',
      enrichOk: 'Details loaded automatically. Review or edit before adding.',
      enrichMiss: 'No exact web match — you can still add it manually.',
      enrichErr: 'Web lookup timed out — feel free to save your manual entry.',
      year: 'Release Year (optional)',
      runtime: 'Runtime, minutes (optional)',
      genres: 'Genres (optional)',
      overview: 'Short note or synopsis (optional)',
      overviewPlaceholder: 'Why do you want to watch this or short plot summary...',
      targetList: 'Add to watchlist',
      submit: 'Add to Watchlist',
    },
    confirm: {
      removeMovieTitle: 'Remove "{title}"?',
      removeMovieDesc: 'Remove this title from "{list}"? Your ratings, watched status, and history remain preserved.',
      clearListTitle: 'Clear "{list}"?',
      clearListDesc: 'Remove all {count} titles from this watchlist? Your personal ratings and history stay intact.',
      deleteListTitle: 'Delete "{list}"?',
      deleteListDesc: 'Delete this watchlist and its {count} titles permanently?',
      unwatchRatedTitle: 'Remove Watched badge from "{title}"?',
      unwatchRatedDesc:
        'You scored this title {rating}/10. Unmarking Watched will keep your {rating}/10 score in Rating History and remove only the Watched badge.',
      unwatchKeepRating: 'Keep rating & unmark',
      unwatchClearRating: 'Clear rating too',
      confirmRemove: 'Remove',
      confirmDelete: 'Delete',
      confirmClear: 'Clear All',
    },
  },
  uz: {
    brandSubtitle: 'Kino Tanlash Maydoni',
    nav: {
      home: 'Bosh sahifa',
      search: 'Qidiruv',
      duel: 'Duel',
      assistant: 'Assistant',
      profile: 'Profil',
    },
    langToggle: {
      label: 'Til',
      en: 'English',
      uz: "O'zbekcha",
      switching: 'Tarjima qilinmoqda...',
      switchFailed: 'Tarjima yuklanmadi — avvalgi til saqlandi',
    },
    theme: {
      dark: 'Qorong‘u',
      light: 'Yorug‘',
      system: 'Tizim',
    },
    common: {
      cancel: 'Bekor qilish',
      close: 'Yopish',
      save: 'Saqlash',
      remove: 'Olib tashlash',
      add: "Qo'shish",
      added: "Ro'yxatda",
      addToList: "Ro'yxatga qo'shish",
      loading: 'Yuklanmoqda...',
      unavailable: 'Mavjud emas',
      noData: "Ma'lumot mavjud emas",
      yearUnknown: "Yil noma'lum",
      clear: 'Tozalash',
      back: 'Orqaga',
      moreInfo: 'Batafsil',
      openInImdb: 'IMDb da ochish',
      imdbLabel: 'IMDb',
      rtLabel: 'RT',
      metascoreShort: 'M',
      myScoreShort: 'Shaxsiy',
      rateCta: 'Baholash',
      rateThis: 'BAHOLASH',
      rateSubmit: 'Baholash',
      removeRating: "Bahoni o'chirish",
      fineTuneDecimal: 'Aniq sozlash (0.0–10.0)',
      starsLabel: 'Sizning bahoyingiz',
      rateOutOf10: '0.0–10.0 baho',
      unrated: 'Baholanmagan',
      ratingSaved: '{rating}/10 saqlandi',
      ratingCleared: 'Baho olib tashlandi',
      awardsFallback: 'Yirik mukofotlar qayd etilmagan',
      activeListLabel: "Faol ro'yxat:",
      newList: "Yangi ro'yxat",
      listNamePlaceholder: "Ro'yxat nomi...",
      createListAria: "Ro'yxat yaratish",
      planned: "Ro'yxatda",
      watched: 'Baholangan',
      liked: 'Yoqdi',
      disliked: 'Mos emas',
      addToPlannedTitle: "Ro'yxatga qo'shish",
      removeFromPlannedTitle: "Ro'yxatdan olib tashlash",
      criticsLabel: 'Tanqidchilar',
      audienceLabel: 'Muxlislar',
      userScoreLabel: 'Foydalanuvchilar',
      budgetLabel: 'Byudjet',
      boxOfficeLabel: 'Kassa yig‘imi',
      undisclosed: 'Oshkor qilinmagan',
      votesLabel: 'ovoz',
      reviewsLabel: 'sharh',
      signInGoogle: 'Google orqali kirish',
      signOut: 'Chiqish',
      guestMode: 'Mehmon rejimi (mahalliy)',
      syncedCloud: 'Cloud SQL bilan sinxronlangan',
      verifiedFacts: 'Tasdiqlangan ma’lumot',
      aiAnalysis: 'AI tahlili',
    },
    home: {
      badge: 'Shaxsiy Kino Tanlash Maydoni',
      headline: 'Bugun qaysi filmni ko‘rishni aniqlang.',
      subheadline:
        'Istalgan film yoki serialni qidiring, 0.0 dan 10.0 gacha aniq baholang, silliq duelda saralang va Assistantdan maslahat oling.',
      searchPlaceholder: 'Film nomini yozib Enter bosing (masalan: Shoushenkdan qochish, Interstellar)...',
      startDuel: 'Duelga o‘tish',
      askAi: 'Assistantni ochish',
      activeListChip: "Faol ro'yxat: {name} ({count})",
      recsEyebrow: 'Shaxsiy Tanlov',
      recsTitle: 'Siz uchun bugungi 6 tavsiya',
      recsStarterBadge: "Boshlang'ich tavsiyalar · Moslash uchun filmlarni baholang",
      recsRefresh: 'Yangilash',
      browseSearch: 'Qidiruvga o‘tish',
    },
    search: {
      eyebrow: '',
      title: 'Qidirish',
      subtitle: '',
      placeholder: "Film nomini kiriting (masalan: Shoushenkdan qochish, Muqaddima, Breaking Bad)...",
      addManualBtn: "O'zim qo'shaman",
      recentTitle: "So'nggi qidiruvlar",
      clearHistory: 'Tarixni tozalash',
      emptyHint: "Film nomini yozing yoki quyidagi toifalardan ko'ring.",
      searching: 'Film bazalaridan qidirilmoqda...',
      notFoundTitle: 'Aniq moslik topilmadi',
      notFoundDesc: "Asl inglizcha nomini sinab ko'ring yoki qo'lda qo'shing.",
      resultsCount: '{count} ta natija',
      loadMore: "Yana yuklash",
      mediaTypes: {
        all: 'Hammasi',
        movie: 'Film',
        series: 'Serial',
        animation: 'Multfilm',
      },
    },
    discover: {
      categories: {
        trending: 'Trendda',
        popular: 'Mashhur',
        top_rated: 'Eng yuqori ball',
        imdb_top_100: 'IMDb',
        box_office_top_100: 'Box Office',
        rotten_tomatoes: 'Rotten Tomatoes',
        metascore_top_100: 'Metascore',
        now_playing: 'Yangi premyeralar',
        hidden_gems: 'Yashirin durdonalar',
        plot_twist: 'Plot tvist',
        action: 'Jangari',
        scifi: 'Ilmiy fantastika',
        thriller: 'Triller',
        mystery: 'Sirli',
        crime: 'Jinoyat',
        animation: 'Multfilm',
        short: '100 daq gacha',
        long: 'Epik 140+ daq',
        custom: 'Maxsus filtr',
      },
      allGenres: 'Barcha janrlar',
      minScore: 'Minimal ball',
      anyScore: 'Istalgan ball',
      runtimeTarget: 'Davomiylik (30 daq qadam)',
      runtimeAny: 'Istalgan vaqt',
      runtimeWindow: '{target} daq ({min}–{max} daq)',
      sortPopularity: 'Mashhurlik',
      sortRating: 'Eng yuqori baho',
      sortNewest: 'Eng yangi',
      sortRevenue: 'Kassa yig‘imi',
      refresh: 'Yangilash',
      loading: 'Filmlar yuklanmoqda...',
      empty: 'Bu filtr bo‘yicha natija topilmadi.',
    },
    mylist: {
      eyebrow: "Ro'yxatlar va Duel Markazi",
      title: "Kino To'plamlari va Duel",
      subtitle: "Bir nechta ro'yxat yarating, tartiblang, pauzadagi duelni davom ettiring va natijalarni ko'ring.",
      rename: 'Nomini o‘zgartirish',
      duplicate: 'Nusxalash',
      deleteList: "Ro'yxatni o'chirish",
      clearList: 'Tozalash',
      startDuel: 'Duelni Boshlash ({count})',
      resumeDuel: 'Pauzadagi Duelni Davom Ettirish',
      viewRanking: "Reytingni Ko'rish",
      emptyTitle: "Bu ro'yxat hozircha bo'sh",
      emptyDesc: "Duel boshlash uchun kamida 2 ta film qo'shing.",
      goSearch: 'Film Qidirish',
      itemsCount: '{count} ta film',
      winnerBadge: "G'olib",
      moveUp: 'Yuqoriga',
      moveDown: 'Pastga',
      pastDuelsTitle: 'Oxirgi Duel Sessiyalari',
    },
    swipe: {
      eyebrow: 'Yuzma-yuz Duel',
      title: 'Solishtiring va Reyting Tuzing',
      emptyTitle: 'Duel uchun kamida 2 ta film kerak',
      emptyDesc: '"{name}" ro\'yxatiga kamida 2 ta film qo\'shib, tezkor duelni boshlang.',
      addMovies: "Film Qo'shish",
      pickHint: '← yoki → klavishini bosing, posterga cherting yoki tomonga torting',
      chosenBadge: 'TANLANDI',
      vsLabel: 'VS',
      duelCompleteTitle: 'Reyting Tayyor!',
      progressLabel: 'Bosqich {done} / ~{total}',
      sortedLabel: '{sorted} / {total} saralandi',
      undo: 'Orqaga',
      pause: 'Pauza va Saqlash',
      restart: 'Qaytadan',
      finishNow: 'Hozir Yakunlash',
      liveLeaderboard: 'Jonli Reyting Jadvali',
      queueTitle: 'Duel Navbati',
      awardsPrefix: 'Mukofotlar:',
      synopsisFallback: "IMDb va Rotten Tomatoes ma'lumotlari solishtirish uchun yuklanmoqda.",
      roundBadge: '#{rank}-o‘rin aniqlanmoqda',
      modeFullRanking: 'To‘liq reyting',
      modeWinnerOnly: 'Faqat g‘olib',
      modeFullHint: 'Barcha filmlarni #1–#{total} tartiblaydi (~{max} tanlov)',
      modeWinnerHint: 'Faqat #1 bosh g‘olibni tanlaydi ({max} tanlov)',
      winnerProgressLabel: 'Bellashuv {done} / {total}',
      championBadge: 'Amaldagi #1',
      challengerBadge: 'Da’vogar',
      eliminatedTitle: 'Joriy tartib',
      unlockingWinner: 'G‘olib aniqlandi! Natija ochilmoqda...',
    },
    final: {
      eyebrow: 'Yakuniy Qaror va Reyting',
      title: 'Saralangan O‘rinlar',
      subtitle: 'Duel natijasiga ko‘ra aniq matematik reyting. Ko‘rganlaringizga 0.0–10.0 baho qo‘ying.',
      winnerBanner: 'Bugungi Bosh Tanlov',
      makeWinner: '#1 G‘olib qilish',
      currentWinner: '#1 G‘olib',
      markWatched: "Ko'rdim",
      markPlanned: "Ro'yxatda",
      markLiked: 'Yoqdi',
      markDisliked: 'Yoqmadi',
      yourScoreLabel: 'Bahoyingiz (0.0–10.0)',
      rankHash: '#{n}',
      rerunDuel: 'Qayta Duel',
      askAi: 'Assistantdan so‘rash',
      backToLists: "Ro'yxatlarga Qaytish",
      emptyTitle: 'Hali yakuniy reyting tuzilmagan',
      emptyDesc: "Ro'yxatdan kamida 2 ta film bilan Duel o'tkazing.",
    },
    assistant: {
      eyebrow: 'CinePick Assistant',
      title: 'Assistant',
      newChat: 'Yangi suhbat',
      searchThreads: 'Suhbatlarni qidirish...',
      noThreads: "Hali suhbatlar yo'q",
      emptyHeading: 'Bugun qaysi filmni tanlaymiz?',
      emptySubheading: "Kayfiyatingizga mos film so'rang, ro'yxatlaringizni solishtiring yoki tasdiqlangan faktlarni tekshiring.",
      allowExternal: "Ro'yxatdan tashqari takliflar",
      spoilerFreeLabel: 'Spoylersiz',
      spoilersAllowedLabel: 'Spoyler mumkin',
      placeholder: 'Assistantga yozing... (Enter — yuborish, Shift+Enter — yangi qator)',
      send: 'Yuborish',
      stop: "To'xtatish",
      copy: 'Nusxa olish',
      copied: 'Nusxalandi',
      regenerate: 'Qayta yozish',
      retry: 'Qayta urinish',
      renameChat: 'Nomini o‘zgartirish',
      deleteChat: "O'chirish",
      researching: 'Tasdiqlangan film ma’lumotlari tekshirilmoqda...',
      prompts: [
        "Faol ro'yxatimdagi eng yaxshi 3 ta filmni solishtir",
        "2 soatdan oshmaydigan keskin psixologik triller tavsiya qil",
        "8.5+ baholarimga qarab bugun kechqurun qaysi filmni ko'rsam bo'ladi?",
      ],
    },
    profile: {
      eyebrow: 'Hisob, Did va Tarix',
      title: 'Profil va Ish Maydoni',
      tabs: {
        overview: 'Umumiy',
        ratings: 'Baholar Tarixi',
        shelves: "Baholangan va Ro'yxatlar",
        duels: 'Duel Tarixi',
        settings: 'Sozlamalar va Did',
        backup: "Ma'lumot va Zaxira",
      },
      editProfile: 'Profilni Tahrirlash',
      username: 'Foydalanuvchi nomi',
      firstName: 'Ism',
      lastName: 'Familiya',
      bio: 'Qisqacha',
      uploadAvatar: 'Rasm yuklash va kesish',
      autoAvatarHint: 'Bosh harf bilan avtomatik gradient',
      useAutoAvatar: 'Avtomatik gradientga qaytarish',
      saveProfile: 'Profilni saqlash',
      profileSaved: 'Profil saqlandi',
      noRatingsYet: "Hali baholar yo'q. Istalgan filmga 0.0 dan 10.0 gacha baho qo'ying.",
      noShelvesYet: "Baholangan yoki ro'yxatdagi filmlar yo'q.",
      noDuelsYet: "Hali duel sessiyalari yo'q.",
      languageTitle: "Interfeys va Ma'lumotlar Tili",
      themeTitle: "Ko'rinish Mavzusi",
      motionTitle: 'Animatsiyalar',
      motionSystem: 'Tizim',
      motionOn: 'Qisqartirilgan',
      motionOff: "To'liq",
      weightsTitle: 'Baholash Vaznlari',
      weightsReset: 'Asl holatga qaytarish',
      preferencesTitle: 'Shaxsiy Kino Didi',
      favoriteGenres: 'Yoqtirgan Janrlar',
      dislikedGenres: 'Yoqtirmagan Janrlar',
      providersTitle: 'Provayderlar va Kesh',
      clearCacheBtn: 'Server Keshini Tozalash',
      exportBtn: 'JSON Zaxirani Yuklab Olish',
      importBtn: 'JSON Fayldan Tiklash',
      importDropHint: "CinePick .json zaxira faylini tanlang",
      clearAllBtn: "Mahalliy Ma'lumotlarni Tozalash",
      clearConfirmHint: 'Tasdiqlash uchun yana bosing',
      guestCloudCallout: "Profil, baholar, ro'yxatlar va suhbatlaringizni Cloud SQL da saqlash uchun Google orqali kiring.",
    },
    detail: {
      closeAria: 'Oynani yopish',
      director: 'Rejissyor',
      writers: 'Ssenariy',
      screenplay: 'Ssenariy muallifi',
      story: 'Hikoya',
      countries: 'Mamlakat',
      studios: 'Studiya',
      budget: 'Byudjet',
      boxOffice: 'Kassa yig‘imi',
      awards: 'Mukofotlar va Eʼtirof',
      synopsis: 'Qisqa syujet',
      cast: 'Asosiy rollarda',
      ratingsTitle: 'Reytinglar va To‘liq Tahlil',
      yourStarTitle: 'Bahoyingiz (0.0 – 10.0)',
      yourStarHint: "Baho qo'yilganda film ko'rilgan hisoblanadi va tavsiyalarga ta'sir qiladi.",
      actionsTitle: "Ro'yxat va Baholar",
      bookmark: 'Saqlash',
      bookmarked: 'Saqlangan',
      webSources: 'Tasdiqlangan Manbalar',
      loadingDetails: "IMDb, Vikipediya, byudjet va aktyor ma'lumotlari yuklanmoqda...",
      personFilmography: 'Filmografiyasi',
      backToMovie: 'Filmga qaytish',
      expandImage: 'Rasmni kattalashtirish',
      closeLightbox: 'Rasmni yopish',
      freshLabel: 'Ijobiy',
      rottenLabel: 'Salbiy',
      positiveLabel: 'Ijobiy',
      mixedLabel: "O'rtacha",
      negativeLabel: 'Salbiy',
      topCriticsLabel: 'Top tanqidchilar',
      avgScoreLabel: "O'rtacha",
      certifiedFresh: 'Certified Fresh',
      reviewsUnit: 'taqriz',
      criticsUnit: 'tanqidchi',
      ratingsUnit: 'baho',
      usersUnit: 'foydalanuvchi',
      tomatometerSubtitle: 'Tomatometer · Tanqidchilar',
      popcornSubtitle: 'Popcornmeter · Muxlislar',
      metascoreSubtitle: 'Metascore · Tanqidchilar',
      mcUserSubtitle: 'User Score · Foydalanuvchilar',
    },
    customModal: {
      title: "Filmni O'zim Qo'shaman",
      subtitle: "Istalgan film, serial yoki multfilmni darhol qo'shing yoki bir tugma bilan webdan to'ldiring.",
      movieTitle: 'Nomi *',
      placeholder: "Masalan: Shoushenkdan qochish, Interstellar, Oppenheimer...",
      autoFill: 'Webdan topish',
      enrichOk: "Ma'lumotlar avtomatik to'ldirildi.",
      enrichMiss: "Aniq moslik topilmadi — qo'lda qo'shish mumkin.",
      enrichErr: "Izlashda xatolik bo'ldi — qo'lda qo'shish mumkin.",
      year: 'Yili (ixtiyoriy)',
      runtime: 'Davomiyligi, daqiqa (ixtiyoriy)',
      genres: 'Janrlar (ixtiyoriy)',
      overview: 'Qisqa izoh yoki syujet (ixtiyoriy)',
      overviewPlaceholder: "Nima uchun ko'rmoqchisiz...",
      targetList: "Qaysi ro'yxatga qo'shilsin?",
      submit: "Ro'yxatga qo'shish",
    },
    confirm: {
      removeMovieTitle: '"{title}" olib tashlansinmi?',
      removeMovieDesc: 'Ushbu film "{list}" ro\'yxatidan olib tashlansinmi? Baholaringiz va tomosha tarixingiz saqlanib qoladi.',
      clearListTitle: '"{list}" tozalansinmi?',
      clearListDesc: "Ro'yxatdagi barcha {count} ta film o'chirilsinmi? Shaxsiy baholaringiz saqlanib qoladi.",
      deleteListTitle: '"{list}" o\'chirilsinmi?',
      deleteListDesc: "Ushbu ro'yxat va undagi {count} ta film butunlay o'chirilsinmi?",
      unwatchRatedTitle: '"{title}" ko‘rilganlar belgisini olib tashlaysizmi?',
      unwatchRatedDesc:
        'Siz ushbu filmga {rating}/10 baho qo‘ygansiz. Ko‘rilgan belgisini olib tashlasangiz ham, {rating}/10 bahoyingiz Baholar tarixida saqlanib qoladi.',
      unwatchKeepRating: 'Bahoni saqlab olib tashlash',
      unwatchClearRating: 'Bahoni ham o‘chirish',
      confirmRemove: 'Olib tashlash',
      confirmDelete: "O'chirish",
      confirmClear: 'Hammasini tozalash',
    },
  },
} as const;
