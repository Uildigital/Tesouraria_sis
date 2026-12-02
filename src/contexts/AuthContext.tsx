import React, { createContext, useContext, useEffect, useState } from 'react';
import { Profile } from '../types';
import { apiService, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../services/apiService';
import { toast } from 'sonner';

interface AuthContextType {
  session: any | null;
  user: any | null;
  profile: Profile | null;
  loading: boolean;
  canEdit: boolean;
  signOut: () => Promise<void>;
  signIn: (user: any, token?: string) => void;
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
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    setSession(null);
    setUser(null);
    setProfile(null);
  };

  useEffect(() => {
    let isMounted = true;

    const restoreSession = async () => {
      const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      const savedUser = localStorage.getItem(USER_STORAGE_KEY);

      if (!savedToken || !savedUser) {
        clearLocalAuth();
        if (isMounted) setLoading(false);
        return;
      }

      try {
        const userData = JSON.parse(savedUser);
        if (isMounted) {
          setSession({ user: userData, token: savedToken });
          setUser(userData);
          setProfile(mapUserToProfile(userData));
        }

        // Sincroniza papel e validade da sessão diretamente com o servidor
        const me = await apiService.getMe();
        if (isMounted && me?.user) {
          localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(me.user));
          setSession({ user: me.user, token: savedToken });
          setUser(me.user);
          setProfile(mapUserToProfile(me.user));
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

  const signIn = (userData: any, token?: string) => {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    }
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
    setSession({ user: userData, token: token || localStorage.getItem(TOKEN_STORAGE_KEY) });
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
