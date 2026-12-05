'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiFetch, loadStoredAuth, saveStoredAuth, type StoredAuth, type UserProfile } from './api';

interface AuthContextValue {
  user: UserProfile | null;
  accessToken: string | null;
  isReady: boolean;
  setSession: (auth: StoredAuth) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const [session, setSessionState] = useState<StoredAuth | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    setSessionState(loadStoredAuth());
    setIsReady(true);
  }, []);

  const setSession = (auth: StoredAuth) => {
    saveStoredAuth(auth);
    setSessionState(auth);
    queryClient.clear();
  };

  const logout = async () => {
    try {
      if (session?.accessToken) {
        await apiFetch('/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: session.refreshToken }),
        });
      }
    } catch {
      // Ignore logout network error
    }
    saveStoredAuth(null);
    setSessionState(null);
    queryClient.clear();
  };

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          user: session?.user ?? null,
          accessToken: session?.accessToken ?? null,
          isReady,
          setSession,
          logout,
        }}
      >
        {children}
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside Providers');
  return ctx;
}
