import { Link } from 'react-router-dom';
import { InstallSteps } from '../../components/InstallSteps';

/** Opened by scanning the QR code, before signing in. */
export function GetAppPage() {
  return (
    <main className="min-h-dvh grid place-items-center bg-well p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 space-y-5">
        <img src="/icons/icon-green-192.png" alt="" className="h-16 w-16 rounded-2xl border border-line" />
        <div className="space-y-1">
          <h1 className="text-lg font-display font-bold text-ink">Get Neqtra on your phone</h1>
          <p className="text-sm text-ink3">
            Answer customers and approve AI replies from anywhere. No app store needed.
          </p>
        </div>
        <InstallSteps />
        <Link to="/app" className="block text-sm font-medium text-blue-600 hover:underline">
          Continue in the browser
        </Link>
      </div>
    </main>
  );
}
