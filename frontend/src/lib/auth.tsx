"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getToken, Me, setToken } from "./api";

interface AuthState {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) { setMe(null); setLoading(false); return; }
    try { setMe(await api<Me>("/api/auth/me")); } catch { setMe(null); } finally { setLoading(false); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const login = async (email: string, password: string) => {
    const r = await api<{ token: string; user: Me }>("/api/auth/login", { method: "POST", json: { email, password } });
    setToken(r.token); setMe(r.user);
  };
  const register = async (email: string, password: string, displayName: string) => {
    const r = await api<{ token: string; user: Me }>("/api/auth/register", { method: "POST", json: { email, password, displayName } });
    setToken(r.token); setMe(r.user);
  };
  const logout = () => { setToken(null); setMe(null); window.location.href = "/"; };

  return <Ctx.Provider value={{ me, loading, login, register, logout, refresh }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
