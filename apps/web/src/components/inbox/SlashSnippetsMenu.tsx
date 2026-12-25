import { useMemo, useState } from 'react';
import { Plus, Sparkles, Trash2, X } from 'lucide-react';

export interface ReplySnippet {
  id: string;
  shortcut: string;
  label: string;
  body: string;
  custom?: boolean;
}

const DEFAULT_SNIPPETS: ReplySnippet[] = [
  {
    id: 'demo',
    shortcut: 'demo',
    label: 'Book a quick demo',
    body: 'Hi {{firstName}},\n\nThanks for reaching out! Would you have 15 minutes this week for a quick walkthrough tailored to {{company}}? Happy to share a few times that work.',
  },
  {
    id: 'pricing',
    shortcut: 'pricing',
    label: 'Share pricing overview',
    body: 'Hi {{firstName}},\n\nOur plans scale with your team size and monthly volume, starting with a 14-day free trial (no card required). How many seats or mailboxes is {{company}} looking to run?',
  },
  {
    id: 'bump',
    shortcut: 'bump',
    label: 'Polite follow-up bump',
    body: 'Hi {{firstName}},\n\nJust floating this to the top of your inbox in case it got buried. Let me know if it still makes sense to connect this week!',
  },
  {
    id: 'reschedule',
    shortcut: 'reschedule',
    label: 'Reschedule meeting',
    body: 'Hi {{firstName}},\n\nNo problem at all — happy to move our call to a better time. What day and time window works best for you?',
  },
  {
    id: 'case',
    shortcut: 'case',
    label: 'Send customer proof',
    body: 'Hi {{firstName}},\n\nTeams similar to {{company}} typically cut reply turnaround to under 2 minutes while keeping full human approval control. Happy to walk through a live example!',
  },
  {
    id: 'handoff',
    shortcut: 'handoff',
    label: 'Warm specialist handoff',
    body: 'Hi {{firstName}},\n\nGreat question — I am looping in our solutions specialist so we can give {{company}} the most accurate answer right away.',
  },
];

export function resolveMergeTags(
  template: string,
  contact: {
    firstName?: string | null;
    lastName?: string | null;
    company?: string | null;
    email?: string | null;
  }
): string {
  const firstName = contact.firstName?.trim() || 'there';
  const lastName = contact.lastName?.trim() || '';
  const company = contact.company?.trim() || 'your team';
  const email = contact.email?.trim() || '';
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, firstName)
    .replace(/\{\{\s*lastName\s*\}\}/gi, lastName)
    .replace(/\{\{\s*company\s*\}\}/gi, company)
    .replace(/\{\{\s*email\s*\}\}/gi, email);
}

function loadCustomSnippets(storageKey: string): ReplySnippet[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function SlashSnippetsMenu({
  workspaceKey,
  query,
  contact,
  onSelect,
  onClose,
}: {
  workspaceKey: string;
  query: string;
  contact: {
    firstName?: string | null;
    lastName?: string | null;
    company?: string | null;
    email?: string | null;
  };
  onSelect: (resolvedText: string) => void;
  onClose: () => void;
}) {
  const storageKey = `neqtra_inbox_snippets_${workspaceKey}`;
  const [customSnippets, setCustomSnippets] = useState<ReplySnippet[]>(() =>
    loadCustomSnippets(storageKey)
  );
  const [creating, setCreating] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [label, setLabel] = useState('');
  const [body, setBody] = useState('');

  const allSnippets = useMemo(
    () => [...customSnippets, ...DEFAULT_SNIPPETS],
    [customSnippets]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allSnippets;
    return allSnippets.filter(
      (s) =>
        s.shortcut.toLowerCase().includes(q) ||
        s.label.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q)
    );
  }, [allSnippets, query]);

  const persistCustom = (next: ReplySnippet[]) => {
    setCustomSnippets(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanShortcut = shortcut.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
    if (!cleanShortcut || !body.trim()) return;
    const item: ReplySnippet = {
      id: `custom_${Date.now()}`,
      shortcut: cleanShortcut,
      label: label.trim() || `/${cleanShortcut}`,
      body: body.trim(),
      custom: true,
    };
    persistCustom([item, ...customSnippets]);
    setShortcut('');
    setLabel('');
    setBody('');
    setCreating(false);
  };

  return (
    <div className="mb-2 rounded-2xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/95 backdrop-blur-md shadow-[0_18px_40px_-18px_rgba(20,40,56,0.3)] overflow-hidden">
      <div className="px-3 py-2 border-b border-[var(--cb-line,rgba(20,32,42,0.08))] flex items-center justify-between gap-2 bg-[var(--cb-well,rgba(20,32,42,0.03))]">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--cb-text,#14202a)]">
          <Sparkles className="h-3 w-3" style={{ color: 'var(--cb-primary-ink, #1d5578)' }} />
          Quick Snippets
          <span className="text-[10px] font-normal text-[var(--cb-faint,#64748b)]">
            (auto-fills {'{{firstName}}'}, {'{{company}}'})
          </span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:bg-surface transition-colors"
          >
            <Plus className="h-3 w-3" /> {creating ? 'Back' : 'New'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close snippets"
            className="text-[var(--cb-faint,#64748b)] hover:text-[var(--cb-text,#14202a)] p-0.5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {creating ? (
        <form onSubmit={handleCreate} className="p-3 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              required
              value={shortcut}
              onChange={(e) => setShortcut(e.target.value)}
              placeholder="Shortcut (e.g. intro)"
              className="h-8 rounded-xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface px-2.5 text-xs"
            />
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Title (e.g. Intro note)"
              className="h-8 rounded-xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface px-2.5 text-xs"
            />
          </div>
          <textarea
            rows={3}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Hi {{firstName}}, ..."
            className="w-full rounded-xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface p-2.5 text-xs resize-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="h-7 px-3 rounded-full text-[11px] font-medium text-[var(--cb-muted,#4c5a65)] hover:bg-black/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-7 px-3 rounded-full bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] text-[11px] font-semibold"
            >
              Save snippet
            </button>
          </div>
        </form>
      ) : (
        <div className="max-h-48 overflow-y-auto divide-y divide-[var(--cb-line,rgba(20,32,42,0.06))]">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-[11px] text-[var(--cb-faint,#64748b)]">
              No snippet matches &ldquo;/{query}&rdquo;
            </p>
          ) : (
            filtered.map((s) => (
              <div
                key={s.id}
                className="flex items-start justify-between gap-2 px-3 py-2 hover:bg-[var(--cb-well,rgba(20,32,42,0.04))] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelect(resolveMergeTags(s.body, contact))}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--cb-primary-soft,#d6e8f5)] text-[var(--cb-primary-ink,#1d5578)]">
                      /{s.shortcut}
                    </span>
                    <span className="text-xs font-semibold text-[var(--cb-text,#14202a)] truncate">
                      {s.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--cb-muted,#4c5a65)] line-clamp-1 mt-0.5">
                    {resolveMergeTags(s.body, contact)}
                  </p>
                </button>
                {s.custom && (
                  <button
                    type="button"
                    onClick={() => persistCustom(customSnippets.filter((x) => x.id !== s.id))}
                    aria-label={`Delete snippet ${s.shortcut}`}
                    className="p-1 text-[var(--cb-faint,#64748b)] hover:text-rose-600 shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
