import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { CORBEL_PALETTES } from '../charts/CorbelCharts';
import { CORBEL_SHELL_THEMES, useCorbelPalette } from '../../styles/corbel-shell-theme';

/**
 * Single compact global theme control for top application headers.
 * Syncs across Customer App, standalone pages, and Platform Admin via localStorage + custom event.
 */
export function GlobalThemeControl({
  align = 'right',
  compact = false,
}: {
  align?: 'left' | 'right';
  compact?: boolean;
} = {}) {
  const [palette, setPalette] = useCorbelPalette();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const active = CORBEL_PALETTES.find((p) => p.id === palette) ?? CORBEL_PALETTES[0];
  const shell = CORBEL_SHELL_THEMES[palette];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Color theme: ${active.label}`}
        title={`Theme: ${active.label}`}
        style={{ borderColor: shell.border, color: shell.text }}
        className={`inline-flex items-center justify-center rounded-full border bg-surface/80 hover:bg-surface text-xs font-semibold shadow-[0_2px_8px_-4px_rgba(20,32,42,0.14)] transition-colors ${
          compact ? 'h-8 w-8 p-0' : 'gap-1.5 h-8 px-2.5'
        }`}
      >
        <span
          className="grid h-4 w-4 grid-cols-2 overflow-hidden rounded-full ring-1 ring-black/10 shrink-0"
          aria-hidden="true"
        >
          {active.swatches.map((hex) => (
            <i key={hex} style={{ background: hex }} />
          ))}
        </span>
        {!compact && (
          <>
            <span className="hidden lg:inline">{active.label}</span>
            <ChevronDown
              style={{ color: shell.muted }}
              className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Choose color theme"
          style={{ borderColor: shell.border }}
          className={`absolute mt-2 w-44 rounded-2xl border bg-surface/95 backdrop-blur-md p-1.5 shadow-[0_20px_48px_-18px_rgba(20,40,56,0.34),0_2px_6px_rgba(20,40,56,0.08)] z-[80] ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          <p
            style={{ color: shell.muted }}
            className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider"
          >
            Theme
          </p>
          <div className="space-y-0.5">
            {CORBEL_PALETTES.map((p) => {
              const selected = p.id === palette;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => {
                    setPalette(p.id);
                    setOpen(false);
                  }}
                  style={
                    selected
                      ? { backgroundColor: shell.activeBg, color: shell.activeText }
                      : { color: shell.text }
                  }
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    selected ? 'shadow-sm' : 'hover:bg-black/[0.05]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="grid h-4 w-4 grid-cols-2 overflow-hidden rounded-full ring-1 ring-black/15 shrink-0"
                      aria-hidden="true"
                    >
                      {p.swatches.map((hex) => (
                        <i key={hex} style={{ background: hex }} />
                      ))}
                    </span>
                    <span>{p.label}</span>
                  </span>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
