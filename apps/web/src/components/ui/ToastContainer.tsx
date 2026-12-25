import { X, CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { useToastStore } from '../../store/toast';

export function ToastContainer() {
  const { toasts, dismiss } = useToastStore();
  return (
    <div
      aria-live="polite"
      className="fixed bottom-[4.5rem] lg:bottom-4 right-4 z-[60] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]"
    >
      {toasts.map((t) => {
        const icon =
          t.variant === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : t.variant === 'error' ? (
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
          ) : t.variant === 'warning' ? (
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          ) : (
            <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
          );

        return (
          <div
            key={t.id}
            role={t.variant === 'error' ? 'alert' : undefined}
            className="bg-surface border border-line rounded-xl shadow-elevated p-3.5 flex items-start gap-3"
          >
            {icon}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-ink">{t.title}</p>
              {t.description && (
                <p className="text-xs text-ink3 mt-0.5 leading-snug break-words">{t.description}</p>
              )}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              className="text-ink4 hover:text-ink2"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
