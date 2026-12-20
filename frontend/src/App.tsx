import { useEffect, useLayoutEffect } from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { AutoTranslate } from './components/AutoTranslate';
import { PersonSheetProvider } from './components/PersonSheet';
import { EventGate } from './components/EventGate';
import { LogoMark } from './components/Logo';
import { AuthScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import { EventScreen } from './screens/EventScreen';
import { EventSummaryScreen } from './screens/EventSummaryScreen';
import { JoinScreen } from './screens/JoinScreen';
import { TaskDetailScreen } from './screens/TaskDetailScreen';
import { UpdatesScreen } from './screens/UpdatesScreen';
import { PeopleScreen } from './screens/PeopleScreen';
import { MoneyScreen } from './screens/MoneyScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { InboxScreen } from './screens/InboxScreen';
import { configureAmplify } from './config/amplify';
import { restoreQueryCache, persistQueryCache, setCacheOwner, refetchWhenTranslated } from './lib/queryCache';
import { Hub } from 'aws-amplify/utils';
import { signInWithRedirect } from 'aws-amplify/auth';

configureAmplify();

// First Google sign-in for someone who already has an email/password account:
// Cognito links the two, then rejects that one attempt with "Already found an
// entry for username". Retrying once signs them straight into their account.
Hub.listen('auth', ({ payload }) => {
  if (payload.event !== 'signInWithRedirect_failure') return;
  const msg = String((payload as { data?: { error?: { message?: string } } }).data?.error?.message || '');
  const key = 'milkar.googleRetry';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (/already found an entry/i.test(msg) && Date.now() - last > 120000) {
    sessionStorage.setItem(key, String(Date.now()));
    signInWithRedirect({ provider: 'Google' }).catch(() => {});
  }
});

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000, gcTime: 24 * 3600 * 1000 } } });
restoreQueryCache(queryClient);
persistQueryCache(queryClient);
refetchWhenTranslated(queryClient);

const PENDING_JOIN_KEY = 'milkar.pendingJoin';

function AppRoutes() {
  const { cognitoUser, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Invite links (/#/join/CODE) must survive sign-up / sign-in, including the
  // Google redirect round-trip which drops the hash. Remember the code while
  // signed out, then resume the join once a session exists.
  useEffect(() => {
    const m = location.pathname.match(/^\/join\/([A-Za-z0-9]+)/);
    if (!cognitoUser && m) localStorage.setItem(PENDING_JOIN_KEY, m[1].toUpperCase());
    if (cognitoUser && !loading) {
      const pending = localStorage.getItem(PENDING_JOIN_KEY);
      if (pending) {
        localStorage.removeItem(PENDING_JOIN_KEY);
        if (!m) navigate(`/join/${pending}`, { replace: true });
      }
    }
  }, [cognitoUser, loading, location.pathname, navigate]);

  // Cached data belongs to one account: drop it on sign-out or a different
  // sign-in (layout effect: runs before anything is painted)
  useLayoutEffect(() => {
    if (!loading) setCacheOwner(queryClient, cognitoUser?.userId || null);
  }, [loading, cognitoUser?.userId]);

  if (loading) return (
    <div className="flex items-center justify-center h-screen">
      <div className="text-center"><div className="mb-3 animate-pulse inline-block"><LogoMark size={56} /></div><p className="text-gray-400 text-sm">Loading…</p></div>
    </div>
  );
  if (!cognitoUser) {
    const m = location.pathname.match(/^\/join\/([A-Za-z0-9]+)/);
    return <AuthScreen joinCode={m?.[1]?.toUpperCase() || localStorage.getItem(PENDING_JOIN_KEY) || undefined} />;
  }
  return (
    <Routes>
      <Route path="/" element={<HomeScreen />} />
      <Route path="/join/:code" element={<JoinScreen />} />
      <Route path="/events/:eventId" element={<EventGate><EventScreen /></EventGate>} />
      <Route path="/events/:eventId/summary" element={<EventGate><EventSummaryScreen /></EventGate>} />
      <Route path="/events/:eventId/updates" element={<EventGate><UpdatesScreen /></EventGate>} />
      <Route path="/events/:eventId/people" element={<EventGate><PeopleScreen /></EventGate>} />
      <Route path="/events/:eventId/money" element={<EventGate><MoneyScreen /></EventGate>} />
      <Route path="/tasks/:taskId" element={<TaskDetailScreen />} />
      <Route path="/profile" element={<ProfileScreen />} />
      <Route path="/inbox" element={<InboxScreen />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <AuthProvider>
          <LanguageProvider>
            <AutoTranslate />
            <PersonSheetProvider>
              <AppRoutes />
            </PersonSheetProvider>
            <Toaster position="top-center" toastOptions={{ duration: 3000 }} />
          </LanguageProvider>
        </AuthProvider>
      </HashRouter>
    </QueryClientProvider>
  );
}
