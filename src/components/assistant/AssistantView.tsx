import {
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Menu,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { type AppLanguage, COPY } from '../../lib/i18n';
import type { AssistantConversation, MovieList, MovieSummary } from '../../types/movie';
import { StyledSelect } from '../common/StyledSelect';

interface AssistantViewProps {
  lang: AppLanguage;
  conversations: AssistantConversation[];
  activeConversationId: string | null;
  streamingConvId: string | null;
  lists: MovieList[];
  activeListId: string;
  spoilerFree: boolean;
  onToggleSpoilerFree: () => void;
  initialPrompt?: string;
  onConsumeInitialPrompt?: () => void;
  getKnownMovie: (id: string | null) => MovieSummary | null;
  onSelectList: (listId: string) => void;
  onCreateConversation: (title?: string, listId?: string | null) => string;
  onSelectConversation: (convId: string) => void;
  onRenameConversation: (convId: string, title: string) => void;
  onDeleteConversation: (convId: string) => void;
  onSendMessage: (
    prompt: string,
    options?: {
      conversationId?: string | null;
      allowNewSuggestions?: boolean;
      listId?: string | null;
      regenerateFromMessageId?: string;
    }
  ) => Promise<void>;
  onStopGeneration: () => void;
  onOpenDetails: (movieId: string) => void;
}

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-xs text-[var(--accent)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function FormattedMarkdown({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2 text-sm leading-relaxed text-[var(--text-primary)]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="font-display text-sm font-bold text-[var(--text-primary)] pt-1">
              {renderInlineMarkdown(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          const headingText = line.slice(3).trim();
          const isFacts = /verified facts|tasdiqlangan ma/i.test(headingText);
          const isAnalysis = /ai analysis|ai tahlil/i.test(headingText);
          if (isFacts) {
            return (
              <div
                key={idx}
                className="flex items-center gap-1.5 border-b border-[var(--success)]/30 pb-1 pt-1.5 text-xs font-bold uppercase tracking-wider text-[var(--success)]"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>{headingText}</span>
              </div>
            );
          }
          if (isAnalysis) {
            return (
              <div
                key={idx}
                className="flex items-center gap-1.5 border-b border-[var(--accent)]/30 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-[var(--accent)]"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>{headingText}</span>
              </div>
            );
          }
          return (
            <h3 key={idx} className="font-display text-base font-bold text-[var(--text-primary)] pt-1">
              {renderInlineMarkdown(headingText)}
            </h3>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
              <span className="flex-1">{renderInlineMarkdown(line.slice(2))}</span>
            </div>
          );
        }
        const numMatch = line.match(/^(\d+\.)\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="font-mono-num font-semibold text-[var(--accent)] shrink-0">
                {numMatch[1]}
              </span>
              <span className="flex-1">{renderInlineMarkdown(numMatch[2])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function AssistantView({
  lang,
  conversations,
  activeConversationId,
  streamingConvId,
  lists,
  activeListId,
  spoilerFree,
  onToggleSpoilerFree,
  initialPrompt = '',
  onConsumeInitialPrompt,
  getKnownMovie,
  onSelectList,
  onCreateConversation,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onSendMessage,
  onStopGeneration,
  onOpenDetails,
}: AssistantViewProps) {
  const t = COPY[lang];
  const [composerText, setComposerText] = useState(initialPrompt);
  const [allowExternal, setAllowExternal] = useState(true);
  const [threadFilter, setThreadFilter] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const activeConv =
    conversations.find((c) => c.id === activeConversationId) || conversations[0] || null;
  const isStreaming = Boolean(streamingConvId);

  useEffect(() => {
    if (initialPrompt) {
      setComposerText(initialPrompt);
      onConsumeInitialPrompt?.();
      textareaRef.current?.focus();
    }
  }, [initialPrompt, onConsumeInitialPrompt]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages.length, activeConv?.messages[activeConv.messages.length - 1]?.content]);

  const filteredConversations = threadFilter.trim()
    ? conversations.filter((c) =>
        c.title.toLowerCase().includes(threadFilter.trim().toLowerCase())
      )
    : conversations;

  const handleSend = async (overrideText?: string) => {
    const clean = (overrideText ?? composerText).trim();
    if (!clean || isStreaming) return;
    if (!overrideText) setComposerText('');
    await onSendMessage(clean, {
      conversationId: activeConv?.id ?? null,
      allowNewSuggestions: allowExternal,
      listId: activeListId,
    });
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard error
    }
  };

  const handleRegenerate = async (assistantMessageId: string) => {
    if (!activeConv || isStreaming) return;
    const idx = activeConv.messages.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const precedingUser = [...activeConv.messages.slice(0, idx)]
      .reverse()
      .find((m) => m.role === 'user');
    if (!precedingUser) return;
    await onSendMessage(precedingUser.content, {
      conversationId: activeConv.id,
      allowNewSuggestions: allowExternal,
      listId: activeListId,
      regenerateFromMessageId: assistantMessageId,
    });
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col gap-3 p-3">
      <button
        type="button"
        onClick={() => {
          onCreateConversation(undefined, activeListId);
          setSidebarOpen(false);
        }}
        className="cp-accent-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold"
      >
        <MessageSquarePlus className="h-4 w-4" />
        <span>{t.assistant.newChat}</span>
      </button>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="text"
          value={threadFilter}
          onChange={(e) => setThreadFilter(e.target.value)}
          placeholder={t.assistant.searchThreads}
          className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
        {filteredConversations.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-[var(--text-muted)]">
            {t.assistant.noThreads}
          </p>
        ) : (
          filteredConversations.map((conv) => {
            const active = conv.id === activeConv?.id;
            const isEditing = editingConvId === conv.id;
            return (
              <div
                key={conv.id}
                className={`group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[var(--accent)]/40'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isEditing ? (
                  <form
                    className="flex flex-1 items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      onRenameConversation(conv.id, editingTitle);
                      setEditingConvId(null);
                    }}
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => setEditingConvId(null)}
                      className="h-7 w-full rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)] focus:outline-none"
                    />
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        setSidebarOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate text-left font-medium"
                    >
                      {conv.title}
                    </button>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        aria-label={t.assistant.renameChat}
                        onClick={() => {
                          setEditingConvId(conv.id);
                          setEditingTitle(conv.title);
                        }}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={t.assistant.deleteChat}
                        onClick={() => onDeleteConversation(conv.id)}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="cp-surface relative flex h-[calc(100vh-8.5rem)] min-h-[540px] overflow-hidden rounded-2xl mb-16 md:mb-4">
      {/* Desktop Conversation Sidebar */}
      <aside className="hidden md:block w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-(--z-modal) flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="cp-surface relative z-10 w-72 h-full border-r border-[var(--border-subtle)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
              <span className="font-display text-sm font-semibold">{t.assistant.title}</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label={t.common.close}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Chat Pane */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar inside Chat */}
        <div className="cp-hero-glow flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label={t.assistant.title}
              className="md:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)]"
            >
              <Menu className="h-4 w-4" />
            </button>
            <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="font-display truncate text-sm font-semibold text-[var(--text-primary)]">
              {activeConv ? activeConv.title : t.assistant.title}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <StyledSelect
              aria-label={t.common.activeListLabel}
              value={activeListId}
              onChange={(e) => onSelectList(e.target.value)}
              wrapperClassName="max-w-[165px]"
              className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none truncate"
            >
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.items.length})
                </option>
              ))}
            </StyledSelect>

            <button
              type="button"
              onClick={onToggleSpoilerFree}
              aria-pressed={spoilerFree}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                spoilerFree
                  ? 'border-[var(--success)]/45 bg-emerald-500/12 text-[var(--success)]'
                  : 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent)]'
              }`}
            >
              {spoilerFree ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>
                {spoilerFree ? t.assistant.spoilerFreeLabel : t.assistant.spoilersAllowedLabel}
              </span>
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={allowExternal}
                onChange={(e) => setAllowExternal(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
              />
              <span className="hidden sm:inline">{t.assistant.allowExternal}</span>
            </label>
          </div>
        </div>

        {/* Scrollable Message Thread */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-6">
            {!activeConv || activeConv.messages.length === 0 ? (
              <div className="cp-hero-glow flex min-h-[280px] flex-col items-center justify-center rounded-2xl text-center space-y-5 py-8">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="max-w-md">
                  <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                    {t.assistant.emptyHeading}
                  </h2>
                </div>
                <div className="flex flex-wrap justify-center gap-2 max-w-2xl">
                  {t.assistant.prompts.map((prompt, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSend(prompt)}
                      className="cp-inset rounded-xl px-3.5 py-2 text-xs text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeConv.messages.map((msg) => {
                const isUser = msg.role === 'user';
                const recIds = msg.recommendedMovieIds || [];
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3 ${
                        isUser
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-medium'
                          : msg.error
                          ? 'border border-red-500/40 bg-red-500/10 text-[var(--danger)] text-sm'
                          : 'cp-inset w-full'
                      }`}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      ) : msg.streaming && !msg.content ? (
                        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                          <span>{t.assistant.researching}</span>
                        </div>
                      ) : (
                        <FormattedMarkdown text={msg.content} />
                      )}
                    </div>

                    {/* Clickable Recommended Movie Mini-Cards */}
                    {!isUser && recIds.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {recIds.map((id) => {
                          const m = getKnownMovie(id);
                          if (!m) return null;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => onOpenDetails(id)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:border-[var(--accent)]"
                            >
                              <Info className="h-3.5 w-3.5" />
                              <span>
                                {m.title} {m.releaseYear ? `(${m.releaseYear})` : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Message Action Row (Copy / Regenerate / Retry) */}
                    {!isUser && !msg.streaming && msg.content && (
                      <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--success)]" />
                              <span>{t.assistant.copied}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>{t.assistant.copy}</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRegenerate(msg.id)}
                          disabled={isStreaming}
                          className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>{msg.error ? t.assistant.retry : t.assistant.regenerate}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <div ref={scrollEndRef} />
          </div>
        </div>

        {/* Single Clean Bottom Multiline Composer */}
        <div className="border-t border-[var(--border-subtle)] p-3 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="mx-auto flex max-w-3xl items-end gap-2"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={t.assistant.placeholder}
              className="min-h-[44px] max-h-36 flex-1 resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopGeneration}
                aria-label={t.assistant.stop}
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-inset)] px-4 text-xs font-semibold text-[var(--text-primary)]"
              >
                <Square className="h-3.5 w-3.5 fill-current text-[var(--danger)]" />
                <span>{t.assistant.stop}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!composerText.trim()}
                aria-label={t.assistant.send}
                className="cp-accent-btn inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
