import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { AuthScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import { EventScreen } from './screens/EventScreen';
import { TaskDetailScreen } from './screens/TaskDetailScreen';
import { UpdatesScreen } from './screens/UpdatesScreen';
import { PeopleScreen } from './screens/PeopleScreen';
import { MoneyScreen } from './screens/MoneyScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { configureAmplify } from './config/amplify';

configureAmplify();

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000 } } });

function AppRoutes() {
  const { cognitoUser, loading } = useAuth();
  if (loading) return (
    <div className="flex items-center justify-center h-screen">
      <div className="text-center"><div className="text-4xl mb-3 animate-bounce">🎉</div><p className="text-gray-400">Loading...</p></div>
    </div>
  );
  if (!cognitoUser) return <AuthScreen />;
  return (
    <Routes>
      <Route path="/" element={<HomeScreen />} />
      <Route path="/events/:eventId" element={<EventScreen />} />
      <Route path="/events/:eventId/updates" element={<UpdatesScreen />} />
      <Route path="/events/:eventId/people" element={<PeopleScreen />} />
      <Route path="/events/:eventId/money" element={<MoneyScreen />} />
      <Route path="/tasks/:taskId" element={<TaskDetailScreen />} />
      <Route path="/profile" element={<ProfileScreen />} />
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
            <AppRoutes />
            <Toaster position="top-center" toastOptions={{ duration: 3000 }} />
          </LanguageProvider>
        </AuthProvider>
      </HashRouter>
    </QueryClientProvider>
  );
}
