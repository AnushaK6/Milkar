import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';

interface EventPreview { eventId: string; name: string; date: string; place: string; startDate?: string; endDate?: string; description?: string; status?: string; memberStatus?: string | null; role?: string | null; }

// Handles deep links from invite URLs: /#/join/XXXXXX
// If the user is signed in, looks up the event and joins immediately.
// If not signed in, they reach the AuthScreen first; after sign-in they're
// redirected back here via the same URL.
export function JoinScreen() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const { cognitoUser, loading: authLoading } = useAuth();
  const [preview, setPreview] = useState<EventPreview | null>(null);
  const [lookupError, setLookupError] = useState('');

  // Look up the event as soon as we have credentials
  useEffect(() => {
    if (authLoading || !cognitoUser || !code) return;
    api.get<EventPreview>(`/events/join/${code.toUpperCase()}`)
      .then(setPreview)
      .catch(() => setLookupError('Invalid invite link. Ask the organiser for a new one.'));
  }, [code, cognitoUser, authLoading]);

  const joinMutation = useMutation({
    mutationFn: () => api.post<{ message: string; status?: string; role?: string }>(`/events/${preview!.eventId}/join`),
    onSuccess: (data) => {
      if (data.status === 'pending') {
        toast.success('Join request sent — waiting for admin approval');
        navigate(`/events/${preview!.eventId}`);
      } else {
        toast.success('You joined the event!');
        navigate(`/events/${preview!.eventId}`);
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center">
        <div className="text-center"><div className="text-4xl mb-3 animate-bounce">🎉</div><p className="text-gray-400">Loading…</p></div>
      </div>
    );
  }

  // Not signed in — AuthScreen will render instead (App.tsx gates on cognitoUser)
  // but save the intended destination so we could come back (hash routing means
  // the URL is preserved through sign-in naturally)
  if (!cognitoUser) return null;

  if (lookupError) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-6 w-full max-w-sm text-center space-y-4">
          <div className="text-4xl">😕</div>
          <p className="font-semibold text-gray-800">{lookupError}</p>
          <button onClick={() => navigate('/')} className="btn-primary w-full">Go home</button>
        </div>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center">
        <div className="text-center"><div className="text-4xl mb-3 animate-bounce">🎉</div><p className="text-gray-400">Looking up event…</p></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg p-6 w-full max-w-sm space-y-5">
        <div className="text-center">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-3xl shadow-lg shadow-indigo-200 mb-3">🎪</div>
          <p className="text-xs uppercase tracking-wider font-semibold text-indigo-500">You're invited to</p>
          <h1 className="text-xl font-bold text-gray-900 mt-1">{preview.name}</h1>
          <p className="text-sm text-gray-500 mt-1">
            {(preview.startDate || preview.date || '').slice(0, 10)}
            {preview.endDate && preview.endDate.slice(0, 10) !== (preview.startDate || preview.date || '').slice(0, 10) ? ` → ${preview.endDate.slice(0, 10)}` : ''}
            {preview.place ? ` · ${preview.place}` : ''}
          </p>
          {preview.description && <p className="text-sm text-gray-600 mt-3">{preview.description}</p>}
        </div>

        {preview.status === 'ended' ? (
          <p className="text-sm text-center bg-gray-50 text-gray-600 rounded-xl p-3">This event has already ended.</p>
        ) : preview.memberStatus === 'approved' ? (
          <button onClick={() => navigate(`/events/${preview.eventId}`)} className="btn-primary w-full">You're already in — open event</button>
        ) : preview.memberStatus === 'pending' ? (
          <div className="text-sm text-center bg-amber-50 text-amber-800 rounded-xl p-3">
            ⏳ Your request is waiting for an admin to approve it. We'll notify you.
          </div>
        ) : preview.memberStatus === 'invited' ? (
          <>
            <p className="text-sm text-gray-600 text-center">You've been invited — joining accepts the invite.</p>
            <button onClick={() => joinMutation.mutate()} disabled={joinMutation.isPending} className="btn-festive w-full">
              {joinMutation.isPending ? 'Joining…' : 'Accept & join'}
            </button>
          </>
        ) : (
          <>
            {(preview.memberStatus === 'removed' || preview.memberStatus === 'left') && (
              <p className="text-xs text-center text-gray-500">You were in this event before — an admin will need to approve you again.</p>
            )}
            <p className="text-sm text-gray-600 text-center">
              Tap below to ask to join. An admin checks your name and approves you — you'll get a notification.
            </p>
            <button
              onClick={() => joinMutation.mutate()}
              disabled={joinMutation.isPending}
              className="btn-primary w-full"
            >
              {joinMutation.isPending ? 'Sending request…' : 'Request to join'}
            </button>
          </>
        )}
        <button onClick={() => navigate('/')} className="w-full text-sm text-gray-400 text-center">
          {preview.memberStatus === 'approved' || preview.status === 'ended' ? 'Go home' : 'Not now'}
        </button>
      </div>
    </div>
  );
}
