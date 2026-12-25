import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { Button } from '../ui/Button';
import { useLogout } from '../../hooks/useSession';
import { useAuthStore } from '../../store/auth';

/** Shown to a signed-in account without admin rights, instead of silently going elsewhere. */
export function NoAdminAccess() {
  const email = useAuthStore((s) => s.user?.email);
  const logout = useLogout();
  return (
    <main className="min-h-screen bg-[#F8F9FB] flex flex-col items-center justify-center gap-4 px-4 text-center">
      <Shield className="h-6 w-6 text-[#6B7280]" />
      <div className="space-y-1">
        <h1 className="text-lg font-display font-bold text-[#111827]">
          This account has no admin access
        </h1>
        <p className="text-sm text-[#6B7280] break-words">You are signed in as {email}.</p>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => void logout()}>Use another account</Button>
        <Link
          to="/app"
          className="inline-flex items-center px-4 rounded-lg border border-[#E5E7EB] bg-white text-sm font-medium"
        >
          My workspace
        </Link>
      </div>
    </main>
  );
}
