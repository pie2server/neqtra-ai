import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { AuthUserDTO } from '@neqtra/types';
import { api } from '../lib/api';
import { isAndroid, isInstalled, isIphone, turnOffNotifications } from '../lib/phone-app';
import { useAuthStore } from '../store/auth';

/**
 * Returns the post-logout destination:
 * - Desktop Web Browser -> Landing page (`/`)
 * - Mobile, Tablet, or Installed/Desktop App (PWA standalone, Electron, Tauri, Capacitor) -> Login (`/login`)
 */
function getPostLogoutPath(): '/' | '/login' {
  if (typeof window === 'undefined') return '/';

  const ua = navigator.userAgent || '';
  const isMobileOrTabletUA =
    isIphone ||
    isAndroid ||
    /Mobi|Android|iPhone|iPad|iPod|Tablet|PlayBook|Silk|Opera Mini|IEMobile/i.test(ua);

  const isSmallOrTabletViewport = window.innerWidth <= 1024;

  const isDesktopOrInstalledApp =
    isInstalled() ||
    window.matchMedia?.('(display-mode: window-controls-overlay)')?.matches === true ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches === true ||
    /Electron/i.test(ua) ||
    '__TAURI__' in window ||
    '__TAURI_INTERNALS__' in window ||
    'Capacitor' in window;

  if (isMobileOrTabletUA || isSmallOrTabletViewport || isDesktopOrInstalledApp) {
    return '/login';
  }
  return '/';
}

/** The browser remembers the account from sign-in; this picks up what changed since, like rights. */
export function useFreshProfile() {
  const userId = useAuthStore((s) => s.user?.id);
  const setUser = useAuthStore((s) => s.setUser);
  const query = useQuery({
    queryKey: ['me', userId],
    queryFn: async () => (await api.get<{ user: AuthUserDTO }>('/auth/me')).user,
    enabled: Boolean(userId),
  });
  useEffect(() => {
    if (query.data) setUser(query.data);
  }, [query.data, setUser]);
  return query;
}

export function useLogout() {
  const navigate = useNavigate();
  return async () => {
    await turnOffNotifications().catch(() => null);
    const { refreshToken, clearSession } = useAuthStore.getState();
    // Signing out here must work without a connection too
    await api.post('/auth/logout', { refreshToken }).catch(() => null);

    const target = getPostLogoutPath();
    if (target === '/') {
      // Navigate to landing page first so ProtectedRoute/AdminRoute unmount without flashing /login
      flushSync(() => navigate('/', { replace: true, state: null }));
      clearSession();
    } else {
      flushSync(clearSession);
      navigate('/login', { replace: true, state: null });
    }
  };
}
