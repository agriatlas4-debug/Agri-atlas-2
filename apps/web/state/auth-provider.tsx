"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import * as api from "@/lib/api";

interface AuthContextValue {
  ready: boolean;
  user: api.AuthUser | null;
  error: string | null;
  refresh: () => Promise<void>;
  signIn: (identifier: string, password: string) => Promise<void>;
  register: (data: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    inviteCode: string;
    password: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  forgotPassword: (identifier: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function message(error: unknown): string {
  if (error instanceof api.ApiError) return error.message;
  if (error instanceof TypeError) return "Can't reach the farm server.";
  return error instanceof Error ? error.message : "Authentication failed.";
}

export function useAuth(): AuthContextValue {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth must be used inside <AuthProvider>");
  return auth;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<api.AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const session = await api.fetchAuthSession();
      api.setCsrfToken(session.csrfToken);
      setUser(session.authenticated ? session.user : null);
      setError(null);
    } catch (caught) {
      api.setCsrfToken(null);
      setUser(null);
      setError(message(caught));
      throw caught;
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);

  useEffect(() => {
    const expire = () => {
      api.setCsrfToken(null);
      setUser(null);
      setError(null);
      setReady(true);
    };
    window.addEventListener("agri:unauthorized", expire);
    return () => window.removeEventListener("agri:unauthorized", expire);
  }, []);

  const signIn = useCallback(async (identifier: string, password: string) => {
    const session = await api.signIn(identifier, password);
    api.setCsrfToken(session.csrfToken);
    setUser(session.user);
    setError(null);
    setReady(true);
  }, []);

  const register = useCallback(async (data: Parameters<AuthContextValue["register"]>[0]) => {
    const session = await api.registerAccount(data);
    api.setCsrfToken(session.csrfToken);
    setUser(session.user);
    setError(null);
    setReady(true);
  }, []);

  const signOut = useCallback(async () => {
    await api.signOut();
    api.setCsrfToken(null);
    setUser(null);
    setError(null);
  }, []);

  const forgotPassword = useCallback(async (identifier: string) => {
    const result = await api.forgotPassword(identifier);
    return result.message;
  }, []);

  const resetPassword = useCallback(async (token: string, password: string) => {
    await api.resetPassword(token, password);
  }, []);

  const value = useMemo(
    () => ({ ready, user, error, refresh, signIn, register, signOut, forgotPassword, resetPassword }),
    [ready, user, error, refresh, signIn, register, signOut, forgotPassword, resetPassword],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
