import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { fetchMe, login as apiLogin, logoutLocal } from '../api/authApi';
import { getAccessToken } from '../api/tokenStorage';
import type { User } from '../types';
import { AuthContext } from './AuthContext';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [restoreSession] = useState(() => Boolean(getAccessToken()));
  const [loading, setLoading] = useState(restoreSession);

  const logout = useCallback(() => {
    logoutLocal();
    setUser(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const loggedIn = await apiLogin(email, password);
    setUser(loggedIn);
    return loggedIn;
  }, []);

  useEffect(() => {
    if (!restoreSession) return;
    void fetchMe()
      .then(setUser)
      .catch(() => logout())
      .finally(() => setLoading(false));
  }, [restoreSession, logout]);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
