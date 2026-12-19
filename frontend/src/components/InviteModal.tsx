import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X, Copy, MailPlus, Link2, Check, AlertTriangle, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { Event } from '../lib/types';

interface Props {
  event: Event;
  onClose: () => void;
  onMembersChanged?: () => void;
}

type InviteStatus = 'added' | 'sent' | 'failed';

interface InviteResult {
  email: string;
  status: InviteStatus;
  reason?: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Manage sharing in one place: add invitees one by one, confirm before emailing
// people without accounts, see per-person Sent/Failed/Added status, revoke any
// invite, and copy the share link/code.
export function InviteModal({ event, onClose, onMembersChanged }: Props) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const [results, setResults] = useState<InviteResult[]>([]);
  const [confirmNewAccounts, setConfirmNewAccounts] = useState<string[] | null>(null);

  const doInvite = useMutation({
    mutationFn: (emails: string[]) =>
      api.post<{ invitedEmails: string[]; addedImmediately: number; delivery: Array<{ email: string; delivered: boolean; reason: string | null }> }>(
        `/events/${event.eventId}/invite`,
        { emails },
      ),
    onSuccess: (res, emails) => {
      const delivery = res.delivery || [];
      const out: InviteResult[] = emails.map((email) => {
        const d = delivery.find((x) => x.email === email);
        if (d) return { email, status: d.delivered ? 'sent' : 'failed', reason: d.reason };
        return { email, status: 'added' }; // no delivery entry ⇒ existing account, added now
      });
      setResults((prev) => [
        ...prev.filter((r) => !emails.includes(r.email)),
        ...out,
      ]);
      setPending([]);
      setConfirmNewAccounts(null);
      if (delivery.some((d) => !d.delivered)) {
        toast('Some invites could not be emailed (SES sandbox) — share the code/link instead.', { icon: '⚠️' });
      } else {
        toast.success(`${emails.length} invite(s) processed`);
      }
      onMembersChanged?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const revokeMutation = useMutation({
    mutationFn: (email: string) =>
      api.delete(`/events/${event.eventId}/invite`, { email }),
    onSuccess: (_d, email) => {
      setResults((prev) => prev.filter((r) => r.email !== email));
      toast.success(`Invite revoked for ${email}`);
      onMembersChanged?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addPending = () => {
    const email = draft.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) { toast.error('Enter a valid email'); return; }
    setPending((p) => (p.includes(email) ? p : [...p, email]));
    setDraft('');
  };

  const sendAll = (emails: string[]) => doInvite.mutate(emails);

  const inviteLink = `${window.location.origin}/#/join/${event.inviteCode}`;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Invite people</h2>
          <button onClick={onClose}><X size={20} /></button>
        </div>

        <div className="p-4 space-y-5">
          <div>
            <label className="text-xs font-medium text-gray-600 mb-1 block flex items-center gap-1">
              <MailPlus size={13} /> Add invitee (one at a time)
            </label>
            <div className="flex gap-2">
              <input
                className="input flex-1"
                type="email"
                placeholder="person@example.com"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPending(); } }}
              />
              <button onClick={addPending} className="btn-primary px-5">Add</button>
            </div>

            {pending.length > 0 && (
              <div className="mt-3 space-y-2">
                {pending.map((email) => (
                  <div key={email} className="flex items-center justify-between bg-gray-50 rounded-xl px-3 py-2">
                    <span className="text-sm text-gray-700">{email}</span>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setConfirmNewAccounts(pending)}
                        className="text-xs text-indigo-600 font-medium"
                      >
                        Send invites
                      </button>
                      <button
                        onClick={() => setPending((p) => p.filter((x) => x !== email))}
                        className="text-xs text-red-500"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {confirmNewAccounts && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
              <p className="text-sm text-amber-800 flex items-center gap-2">
                <AlertTriangle size={16} /> Some invitees may not have a Milkar account yet.
              </p>
              <p className="text-xs text-amber-700">
                They'll get an email invite with the join code. People without accounts can't be
                added to the event list until they sign up and join with that code (they're
                auto-approved). Send anyway?
              </p>
              <div className="flex gap-2">
                <button onClick={() => setConfirmNewAccounts(null)} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-2 text-sm">
                  Cancel
                </button>
                <button onClick={() => sendAll(confirmNewAccounts)} className="flex-1 bg-amber-600 text-white rounded-xl py-2 text-sm">
                  Yes, send invites
                </button>
              </div>
            </div>
          )}

          {doInvite.isPending && (
            <p className="text-sm text-gray-400 text-center">Sending invites…</p>
          )}

          {results.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Invites</p>
              <div className="space-y-2">
                {results.map((r) => (
                  <div key={r.email} className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-sm text-gray-800 truncate">{r.email}</p>
                      {r.status === 'failed' && (
                        <p className="text-xs text-red-500 truncate">
                          Email not delivered (SES sandbox) — use the code/link below
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className={`text-xs px-2 py-0.5 rounded-full flex items-center gap-1 ${
                        r.status === 'added' ? 'bg-green-100 text-green-700'
                        : r.status === 'sent' ? 'bg-blue-100 text-blue-700'
                        : 'bg-red-100 text-red-700'
                      }`}>
                        {r.status === 'added' && (<><Check size={11} /> Added</>)}
                        {r.status === 'sent' && (<><Check size={11} /> Email sent</>)}
                        {r.status === 'failed' && (<><AlertTriangle size={11} /> Failed</>)}
                      </span>
                      <button onClick={() => revokeMutation.mutate(r.email)} className="p-1 text-red-400" title="Revoke invite">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-gray-50 rounded-xl p-3">
            <p className="text-xs text-gray-500 mb-2 flex items-center gap-1"><Link2 size={12} /> Share link or code</p>
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs text-gray-400">Invite code</p>
                <p className="text-2xl font-bold tracking-widest text-indigo-600">{event.inviteCode}</p>
              </div>
              <button
                onClick={() => { navigator.clipboard.writeText(inviteLink); toast.success('Link copied!'); }}
                className="bg-indigo-600 text-white p-2 rounded-lg"
              >
                <Copy size={16} />
              </button>
            </div>
          </div>

          {event.invitedEmails && event.invitedEmails.length > 0 && (
            <div>
              <p className="text-xs font-medium text-gray-600 mb-1">Previously invited ({event.invitedEmails.length})</p>
              <div className="flex flex-wrap gap-1">
                {event.invitedEmails
                  .filter((e) => !results.some((r) => r.email === e))
                  .map((e) => (
                    <span key={e} className="text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded-full">{e}</span>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
