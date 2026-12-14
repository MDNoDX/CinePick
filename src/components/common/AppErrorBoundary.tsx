import { Component, type ReactNode } from 'react';

/** Last-resort screen instead of a blank page when rendering throws. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('CinePick render error:', error instanceof Error ? error.message : error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const uz = document.documentElement.lang === 'uz';
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--bg-canvas)] p-6 text-center">
        <p className="font-display text-lg font-semibold text-[var(--text-primary)]">
          {uz ? 'Nimadir xato ketdi' : 'Something went wrong'}
        </p>
        <p className="max-w-sm text-sm text-[var(--text-secondary)]">
          {uz
            ? "Sahifani qayta yuklang. Ro'yxatlaringiz va baholaringiz saqlanib qoladi."
            : 'Reload the page. Your lists and ratings are kept.'}
        </p>
        <button type="button" onClick={() => window.location.reload()} className="cp-accent-btn rounded-xl px-5 py-2.5 text-sm font-semibold">
          {uz ? 'Qayta yuklash' : 'Reload'}
        </button>
      </div>
    );
  }
}
