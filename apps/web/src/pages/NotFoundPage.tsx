import { Link } from 'react-router-dom';

/** D10: unknown paths get a real 404 instead of silently landing on the marketing home. */
export function NotFoundPage({ inApp = false }: { inApp?: boolean }) {
  return (
    <div className="min-h-[50vh] flex items-center justify-center px-4 py-16">
      <div className="max-w-sm text-center space-y-3">
        <p className="text-xs font-mono text-[#6B7280]">404</p>
        <h1 className="text-xl font-display font-bold text-[#111827]">This page doesn't exist</h1>
        <p className="text-sm text-[#6B7280]">The link may be old or mistyped.</p>
        <Link
          to={inApp ? '/app' : '/'}
          className="inline-flex h-9 items-center rounded-lg bg-[#111827] px-4 text-sm font-semibold text-white"
        >
          {inApp ? 'Go to dashboard' : 'Go to home page'}
        </Link>
      </div>
    </div>
  );
}
