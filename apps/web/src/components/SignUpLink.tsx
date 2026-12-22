import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../store/auth';

/** Invites visitors to sign up; whoever is already signed in gets to their dashboard instead. */
export function SignUpLink({
  className,
  children = 'Sign up',
  icon,
}: {
  className?: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken && s.user));
  return (
    <Link to={signedIn ? '/app' : '/register'} className={className}>
      {signedIn ? 'Open Dashboard' : children} {icon}
    </Link>
  );
}
