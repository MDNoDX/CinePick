/**
 * Single source of truth for Gemini model ids. Override per environment:
 *   GEMINI_MODEL           - default model for Assistant / recommendations
 *   GEMINI_FAST_MODEL      - cheap fast model (titles, grounding lookups, fallback)
 */
export function getPrimaryGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
}

export function getFastGeminiModel(): string {
  return process.env.GEMINI_FAST_MODEL?.trim() || 'gemini-3.1-flash-lite';
}

/** Ordered list for a request: primary first, then the fast model as a fallback. */
export function getGeminiModelChain(preferFast = false): string[] {
  const chain = preferFast
    ? [getFastGeminiModel(), getPrimaryGeminiModel()]
    : [getPrimaryGeminiModel(), getFastGeminiModel()];
  return Array.from(new Set(chain));
}
