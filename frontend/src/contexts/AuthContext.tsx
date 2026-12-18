import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getCurrentUser, signOut as amplifySignOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import type { User } from '../lib/types';
import { api } from '../lib/api';

interface AuthContextValue {
  user: User | null;
  cognitoUser: { userId: string; username: string } | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  cognitoUser: null,
  loading: true,
  signOut: async () => {},
  refreshUser: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [cognitoUser, setCognitoUser] = useState<{ userId: string; username: string } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUser = async () => {
    try {
      const cu = await getCurrentUser();
      setCognitoUser({ userId: cu.userId, username: cu.username });
      const profile = await api.get<User>('/profile');
      setUser(profile);
    } catch {
      setCognitoUser(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUser();
    const unsubscribe = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signedIn') loadUser();
      if (payload.event === 'signedOut') {
        setCognitoUser(null);
        setUser(null);
        setLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const signOut = async () => {
    await amplifySignOut();
  };

  return (
    <AuthContext.Provider value={{ user, cognitoUser, loading, signOut, refreshUser: loadUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
