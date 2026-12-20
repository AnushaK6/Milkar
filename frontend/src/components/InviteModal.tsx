import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X, Copy, MailPlus, Link2, Check, AlertTriangle, Trash2, MessageCircle, Share2, Send } from 'lucide-react';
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

// Manage sharing in one place: add invitees, confirm before emailing people
// without accounts, see per-person Sent/Failed/Added status, revoke any
// invite, and share the link/code (copy, WhatsApp, phone share sheet).
// Used both from the event (Share button) and right after creating an event.
export function InviteModal({ event, onClose, onMembersChanged }: Props) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sticky top-0 bg-white/95 backdrop-blur px-5 py-3 border-b border-gray-100 flex items-center justify-between z-10">
          <h2 className="text-lg font-bold">Invite people</h2>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-100"><X size={20} /></button>
        </div>
        <InvitePanel event={event} onMembersChanged={onMembersChanged} />
      </div>
    </div>
  );
}

export function InvitePanel({ event, onMembersChanged }: { event: Event; onMembersChanged?: () => void }) {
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

  const shareText = `Join "${event.name}" on Milkar 🎉\nCode: ${event.inviteCode}\n${inviteLink}`;
  const nativeShare = async () => {
    try {
      if (navigator.share) await navigator.share({ title: event.name, text: shareText, url: inviteLink });
      else { await navigator.clipboard.writeText(shareText); toast.success('Invite copied'); }
    } catch { /* cancelled */ }
  };

  return (
    <>
        <div className="p-5 space-y-5">
          {/* Share: the fastest way in */}
          <div className="rounded-2xl bg-gradient-to-br from-indigo-50 to-pink-50 border border-indigo-100 p-4">
            <p className="section-title flex items-center gap-1 mb-2"><Link2 size={12} /> Share link or code</p>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs text-gray-500">Invite code</p>
                <p data-notranslate className="text-3xl font-extrabold tracking-[.25em] text-indigo-700">{event.inviteCode}</p>
              </div>
              <button onClick={() => { navigator.clipboard.writeText(inviteLink); toast.success('Link copied!'); }}
                className="btn-ghost !py-2 !px-3 text-sm"><Copy size={15} /> Copy link</button>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold text-white bg-[#25D366] hover:brightness-105">
                <MessageCircle size={16} /> WhatsApp
              </a>
              <button onClick={nativeShare} className="btn-festive py-2.5 text-sm"><Share2 size={15} /> Share…</button>
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-gray-600 mb-1 block flex items-center gap-1">
              <MailPlus size={13} /> Invite by email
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
                        onClick={() => setPending((p) => p.filter((x) => x !== email))}
                        className="text-xs text-red-500"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                {!confirmNewAccounts && (
                  <button onClick={() => setConfirmNewAccounts(pending)} className="btn-primary w-full !py-2.5 text-sm">
                    <Send size={15} /> Send {pending.length} invite{pending.length > 1 ? 's' : ''}
                  </button>
                )}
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
    </>
  );
}
