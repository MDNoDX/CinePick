# CinePick: Authentic Rating Badges, Vertical Chart Layout & Advanced Discovery

A comprehensive overhaul of CinePick to deliver hardware-level Fullscreen mode, authentic brand iconography (IMDb gold logo, Rotten Tomatoes Certified Fresh / Fresh / Splat / Popcornmeter, Metascore color badges), stacked vertical ranking lists for all major charts, a dedicated interactive Genres drawer, granular multi-provider rating filters, and high-fidelity actor and director filmographies.

---

### User Review & Critical Decisions

> [!IMPORTANT]
> The following key decisions were confirmed by the user in Phase 1:
> - **Fullscreen Activation**: Standard browser Fullscreen API (`requestFullscreen` / `exitFullscreen`) hiding browser toolbars and chrome on Mac/Windows/Linux and mobile, triggered by a dedicated header button or pressing `F`.
> - **Chart Presentation**: When browsing charts (IMDb, Metascore, Rotten Tomatoes, Box Office, Top Rated), movies are rendered as **Vertical List Rows** with rich provider metadata (reviews counts, critics vs audience, user scores, financial grosses) rather than a dense grid.
> - **Cast & Director Filmographies**: Clicking an actor or director showcases their top 6–8 highest-rated films with posters, release years, and rating badges directly below their biography.

---

## 1. Overview & Core Concept

CinePick is a high-performance cinema discovery and pairwise duel application. This update eliminates generic badges in favor of authentic studio-grade rating emblems, restructures chart navigation to match cinephile discovery expectations, provides granular multi-provider search filters, and unlocks immersion through native browser fullscreen.

```
┌────────────────────────────────────────────────────────────────────────────────┐
│  CinePick Top Navigation Bar                                                    │
│  [Logo CinePick]  [Home] [Search] [Duel] [Assistant] [Profile]  [List] [⛶ Full] │
└────────────────────────────────────────────────────────────────────────────────┘
                                  │
         ┌────────────────────────┴────────────────────────┐
         ▼                                                 ▼
┌──────────────────────────────────┐      ┌──────────────────────────────────┐
│ Discovery & Categories Bar       │      │ Charts Panel (Top Right Header)  │
│ [Trending] [Popular] [Premyera]  │      │ [IMDb] [Metascore] [Rotten Tom]  │
│ [Hidden Gems] [Plot Twist]       │      │ [Box Office] [Top Rated]         │
│ [🎭 Genres Drawer Toggle]        │      └──────────────────────────────────┘
└──────────────────────────────────┘                       │
         │                                                 ▼
         ▼                                ┌──────────────────────────────────┐
┌──────────────────────────────────┐      │ Vertical Ranked List View        │
│ Granular Filter Panel            │      │ #1 [Poster] Title · Year · Min   │
│ • Rating Providers: IMDb / RT /  │      │    [IMDb 9.0] [🍅 96%] [🍿 92%]  │
│   Metascore / Box Office Sliders │      │    [M 94] Reviews: 526 Critics   │
│ • Runtime 30m steps / Year Range │      │    [+ Watchlist Ribbon] [Rate ★] │
│ • Multi-select up to 3 genres    │      └──────────────────────────────────┘
└──────────────────────────────────┘
```

---

## 2. User Experience & Visual Design

### A. True Browser Fullscreen Mode
- Uses the HTML5 Fullscreen API on `document.documentElement` (`requestFullscreen` / `exitFullscreen`), covering the entire display without browser address bars or tabs on macOS, Windows, Linux, and Android.
- A toggle button in the header (`Maximize2` / `Minimize2` icon) shows current state.
- Pressing `F` on the keyboard (when not typing in an input or modal) toggles fullscreen instantly.
- Seamlessly integrates with mobile touch gestures and responsive layouts.

### B. Authentic Brand Logo Emblems & Visual Identity
- **IMDb**: Official yellow-gold pill/box (`bg-[#F5C518] text-black font-extrabold px-1.5 py-0.5 rounded text-[11px]`) + Score (e.g., `8.8`), with vote counts.
- **Rotten Tomatoes**:
  - *Tomatometer (Critics)*:
    - **Certified Fresh**: Certified Fresh emblem with green laurel wreath for $\ge 75\%$ with 5+ top critics.
    - **Fresh**: Ripe red tomato icon for $\ge 60\%$.
    - **Rotten**: Green splat icon (per user Screenshot 4) for $< 60\%$.
  - *Popcornmeter (Audience)*:
    - **Fresh / Upright**: Red-and-white striped popcorn bucket with golden popcorn for $\ge 60\%$.
    - **Spilled / Tipped**: Tipped/green popcorn bucket for $< 60\%$.
- **Metascore**:
  - Official square/rounded green (`#00CE7A`), yellow (`#FFCC33`), or red (`#FF0000`) badge for critic Metascore.
  - Distinct Metacritic user score badge (e.g., `8.2`).
- **Profile Ratings History & Movie Cards**:
  - All movies in Profile Rating History and Movie Cards display their verified IMDb, RT, and Metascore badges.
  - Automatic on-the-fly hydration ensures no movie displays blank/missing scores.

### C. Top Chart Tabs & Infinite Pagination
- Chart category tabs ("Top 100" suffix removed to reflect expanding catalogs):
  - **IMDb** (Top 250 with progressive loading)
  - **Metascore** (Top verified Metascore films)
  - **Rotten Tomatoes** (Certified Fresh & top Tomatometer)
  - **Box Office** (Highest-grossing films with progressive +100 batches)
  - **Top Rated** (Harmonized multi-source consensus champion list)
- Positioned in a clean segmented bar adjacent to content type selectors.
- Active chart displays as **Vertical List Rows** featuring rank numbers (`#1`, `#2`...), poster, synopsis, provider-specific details (voter counts, critic counts, revenue/budget), and interactive rating/watchlist buttons.

### D. Dedicated Genres Drawer & Refined Filters
- **Genres Button**: Positioned beside category chips; clicking toggles a dedicated, animated multi-select drawer showing all genres with active indicators.
- **Filters Overhaul**:
  - Removed "Original Language" button completely.
  - Removed single generic "Min score" dropdown.
  - Replaced with dedicated score filters for **IMDb** (7.0+, 8.0+, 8.5+), **Rotten Tomatoes** (60%+, 75%+, 90%+), **Metascore** (60+, 75+, 85+), and **Box Office** ($100M+, $500M+, $1B+).
  - Integrated **Plot Twist** into the primary category and sorting mechanisms.
  - Quick decade/year filters and 30-minute runtime step selectors.

### E. Actor & Director Filmographies in Movie Detail Modal
- Clicking any cast member or director in `MovieDetailModal` loads their bio and photo.
- Displays a dedicated grid/carousel of their **top 6–8 highest-rated films** sorted by score, with posters, release years, and rating badges.
- Users can click any film to view details or click "Back to film" to return to the original movie.

---

## 3. Key Product Decisions & Trade-Offs

1. **HTML5 Fullscreen API vs CSS Viewport Scaling**:
   - *Decision*: Combine standard `document.documentElement.requestFullscreen()` with CSS fit view.
   - *Rationale*: Hides native browser chrome on desktop and mobile, giving a true native app feel.
2. **Inline Vector SVG Logos vs Image Sprites**:
   - *Decision*: Use crisp, scalable SVG icons for Rotten Tomatoes (Certified, Fresh tomato, Splat, Popcorn bucket), IMDb gold lockup, and Metacritic badges.
   - *Rationale*: Instant rendering without network latency, pixel-perfect at any screen density (Retina/4K), and fully theme-compatible.
3. **Stacked List Layout for Charts**:
   - *Decision*: Provide vertical list rows for chart views while maintaining the 3-column card grid for search and discovery.
   - *Rationale*: Ranked lists with ranks `#1` through `#100` are best read sequentially with horizontal comparisons of metrics.

---

## 4. Technical Architecture & Implementation Steps

```
┌────────────────────────────────────────────────────────────────────────┐
│                        CinePick Client Architecture                     │
├────────────────────────────────────────────────────────────────────────┤
│  TopNav                                                                │
│  ├── Fullscreen Manager (requestFullscreen / exitFullscreen / 'F' key) │
│  └── Navigation & Theme Controls                                       │
│                                                                        │
│  SearchView                                                            │
│  ├── Category & Chart Segmented Controls (IMDb, RT, Metascore, BO)    │
│  ├── Dedicated Multi-Select Genres Drawer                              │
│  ├── Provider Score Filters (IMDb / RT / Metascore / Box Office)       │
│  ├── Vertical Chart List Component (for ranked charts)                 │
│  └── Grid Discover Cards (for category/search feeds)                   │
│                                                                        │
│  Rating Badges System (`src/lib/ratingBadges.tsx`)                     │
│  ├── ImdbBadge (Official yellow rectangle + rating)                   │
│  ├── RottenTomatoesBadge (Certified Fresh, Tomato, Splat, Popcorn)     │
│  ├── MetascoreBadge (Critic score + User score color badges)           │
│  └── Hydration Resolver (ensures no missing scores in Profile/Cards)   │
│                                                                        │
│  MovieDetailModal                                                      │
│  └── PersonProfileView                                                 │
│      ├── Bio, Photo, Birthday, Place of Birth                          │
│      └── Top 6–8 Highest Rated Films Strip                             │
└────────────────────────────────────────────────────────────────────────┘
```

### Planned Implementation Phases:
1. **Brand Badges & Visual System (`src/lib/ratingBadges.tsx`)**:
   - Implement authentic IMDb badge, Rotten Tomatoes icons (Certified Fresh, Fresh tomato, Green splat, Popcornmeter fresh, Popcornmeter spilled), and Metascore square badges.
   - Integrate across `MovieCard`, `MovieDetailModal`, `ProfileView`, and chart lists.
2. **Browser Fullscreen Wiring**:
   - Add fullscreen toggle handler using `document.documentElement.requestFullscreen()` with vendor fallbacks.
   - Add global `keydown` listener for `F` key (preventing trigger when typing in inputs).
3. **Search View & Filter Redesign**:
   - Move chart tabs (IMDb, Metascore, Rotten Tomatoes, Box Office, Top Rated) to the top header area.
   - Build vertical list row view for chart rankings with detailed breakdown metrics.
   - Implement dedicated Genres drawer with multi-select support.
   - Replace "Min Score" with multi-provider rating filters (IMDb, RT, Metacritic, Box Office).
   - Remove "Original Language" filter; refine Plot Twist and Year selectors.
4. **Actor & Director Filmography**:
   - Enhance person profile in `MovieDetailModal` to show their top 6–8 highest-rated movies with posters and scores.
5. **Verification & Testing**:
   - Run unit test suite `tests/cinepick.test.ts`, `compile_applet`, and `lint_applet`.
