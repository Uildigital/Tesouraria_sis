import React, { createContext, useContext, useEffect, useState } from 'react';
import { Profile } from '../types';
import { apiService, LEGACY_TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../services/apiService';
import { toast } from 'sonner';

interface AuthContextType {
  session: any | null;
  user: any | null;
  profile: Profile | null;
  loading: boolean;
  canEdit: boolean;
  signOut: () => Promise<void>;
  signIn: (user: any) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function mapUserToProfile(userData: any): Profile {
  return {
    id: userData.id,
    organization_id: userData.organization_id,
    email: userData.email,
    full_name: userData.full_name,
    role: userData.role,
    is_active: userData.is_active !== undefined ? userData.is_active : true
  } as Profile;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<any | null>(null);
  const [user, setUser] = useState<any | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const canEdit = profile?.role === 'admin' || profile?.role === 'treasurer';

  const clearLocalAuth = () => {
    try {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    apiService.clearCache();
    setSession(null);
    setUser(null);
    setProfile(null);
  };

  useEffect(() => {
    let isMounted = true;

    const restoreSession = async () => {
      // Remove qualquer JWT legado do localStorage (autenticação agora é 100% via cookie HttpOnly)
      try {
        localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      } catch {
        // ignore
      }

      const savedUser = (() => {
        try {
          return localStorage.getItem(USER_STORAGE_KEY);
        } catch {
          return null;
        }
      })();

      if (savedUser) {
        try {
          const userData = JSON.parse(savedUser);
          if (isMounted && userData?.id) {
            setSession({ user: userData });
            setUser(userData);
            setProfile(mapUserToProfile(userData));
          }
        } catch {
          // ignore malformed cache
        }
      }

      try {
        // Valida a sessão diretamente pelo cookie HttpOnly no servidor
        const me = await apiService.getMe();
        if (isMounted && me?.user) {
          try {
            localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(me.user));
          } catch {
            // ignore
          }
          setSession({ user: me.user });
          setUser(me.user);
          setProfile(mapUserToProfile(me.user));
        } else if (isMounted) {
          clearLocalAuth();
        }
      } catch {
        if (isMounted) clearLocalAuth();
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    restoreSession();

    const handleUnauthorized = () => {
      clearLocalAuth();
      toast.error('Sua sessão expirou. Faça login novamente.');
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => {
      isMounted = false;
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, []);

  const signIn = (userData: any) => {
    try {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
    } catch {
      // ignore
    }
    apiService.clearCache();
    setSession({ user: userData });
    setUser(userData);
    setProfile(mapUserToProfile(userData));
  };

  const signOut = async () => {
    try {
      if (user) {
        await apiService.logout();
      }
    } catch (e) {
      console.error('Erro ao registrar log de saída:', e);
    }
    clearLocalAuth();
  };

  return (
    <AuthContext.Provider value={{ session, user, profile, loading, canEdit, signOut, signIn }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
