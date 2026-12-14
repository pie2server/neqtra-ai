import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, LogOut } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';

export function ImpersonationBanner() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const { impersonation, exitImpersonation } = useAuthStore();
  const [exiting, setExiting] = useState(false);

  if (!impersonation) return null;

  const handleExit = async () => {
    setExiting(true);
    try {
      await api.post('/auth/impersonation/end', {});
    } catch {
      // Fall back to restoring local snapshot cleanly if token already expired
    } finally {
      exitImpersonation();
      setExiting(false);
      pushToast({ title: 'Customer impersonation ended', variant: 'default' });
      navigate('/admin/support');
    }
  };

  return (
    <div
      role="status"
      className="sticky top-0 z-50 bg-amber-50 border-b border-amber-300 px-4 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Eye className="h-4 w-4 text-amber-700 shrink-0" />
        <span className="font-semibold">Customer Support Inspection Mode</span>
        <span className="text-amber-800 truncate">
          Viewing <span className="font-mono font-medium">{impersonation.targetEmail}</span> in{' '}
          <span className="font-semibold">{impersonation.organizationName}</span> · Reason:{' '}
          {impersonation.reason} · Expires {new Date(impersonation.expiresAt).toLocaleTimeString()}
        </span>
      </div>
      <button
        type="button"
        disabled={exiting}
        onClick={handleExit}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-900 text-white font-medium hover:bg-amber-800 disabled:opacity-60 shrink-0"
      >
        <LogOut className="h-3.5 w-3.5" />
        {exiting ? 'Ending...' : 'Exit Impersonation'}
      </button>
    </div>
  );
}
