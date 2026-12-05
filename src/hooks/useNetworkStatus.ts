import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';

export interface NetworkStatusState {
  isOnline: boolean;
  isOffline: boolean;
  justReconnected: boolean;
}

export function useNetworkStatus(): NetworkStatusState {
  const { isOfflineSession } = useAuth();
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const wasOfflineRef = useRef<boolean>(!browserOnline || isOfflineSession);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const handleOnline = () => {
      setBrowserOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setJustReconnected(true);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          setJustReconnected(false);
          timerRef.current = null;
        }, 4500);
      }
    };

    const handleOffline = () => {
      wasOfflineRef.current = true;
      setBrowserOnline(false);
      setJustReconnected(false);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!browserOnline || isOfflineSession) {
      wasOfflineRef.current = true;
    } else if (wasOfflineRef.current && browserOnline && !isOfflineSession) {
      wasOfflineRef.current = false;
      setJustReconnected(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setJustReconnected(false);
        timerRef.current = null;
      }, 4500);
    }
  }, [browserOnline, isOfflineSession]);

  const isOffline = !browserOnline || isOfflineSession;
  return {
    isOnline: !isOffline,
    isOffline,
    justReconnected: !isOffline && justReconnected,
  };
}
