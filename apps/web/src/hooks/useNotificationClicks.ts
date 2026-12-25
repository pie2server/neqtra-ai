import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** A tapped notification opens its page in the app that is already running. */
export function useNotificationClicks() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = ({ data }: MessageEvent) => {
      if (data?.type === 'open-link' && String(data.path).startsWith('/app')) navigate(data.path);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);
}
