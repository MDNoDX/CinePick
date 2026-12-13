import { Check, FolderPlus, Layers, X } from 'lucide-react';
import { useState } from 'react';
import { type AppLanguage, COPY } from '../../lib/i18n';
import type { MovieList } from '../../types/movie';
import { StyledSelect } from './StyledSelect';

interface TargetListBarProps {
  lists: MovieList[];
  activeListId: string;
  lang?: AppLanguage;
  onSelectList: (listId: string) => void;
  onCreateList: (name: string) => string;
  label?: string;
}

export function TargetListBar({
  lists,
  activeListId,
  lang = 'en',
  onSelectList,
  onCreateList,
  label,
}: TargetListBarProps) {
  const t = COPY[lang];
  const resolvedLabel = label || t.common.activeListLabel;
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    onCreateList(clean);
    setNewName('');
    setCreating(false);
  };

  return (
    <div className="cp-surface flex flex-wrap items-center gap-2.5 rounded-xl px-3.5 py-2.5">
      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
        <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span>{resolvedLabel}</span>
      </div>

      <StyledSelect
        aria-label={resolvedLabel}
        value={activeListId}
        onChange={(e) => onSelectList(e.target.value)}
        className="h-9 min-w-[172px] cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none transition-colors"
      >
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name} ({l.items.length})
          </option>
        ))}
      </StyledSelect>

      {!creating ? (
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
        >
          <FolderPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>{t.common.newList}</span>
        </button>
      ) : (
        <form onSubmit={handleCreate} className="flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t.common.listNamePlaceholder}
            className="h-9 w-40 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            aria-label={t.common.createListAria}
            className="cp-accent-btn inline-flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewName('');
            }}
            aria-label={t.common.cancel}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}
    </div>
  );
}
