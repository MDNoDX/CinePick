/**
 * Data-source policy.
 *
 * Authorized/documented sources (always on when configured): TMDB API, OMDb API,
 * Wikidata/Wikipedia APIs, IMDb non-commercial datasets, Gemini (with Google Search grounding).
 *
 * HTML/undocumented endpoints of Rotten Tomatoes, Metacritic and Box Office Mojo are OFF
 * unless ENABLE_UNOFFICIAL_SOURCES=true is set explicitly by the operator.
 */
export function allowUnofficialSources(): boolean {
  return process.env.ENABLE_UNOFFICIAL_SOURCES === 'true';
}

export class SourceDisabledError extends Error {
  constructor(source: string) {
    super(`${source} is disabled by the data-source policy.`);
    this.name = 'SourceDisabledError';
  }
}
