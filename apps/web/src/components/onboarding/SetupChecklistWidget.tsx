import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronRight, Sparkles } from 'lucide-react';
import { useSetupProgress } from '../../hooks/useDashboard';
import { useAuthStore } from '../../store/auth';

interface SetupChecklistWidgetProps {
  onNavigate?: () => void;
}

export function SetupChecklistWidget({ onNavigate }: SetupChecklistWidgetProps) {
  const navigate = useNavigate();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const containerRef = useRef<HTMLDivElement>(null);

  const dismissKey = `neqtra_setup_checklist_dismissed_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(dismissKey) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(dismissKey) === '1');
    } catch {
      setDismissed(false);
    }
  }, [dismissKey]);

  // Close popover on click outside or Escape
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const { ready, steps, completed: completedCount, next: nextItem } = useSetupProgress();
  if (dismissed || !ready) return null;

  const items = steps.map((s, i) => ({ ...s, step: i + 1 }));
  const progressPct = (completedCount / items.length) * 100;

  const ringRadius = 9;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - completedCount / items.length);

  const handleSkip = () => {
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // ignore storage error
    }
    setOpen(false);
    setDismissed(true);
  };

  const handleSelectStep = (to: string) => {
    setOpen(false);
    onNavigate?.();
    navigate(to);
  };

  return (
    <div ref={containerRef} className="relative">
      {/* Sidebar Setup Trigger Card */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`w-full text-left flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition-all ${
          open
            ? 'bg-white border-[#111827] shadow-sm'
            : 'bg-[#F8F9FB]/80 border-[#E5E7EB] hover:border-[#D1D5DB] hover:bg-white'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Circular progress ring */}
          <svg className="h-6 w-6 shrink-0 -rotate-90" viewBox="0 0 24 24">
            <circle
              cx="12"
              cy="12"
              r={ringRadius}
              fill="none"
              stroke="#E5E7EB"
              strokeWidth="2.2"
            />
            <circle
              cx="12"
              cy="12"
              r={ringRadius}
              fill="none"
              stroke={completedCount === items.length ? '#10B981' : '#111827'}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
              className="transition-all duration-300"
            />
          </svg>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#111827] leading-tight">Setup</p>
            <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
              {nextItem ? nextItem.title : 'All steps complete'}
            </p>
          </div>
        </div>
        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#4B5563] shrink-0">
          {completedCount}/{items.length}
        </span>
      </button>

      {/* Floating Checklist Popover */}
      {open && (
        <div className="fixed left-4 right-4 top-28 lg:left-[248px] lg:right-auto lg:top-[68px] z-50 lg:w-[320px] rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_12px_32px_rgba(16,24,40,0.12)] overflow-hidden">
          {/* Header + Progress Bar */}
          <div className="px-4 pt-4 pb-3 border-b border-[#F1F3F6]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#111827]">
                Get your first agent live
              </h3>
              <span className="text-xs font-medium text-[#6B7280]">
                {completedCount}/{items.length}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#F1F3F6] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#111827] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Checklist Items */}
          <div className="p-2 space-y-1">
            {items.map((item) => {
              const isCurrent = nextItem?.id === item.id;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => handleSelectStep(item.to)}
                  className={`w-full text-left flex items-start gap-3 p-2.5 rounded-xl transition-colors ${
                    isCurrent
                      ? 'bg-[#F8F9FB] hover:bg-[#F3F4F6]'
                      : 'hover:bg-[#F8F9FB]'
                  }`}
                >
                  <span
                    className={`mt-0.5 h-5 w-5 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 border ${
                      item.done
                        ? 'bg-emerald-500 border-emerald-500 text-white'
                        : isCurrent
                          ? 'bg-white border-[#111827] text-[#111827]'
                          : 'bg-[#F3F4F6] border-[#E5E7EB] text-[#9CA3AF]'
                    }`}
                  >
                    {item.done ? <Check className="h-3 w-3" /> : item.step}
                  </span>

                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-xs font-semibold leading-snug ${
                        item.done ? 'text-[#6B7280] line-through' : 'text-[#111827]'
                      }`}
                    >
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF] mt-1 shrink-0" />
                </button>
              );
            })}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-[#F1F3F6] bg-[#FAFAFB] flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[#6B7280]">
              <Sparkles className="h-3 w-3 text-[#6B7280]" />
              Progress updates automatically
            </span>
            <button
              type="button"
              onClick={handleSkip}
              className="text-[#6B7280] hover:text-[#111827] font-medium transition-colors"
            >
              skip checklist
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
