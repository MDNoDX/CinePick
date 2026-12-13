# CinePick: IMDb-Style Rating System, Card Redesign, Metascore Charts & Performance Plan

An end-to-end redesign of CinePick's rating workflow, card anatomy, chart views, Duel metadata richness, and Search performance—bringing an IMDb-inspired floating rating modal, poster corner watchlist ribbon, Metascore (`M:`) integration with a dedicated Top 100 chart, domain-specific chart cards, and sub-100ms instant Search responsiveness within a cohesive Warm Cinema Amber design system.

---

## User Review & Critical Decisions

This plan synthesizes your latest design screenshots, feature specifications, and confirmed choices:

1. **IMDb-Style 10-Star + Decimal Fine-Tune Modal**: Clicking the trailing star icon (`☆` / `★ X.X`) on any card score strip opens a centered floating modal featuring a large dynamic centerpiece star, 10 interactive stars (`1–10`), a decimal fine-tune slider (`0.0–10.0`), an explicit `Baholash` (`Rate`) commit button, and `Bahoni o'chirish` (`Remove rating`).
2. **Unified Planned State via Poster `+` Ribbon (No Manual "Watched" Toggle)**: Manual `"Ko'rilgan"` (`Watched`) buttons and labels are removed across cards, menus, and detail drawers because submitting a rating automatically marks a title as watched. Clicking the top-left bookmark `+` ribbon on a poster immediately toggles adding/removing that title in the primary `"Asosiy ro'yxat"` (Planned) watchlist.
3. **Metascore (`M:`) Integration & Dedicated Metascore Top 100 Tab**: Every score row adopts the standardized order `IMDb: • RT: • M: • ☆`, accompanied by a new **Metascore Top 100** category tab in Search displaying both Critic Metascore (`0–100`) and User Score (`0.0–10`).
4. **Clean Card Anatomy vs. Rich Duel Context**: Standard cards remove the entire bottom action bar (`+ Ro'yxatga qo'shish`, Bookmark, Info buttons) and omit `"Film"`/`"Serial"` prefixes (`Year • Runtime • Primary Genre`), while **Duel cards** highlight full media type, multi-genre context, and real Box Office / Budget metrics when comparing choices.

---

## 1. Overview & Core Concept

CinePick becomes sharper, faster, and visually quieter without losing analytical depth:

- **One-Tap Watchlist & Deliberate Rating**: Discovery cards shed visual clutter—no bottom CTA bars, no redundant bookmark/info buttons, and no manual watched toggles. Users add titles directly via the top-left poster `+` ribbon, open full details by tapping the poster or title, and rate thoughtfully inside a focused IMDb-style floating overlay.
- **Four Distinct Live Ranking Charts**: **Box Office Top 100**, **IMDb Top 100**, **Rotten Tomatoes**, and **Metascore Top 100** each tailor their card body to surface the exact data that makes each ranking meaningful—never showing empty placeholders or fabricated estimates.
- **High-Speed Search & Smooth Account Continuity**: Eliminating blocking external scrape waits during Search typing cuts perceived latency dramatically, while verified JSON backup export/import, Firebase Auth, Cloud SQL PostgreSQL sync, and square avatar uploads remain seamless.

---

## 2. User Experience & Visual Design

### Design System & Surface Atmosphere
- **Cohesive Warm Cinema Amber Wash**: Maintain `#0C0C0E` obsidian canvas in dark mode and `#FAF8F4` warm paper in light mode paired with `#E59838` cinema amber accents, `#22C55E` verified freshness green, and a refined translucent top navigation backdrop with subtle amber radial gradient continuity across headers and active surfaces.
- **Typography Hierarchy**: `Plus Jakarta Sans` for crisp movie titles and chart headers, `Inter` for clean synopsis/chart metadata, and `JetBrains Mono` with `tabular-nums` for all scores (`IMDb: 8.8`, `RT: 87%`, `M: 74`), financial figures, vote counts, and timestamps.

### Component Architecture & Layout Discipline

#### A. Stripped & Balanced Movie Card Anatomy
1. **Poster Container (Left Column)**:
   - Displays high-resolution poster artwork with clean `object-cover` framing and crisp border contrast.
   - **Top-Left `+` Watchlist Ribbon Overlay**: Styled after IMDb's signature hanging bookmark ribbon. Unadded state renders a dark translucent ribbon with a crisp `+` icon; once added to the active/primary Planned watchlist, transitions smoothly (`120ms ease-out`) into filled amber/emerald accent with a `✓` icon. Tapping triggers instant watchlist toggle without opening the detail modal.
   - **Chart Rank Badge**: When browsing Top 100 charts, a compact numeric rank pill (`#1`, `#2`, etc.) sits cleanly beside/opposite the ribbon without obscuring poster faces or titles.
2. **Header & Standardized Rating Strip (Right Column)**:
   - Clicking poster or title opens the full Detail Modal directly (replacing the deleted Info icon button).
   - **Ordered Score Strip**: Rendered cleanly on one wrapping line with subtle visual separators (`•`):
     `IMDb: 8.8 • RT: 87% • M: 74 • ☆`
     - Unrated state displays an outline star (`☆`) with subtle amber hover glow and **no `"Baholash"` text label**.
     - Rated state displays a filled amber star paired with the user's score (`★ 8.5`).
   - **Minimal Metadata Row**: Omits `"Film"` / `"Serial"` prefix on standard discovery/home/search cards, showing concise `Year • Runtime • Primary Genre` (single primary genre, e.g., `2017 • 2h 44m • Ilmiy fantastika`).
   - **Zero Bottom Action Row**: The previous bottom bar (`+ Ro'yxatga qo'shish`, Bookmark, Info buttons) is completely removed, tightening card height and letting posters and chart insights breathe.

#### B. Centered IMDb-Style Floating Rating Modal
Triggered when clicking the trailing `☆` / `★` star icon on any card, Detail Modal, or Rating History row:
- **Focal Star Header**: Large centerpiece 5-point star perched atop the centered dark-translucent card (`backdrop-blur-md`), dynamically displaying `?` when unrated or the exact candidate score (`7` or `8.5`) as the user hovers/selects.
- **Modal Content**:
  - Subtle uppercase eyebrow (`BAHOLASH` / `RATE THIS`) + target movie title.
  - **10 Interactive Stars (`1`–`10`)**: Smooth hover preview highlights stars left-to-right; clicking any star locks the integer draft score.
  - **Decimal Fine-Tune Control**: Sleek compact toggle/slider right beneath the stars allowing precise `.1` increments (`0.0–10.0`) whenever fine granularity is desired (preserving CinePick's 0.0–10.0 taste engine).
  - **Explicit Commit Action (`Baholash` / `Rate`)**: Visually disabled/muted until a rating is chosen or changed from the saved value; once clicked, persists the rating, automatically marks the movie watched, triggers zero noisy toast spam, and closes cleanly (`Escape` or backdrop click also cancels without saving).
  - **Clear Action (`Bahoni o'chirish` / `Remove rating`)**: Appears cleanly beneath the commit button whenever a prior rating exists, clearing both rating and watched flag cleanly.

#### C. Chart-Specific Card Modes in Search Discovery
While every card keeps the `IMDb: • RT: • M: • ☆` rating header and `Year • Runtime • Primary Genre` subtitle, each dedicated Search chart replaces generic blurb text with chart-native metrics:
- **Box Office Top 100**: Replaces the synopsis paragraph with structured **Production Budget** and **Worldwide Box Office Revenue** rows fetched live from Box Office Mojo title summaries and Wikidata/TMDB (e.g., `Byudjet: $356 mln` • `Kassa: $2.79 mlrd`), clearly labeling missing budgets as unavailable rather than inventing figures.
- **IMDb Top 100**: Enhances the score readout with verified **IMDb vote counts** (e.g., `IMDb: 9.3 (3.1M ovoz)`) paired with award/decade context.
- **Rotten Tomatoes**: Displays **both Critic Tomatometer % AND Audience Popcornmeter %** side-by-side in crisp green/amber typography (e.g., `Tanqidchilar: 96% • Tomoshabinlar: 94%`).
- **Metascore Top 100**: Surfaces **both Metascore Critics (`0–100`) AND Metacritic User Score (`0.0–10`)** side-by-side (`Metascore: 98/100 • Foydalanuvchilar: 8.9/10`), alongside review sentiment when available.

#### D. Rich Duel Comparison Context & UI Alignment Fixes
- **Duel Cards (`Swipe` Stage)**: Unlike minimal search cards, Duel cards retain full decision-making context—media type (`Film`/`Serial`/`Multfilm`), up to 3 genres, awards, director, AND live **Production Budget & Worldwide Box Office** badges when available so head-to-head choices feel grounded.
- **Target Watchlist Selector Fix**: Correct the dropdown padding and chevron placement inside `Asosiy ro'yxat (15)` so the downward arrow sits comfortably inside the pill frame (`right-3` with generous `pr-9` text clearance) rather than hugging the border edge.
- **Smooth Profile Rating Reorder**: When updating a score inside Profile -> Rating History (now also supporting the new IMDb-style modal or inline `Saqlash` commit), the updated row highlights subtly and animates smoothly into its new sorted rank while gently scrolling to keep the moved film centered in view.

---

## 3. Key Product Decisions & Trade-Offs

- **Click-to-Open Centered Modal on Star Icon (`ustiga olib borib ezsa`)**: Hovering the star icon immediately highlights it and previews a subtle interactive state, while clicking opens the centered IMDb modal across the viewport. *Trade-off*: Opening a full backdrop-dimmed centered modal purely on passive mouse-hover would hijack pointer scrolling as the user moves across a 3-column grid; requiring a crisp click on hover ensures intentional interaction with zero accidental scroll interruption.
- **Non-Blocking Stale-While-Revalidate (SWR) Search Hydration**: Search and auto-suggest previously blocked HTTP responses for up to `650–850ms` waiting for external Rotten Tomatoes/Cinemeta HTML scrapes. Returning instant core matches (`<80ms`) first and hydrating supplemental RT/Metascore badges asynchronously in memory makes Search feel instantaneous on the very first keystroke while populating full scores silently in the cache.
- **Eliminating Manual `"Watched"` Without Breaking Saved Ratings**: Existing users with `"watched"` flags keep their watch status automatically synchronized to whether a rating exists (`rated = watched`). Removing manual `"Watched"` buttons simplifies every card and menu while ensuring Home's 6 recommendations still exclude already-rated titles upon manual refresh, navigation back to Home, or reload.
- **Zero Synthetic Box Office Budgets**: Box Office Mojo title pages provide authentic Production Budgets for most Top 100 hits; where upstream leaves a film's budget undisclosed, CinePick explicitly shows `Ma'lumot yo'q` / `Undisclosed` rather than fabricating estimates.

---

## 4. Technical Architecture & Data Strategy

```
┌────────────────────────────────────────────────────────────────────────────┐
│                           CLIENT WORKSPACE (React 19)                      │
│                                                                            │
│  ┌──────────────┐   ┌──────────────┐   ┌───────────────┐   ┌────────────┐ │
│  │ MovieCard    │   │ ImdbRating   │   │ SearchView    │   │ Duel Stage │ │
│  │ • + Ribbon   │──▶│   Modal      │   │ • Instant SWR │   │ • Budget   │ │
│  │ • IMDb·RT·M·☆│   │ • 1–10 Stars │   │ • 4 Top Charts│   │ • Gross    │ │
│  │ • Clean Meta │   │ • 0.1 Slider │   │ • Domain Cards│   │ • FullMeta │ │
│  └──────┬───────┘   │ • Rate/Clear │   └───────┬───────┘   └─────┬──────┘ │
│         │           └──────┬───────┘           │                 │        │
│         └──────────────────┴───────────────────┴────────┬────────┘        │
│                                                         ▼                 │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │ State Store (Planned + Rated=Watched) ──▶ JSON Export / Cloud Sync  │  │
│  └──────────────────────────────────┬──────────────────────────────────┘  │
└─────────────────────────────────────┼─────────────────────────────────────┘
                                      │ HTTPS / REST + Auth Bearer Token
┌─────────────────────────────────────▼─────────────────────────────────────┐
│                          EXPRESS API & DATA ENGINE                         │
│                                                                            │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │ Fast Movie Engine (SWR Non-Blocking Search + Chart Hydration Cache) │  │
│  └──┬───────────────────┬─────────────────────┬────────────────────┬───┘  │
│     │                   │                     │                    │      │
│     ▼                   ▼                     ▼                    ▼      │
│  ┌──────────┐    ┌─────────────┐       ┌─────────────┐      ┌──────────┐  │
│  │ IMDb TSV │    │ Box Office  │       │ Rotten      │      │Metacritic│  │
│  │ + Votes  │    │ Mojo Lists  │       │ Tomatoes    │      │JSON API  │  │
│  │ + Suggest│    │ + Budget    │       │ Critics +   │      │Top 100 + │  │
│  │          │    │   HTML Parse│       │ Audience    │      │User Score│  │
│  └──────────┘    └─────────────┘       └─────────────┘      └──────────┘  │
│                                                                            │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │ Cloud SQL PostgreSQL (Profiles, Lists, Ratings, Duel State, AI Chat)│  │
│  └─────────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Data Integrations & Endpoints
- **Metacritic Integration**: Integrate Metacritic's public finder JSON endpoint (`sortBy=-metaScore`, paginated to Top 100 across movies/shows) plus per-title user-score stats JSON (`user/{type}/{slug}/stats/web`) to deliver both **Metascore (`metacritic_omdb`)** and **Metacritic User Score (`metacritic_user`)** ratings along with reliable poster/IMDb ID resolution.
- **Box Office Mojo Budget Hydration**: Extend Box Office Top 100 ingestion with fast batched parsing of Box Office Mojo title hero budget & worldwide gross sections (extracting Production Budget alongside Worldwide Gross without slow Wikidata REST bottlenecks).
- **Rotten Tomatoes Audience Score & IMDb Vote Preservation**: Ensure `MovieSummary.ratings` propagates both `rotten_tomatoes_critics` and `rotten_tomatoes_audience` from the RT browse/lookup pipeline and preserves `voteCount` on `imdb_omdb` entries for IMDb Top 100 displays.
- **Unified Rating & Watch State Rules**:
  - Submitting a score inside the floating IMDb rating modal commits `personalRating` (`0.0–10.0`), sets `watchStatus = 'watched'`, updates taste signals silently (no intrusive per-score toast), and schedules Home recommendation exclusion on next visit/refresh.
  - Clicking `Remove rating` sets `personalRating = null` and shifts `watchStatus` back to `'planned'` (if present in a watchlist) or `'none'`.
  - Clicking the top-left poster `+` ribbon toggles membership in the active/primary Planned list and sets/clears `watchStatus = 'planned'` cleanly, synced across LocalStorage/IndexedDB and Cloud SQL PostgreSQL when signed in.
- **Performance, Account & Backup Verification**:
  - Eliminate synchronous external HTML awaits in instant autocomplete (`suggest`) and initial Search page returns using non-blocking SWR background cache warming.
  - Audit JSON export/import round-tripping (`movieUserStates`, multi-list Planned items, ratings, profile metadata) and Google Firebase Auth + PostgreSQL hydration latency.
