import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { useToastStore } from '../store/toast';
import { ApiClientError } from './api';

/** These pages show in place that something could not be loaded. */
const SHOWS_OWN_ERROR = new Set<unknown>([
  'ai-agents',
  'ai-approvals',
  'auth-sessions',
  'booking-calendars',
  'booking-page',
  'booking-settings',
  'conversations',
  'receptionist-calls',
  'receptionists',
  'dashboard',
  'guest-meeting',
  'guest-slots',
  'meetings',
  'notifications',
  'org-activity',
  'push-devices',
]);

const showError = (title: string, err: Error) => {
  // The sign-in ended: the sign-in page that follows says enough
  if (err instanceof ApiClientError && err.status === 401) return;
  // The page itself asks for it
  if (err instanceof ApiClientError && err.code === 'TWO_FACTOR_REQUIRED') return;
  useToastStore.getState().push({ title, description: err.message, variant: 'error' });
};

/** The safety net: whatever fails without its own message still tells the person. */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err, query) => {
      // A failed refresh keeps showing the data from before, and tries again by itself
      if (query.state.data !== undefined || query.state.errorUpdateCount > 1) return;
      if (!SHOWS_OWN_ERROR.has(query.queryKey[0])) showError('Part of this page didn’t load', err);
    },
  }),
  mutationCache: new MutationCache({
    onError: (err, _input, _context, mutation) => {
      if (mutation.options.onError || mutation.meta?.quiet) return;
      showError('That didn’t work', err);
    },
  }),
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});
