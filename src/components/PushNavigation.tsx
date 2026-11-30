import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** Notification touchée alors que l'appli est ouverte : le service worker (`public/push-sw.js`) demande l'écran à afficher. */
export function PushNavigation() {
  const navigate = useNavigate();
  useEffect(() => {
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    if (!sw) return;
    const onMessage = (e: MessageEvent<{ type?: unknown; path?: unknown } | null>) => {
      if (e.data?.type === 'chefitto:open' && typeof e.data.path === 'string' && e.data.path.startsWith('/')) void navigate(e.data.path);
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, [navigate]);
  return null;
}
