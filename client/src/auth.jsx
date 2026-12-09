import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { clearApiCache } from './useApi.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = checking, null = signed out
  const [checkError, setCheckError] = useState(null); // server unreachable while checking the session

  // Only a 401 means "signed out". A network error or server error (e.g. the portal restarting)
  // must not throw the patient back to the login page: retry a few times, then offer "Try again".
  const checkSession = useCallback(async () => {
    setCheckError(null);
    setUser(undefined);
    for (let attempt = 0; ; attempt += 1) {
      try {
        setUser(await api('/auth/me'));
        return;
      } catch (err) {
        if (err.status === 401) {
          setUser(null);
          return;
        }
        if (attempt >= 2) {
          setCheckError(err);
          return;
        }
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
  }, []);

  // Admin view (opened from /admin): staff may open another patient into the same tab. When the tab comes
  // back into view, make sure it still shows the patient the session is for; otherwise reload it.
  useEffect(() => {
    if (!user?.adminView) return undefined;
    const recheck = async () => {
      if (document.hidden) return;
      try {
        const now = await api('/auth/me');
        if (now.uhid !== user.uhid || now.adminView !== user.adminView) window.location.reload();
      } catch (err) {
        if (err.status === 401) { clearApiCache(); setUser(null); }
      }
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => { document.removeEventListener('visibilitychange', recheck); window.removeEventListener('focus', recheck); };
  }, [user]);

  useEffect(() => {
    checkSession();
    setUnauthorizedHandler(() => {
      clearApiCache();
      setUser(null);
    });
  }, [checkSession]);

  const login = useCallback(async (uhid) => {
    const u = await api('/auth/login', { method: 'POST', body: { uhid } });
    clearApiCache();
    setUser(u);
  }, []);

  const logout = useCallback(async () => {
    clearApiCache();
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      clearApiCache();
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, login, logout, checkError, checkSession }), [user, login, logout, checkError, checkSession]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
