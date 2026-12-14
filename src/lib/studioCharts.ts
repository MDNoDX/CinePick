import type {
  DiscoverFilters,
  StudioChartDecade,
  StudioChartProvider,
  StudioChartSection,
} from '../types/movie';

/**
 * Provider-specific chart navigation. Each provider lists the sections that are backed by a
 * real, authorized data source, plus sections that the product would want but that no licensed
 * source supplies today. Unsupported sections are reported, never rendered as working tabs.
 */
export interface StudioChartConfig {
  provider: StudioChartProvider;
  category: DiscoverFilters['category'];
  sections: StudioChartSection[];
  unsupported: UnsupportedStudioSection[];
  decades: StudioChartDecade[];
}

export type UnsupportedStudioSection =
  | 'imdb_popular'
  | 'imdb_top250'
  | 'rt_popcornmeter'
  | 'rt_top_critics'
  | 'rt_certified_fresh'
  | 'rt_audience_favorites'
  | 'mc_user_score'
  | 'mc_most_user_ratings'
  | 'mc_must_see';

export const STUDIO_DECADES: StudioChartDecade[] = [
  'all',
  '2020s',
  '2010s',
  '2000s',
  '1990s',
  '1980s',
  '1970s',
  'classic',
];

export const STUDIO_CHARTS: Record<StudioChartProvider, StudioChartConfig> = {
  imdb: {
    provider: 'imdb',
    category: 'imdb_top_100',
    sections: ['imdb_top_rated', 'imdb_most_votes'],
    unsupported: ['imdb_popular', 'imdb_top250'],
    decades: STUDIO_DECADES,
  },
  rotten_tomatoes: {
    provider: 'rotten_tomatoes',
    category: 'rotten_tomatoes',
    sections: ['rt_tomatometer', 'rt_most_reviewed'],
    unsupported: ['rt_popcornmeter', 'rt_top_critics', 'rt_certified_fresh', 'rt_audience_favorites'],
    decades: STUDIO_DECADES,
  },
  metascore: {
    provider: 'metascore',
    category: 'metascore_top_100',
    sections: ['mc_metascore', 'mc_most_reviews'],
    unsupported: ['mc_user_score', 'mc_most_user_ratings', 'mc_must_see'],
    decades: STUDIO_DECADES,
  },
};

export function studioProviderForCategory(
  category: DiscoverFilters['category']
): StudioChartProvider | null {
  if (category === 'imdb_top_100') return 'imdb';
  if (category === 'rotten_tomatoes') return 'rotten_tomatoes';
  if (category === 'metascore_top_100') return 'metascore';
  return null;
}

export function decadeRange(decade: StudioChartDecade): { from: number; to: number } | null {
  switch (decade) {
    case '2020s':
      return { from: 2020, to: 2029 };
    case '2010s':
      return { from: 2010, to: 2019 };
    case '2000s':
      return { from: 2000, to: 2009 };
    case '1990s':
      return { from: 1990, to: 1999 };
    case '1980s':
      return { from: 1980, to: 1989 };
    case '1970s':
      return { from: 1970, to: 1979 };
    case 'classic':
      return { from: 0, to: 1969 };
    default:
      return null;
  }
}

export const STUDIO_SECTION_IDS: StudioChartSection[] = [
  'imdb_top_rated',
  'imdb_most_votes',
  'rt_tomatometer',
  'rt_most_reviewed',
  'mc_metascore',
  'mc_most_reviews',
];

export function isStudioSectionForProvider(
  provider: StudioChartProvider,
  section: string
): section is StudioChartSection {
  return (STUDIO_CHARTS[provider].sections as string[]).includes(section);
}
