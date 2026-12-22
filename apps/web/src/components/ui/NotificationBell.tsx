import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';

export function NotificationBell() {
  const { query, unread, open: openNotification } = useNotifications();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative h-8 w-8 rounded-full border border-[rgba(20,32,42,0.1)] bg-white/80 flex items-center justify-center text-[#14202a] hover:bg-white shadow-[0_2px_8px_-4px_rgba(20,32,42,0.16)] transition-colors"
        aria-label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" />
        {unread.length > 0 && (
          <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-semibold flex items-center justify-center">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-72 bg-white border border-[#E5E7EB] rounded-xl shadow-elevated p-4 z-40">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-[#111827]">Notifications</span>
            <Link
              to="/app/notifications"
              onClick={() => setOpen(false)}
              className="text-[11px] text-[#2563EB] hover:underline"
            >
              View all
            </Link>
          </div>
          {unread.length ? (
            <div className="divide-y divide-[#F1F3F6]">
              {unread.slice(0, 5).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    openNotification(n);
                  }}
                  className="block w-full text-left py-2.5 hover:bg-[#F8F9FB]"
                >
                  <span className="block text-xs font-semibold text-[#111827] truncate">{n.title}</span>
                  <span className="block text-[11px] text-[#6B7280] line-clamp-2">{n.body}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#6B7280] py-4 text-center">
              {query.isError ? 'Could not load notifications.' : 'No unread notifications.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
