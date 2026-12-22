import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  LayoutDashboard,
  Inbox,
  Users,
  Kanban,
  Bot,
  Workflow,
  BookOpen,
  Calendar,
  BarChart3,
  Plug,
  Settings,
  Smartphone,
  CreditCard,
  KeyRound,
} from 'lucide-react';

const COMMANDS = [
  { label: 'Overview Dashboard', path: '/app', icon: LayoutDashboard, group: 'Navigation' },
  { label: 'Unified Inbox', path: '/app/inbox', icon: Inbox, group: 'Navigation' },
  { label: 'Leads CRM', path: '/app/leads', icon: Users, group: 'Navigation' },
  { label: 'Sales Pipeline', path: '/app/pipeline', icon: Kanban, group: 'Navigation' },
  { label: 'AI Agents', path: '/app/agents', icon: Bot, group: 'Automation' },
  { label: 'Workflows & Follow-ups', path: '/app/automations', icon: Workflow, group: 'Automation' },
  { label: 'Knowledge Base', path: '/app/knowledge', icon: BookOpen, group: 'Automation' },
  { label: 'Bookings', path: '/app/meetings', icon: Calendar, group: 'Sales' },
  { label: 'Analytics & Reports', path: '/app/analytics', icon: BarChart3, group: 'Sales' },
  { label: 'Integrations', path: '/app/integrations', icon: Plug, group: 'Settings' },
  { label: 'Billing & Subscription', path: '/app/billing', icon: CreditCard, group: 'Settings' },
  { label: 'Phone App & Notifications', path: '/app/phone', icon: Smartphone, group: 'Settings' },
  { label: 'API Keys', path: '/app/api-keys', icon: KeyRound, group: 'Settings' },
  { label: 'Organization & Workspace Settings', path: '/app/settings', icon: Settings, group: 'Settings' },
];

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) onClose();
      } else if (e.key === 'Escape' && open) {
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  const filtered = COMMANDS.filter((c) =>
    c.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-[#111827]/30 backdrop-blur-[1px] flex items-start justify-center pt-[14vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-xl shadow-elevated overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 h-12 border-b border-[#E5E7EB]">
          <Search className="h-4 w-4 text-[#9CA3AF]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to module, workspace, or settings..."
            className="flex-1 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
          />
          <kbd className="text-[11px] font-mono text-[#6B7280] bg-[#F3F4F6] px-1.5 py-0.5 rounded border border-[#E5E7EB]">
            ESC
          </kbd>
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="text-xs text-[#6B7280] text-center py-8">No matching commands found.</p>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  onClick={() => {
                    navigate(item.path);
                    setQuery('');
                    onClose();
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-[#374151] hover:bg-[#F1F3F6] hover:text-[#111827] transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 text-[#6B7280]" />
                    {item.label}
                  </span>
                  <span className="text-[11px] text-[#9CA3AF]">{item.group}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
