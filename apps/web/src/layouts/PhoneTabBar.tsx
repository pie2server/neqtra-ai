import { NavLink, useLocation } from 'react-router-dom';
import { CalendarCheck, Inbox, LayoutGrid, Menu, Sparkles } from 'lucide-react';

const TABS = [
  { to: '/app', label: 'Home', icon: LayoutGrid, end: true },
  { to: '/app/inbox', label: 'Inbox', icon: Inbox },
  { to: '/app/agents?tab=approvals', label: 'Drafts', icon: Sparkles },
  { to: '/app/meetings', label: 'Bookings', icon: CalendarCheck },
];
const item = 'flex-1 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium';

export function PhoneTabBar({ onMenu }: { onMenu: () => void }) {
  const { pathname } = useLocation();
  if (!pathname.startsWith('/app')) return null;
  return (
    <nav
      aria-label="Main pages"
      className="lg:hidden sticky bottom-0 z-30 min-h-[3.5rem] shrink-0 flex bg-white border-t border-[#E5E7EB] pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))]"
    >
      {TABS.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) => `${item} ${isActive ? 'text-[#111827]' : 'text-[#6B7280]'}`}
        >
          <Icon className="h-5 w-5" />
          {label}
        </NavLink>
      ))}
      <button type="button" onClick={onMenu} className={`${item} text-[#6B7280]`}>
        <Menu className="h-5 w-5" />
        More
      </button>
    </nav>
  );
}
