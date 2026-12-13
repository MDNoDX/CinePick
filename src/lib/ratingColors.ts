export function getImdbBadgeColor(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return 'bg-[var(--bg-inset)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
  if (score >= 8.0) return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35 font-bold';
  if (score >= 7.0) return 'bg-amber-500/15 text-amber-400 border-amber-500/35 font-semibold';
  if (score >= 6.0) return 'bg-blue-500/15 text-blue-400 border-blue-500/35';
  return 'bg-rose-500/15 text-rose-400 border-rose-500/35';
}

export function getRtBadgeColor(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return 'bg-[var(--bg-inset)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
  if (score >= 80) return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35 font-bold';
  if (score >= 60) return 'bg-amber-500/15 text-amber-400 border-amber-500/35 font-semibold';
  return 'bg-rose-500/15 text-rose-400 border-rose-500/35';
}

export function getMetascoreBadgeColor(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return 'bg-[var(--bg-inset)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
  if (score >= 75) return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35 font-bold';
  if (score >= 50) return 'bg-amber-500/15 text-amber-400 border-amber-500/35 font-semibold';
  return 'bg-rose-500/15 text-rose-400 border-rose-500/35';
}
