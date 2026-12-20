import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Copy, MailPlus, Link2, Check, AlertTriangle, MessageCircle, Share2, Send, Undo2, Loader2, UserCheck, Mail } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { Event } from '../lib/types';

interface Props {
  event: Event;
  onClose: () => void;
  onMembersChanged?: () => void;
}

// What the server did with each address (see POST /events/:id/invite)
type InviteStatus = 'invited' | 'emailed' | 'approved' | 'already_member' | 'self' | 'invalid' | 'failed';

interface InviteResult {
  email: string;
  status: InviteStatus;
  hasAccount?: boolean;
  name?: string | null;
  reason?: string | null;
  warning?: string | null;
  emailed?: boolean;
}

interface CheckResult {
  email: string; valid: boolean; reason?: string; warning?: string | null;
  hasAccount?: boolean; name?: string | null; memberStatus?: string | null;
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/i;

// Sharing in one place. Typing an email and pressing Enter (or Invite) checks
// it straight away (SES email validation on the server):
//  · has a Milkar account → the invite goes out at once (in-app + email) and
//    they join only if they accept; Undo withdraws it
//  · no account → we ask before emailing them an invite to Milkar itself
//  · bad address / domain that takes no mail → told inline, nothing sent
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
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [results, setResults] = useState<InviteResult[]>([]);
  // Address(es) that have no account: waiting for "yes, email them"
  const [confirmNoAccount, setConfirmNoAccount] = useState<CheckResult[]>([]);
  const [checking, setChecking] = useState(false);

  const refresh = () => {
    onMembersChanged?.();
    qc.invalidateQueries({ queryKey: ['members', event.eventId] });
    qc.invalidateQueries({ queryKey: ['event', event.eventId] });
  };

  const record = (list: InviteResult[]) =>
    setResults((prev) => [...list, ...prev.filter((r) => !list.some((x) => x.email === r.email))]);

  const doInvite = useMutation({
    mutationFn: (emails: string[]) =>
      api.post<{ results: InviteResult[] }>(`/events/${event.eventId}/invite`, { emails }),
    onSuccess: (res, emails) => {
      const list = res.results || emails.map((email) => ({ email, status: 'emailed' as const }));
      record(list);
      setConfirmNoAccount((c) => c.filter((x) => !emails.includes(x.email)));
      const failed = list.filter((r) => r.status === 'failed' || r.status === 'invalid');
      if (failed.length) toast.error(failed[0].reason || "Couldn't send that invite");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const undo = useMutation({
    mutationFn: (email: string) => api.delete(`/events/${event.eventId}/invite`, { email }),
    onSuccess: (_d, email) => {
      setResults((prev) => prev.filter((r) => r.email !== email));
      toast.success('Invite withdrawn');
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Enter / Invite: check each address, send right away to people with an
  // account, and only ask about the ones who'd be new to Milkar.
  const submit = async () => {
    const emails = [...new Set(draft.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return;
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) { setInlineError(`"${bad}" isn't a valid email address`); return; }
    setInlineError(null);
    setChecking(true);
    try {
      const checks = await Promise.all(emails.map((email) =>
        api.post<CheckResult>(`/events/${event.eventId}/invite/check`, { email })
          .catch(() => ({ email, valid: true, hasAccount: undefined } as CheckResult))));
      const invalid = checks.filter((c) => !c.valid);
      const already = checks.filter((c) => c.valid && c.memberStatus === 'approved');
      const sendNow = checks.filter((c) => c.valid && c.hasAccount && c.memberStatus !== 'approved');
      const ask = checks.filter((c) => c.valid && !c.hasAccount);
      if (invalid.length) setInlineError(invalid.map((c) => `${c.email}: ${c.reason}`).join(' · '));
      if (already.length) record(already.map((c) => ({ email: c.email, status: 'already_member', name: c.name, hasAccount: true })));
      if (sendNow.length) doInvite.mutate(sendNow.map((c) => c.email));
      if (ask.length) setConfirmNoAccount((prev) => [...prev.filter((p) => !ask.some((a) => a.email === p.email)), ...ask]);
      if (!invalid.length) setDraft('');
      else setDraft(invalid.map((c) => c.email).join(', '));
    } finally {
      setChecking(false);
    }
  };

  const inviteLink = `${window.location.origin}/#/join/${event.inviteCode}`;

  const shareText = `Join "${event.name}" on Milkar 🎉\nCode: ${event.inviteCode}\n${inviteLink}`;
  const nativeShare = async () => {
    try {
      if (navigator.share) await navigator.share({ title: event.name, text: shareText, url: inviteLink });
      else { await navigator.clipboard.writeText(shareText); toast.success('Invite copied'); }
    } catch { /* cancelled */ }
  };

  const busy = checking || doInvite.isPending;
  const earlier = (event.invitedEmails || []).filter((e) => !results.some((r) => r.email === e));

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
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!busy) submit(); }}>
              <input
                className={`input flex-1 ${inlineError ? '!border-red-300 !ring-red-100' : ''}`}
                type="text" inputMode="email" autoComplete="email"
                placeholder="person@example.com"
                value={draft}
                onChange={(e) => { setDraft(e.target.value); setInlineError(null); }}
                aria-invalid={!!inlineError}
              />
              <button type="submit" disabled={busy || !draft.trim()} className="btn-primary px-5 disabled:opacity-50">
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />} Invite
              </button>
            </form>
            {inlineError
              ? <p className="text-xs text-red-600 mt-1.5 flex items-start gap-1"><AlertTriangle size={13} className="mt-px flex-shrink-0" /> {inlineError}</p>
              : <p className="text-[11px] text-gray-400 mt-1.5">Press Enter to send. People already on Milkar get an invite to accept; you can undo it.</p>}
          </div>

          {confirmNoAccount.map((c) => (
            <div key={c.email} className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
              <p className="text-sm text-amber-900 flex items-start gap-2">
                <Mail size={16} className="mt-0.5 flex-shrink-0" />
                <span><strong>{c.email}</strong> isn't on Milkar yet. Email them an invite to sign up and join this event?</span>
              </p>
              {c.warning && <p className="text-xs text-amber-700 flex items-center gap-1"><AlertTriangle size={12} /> {c.warning}</p>}
              <div className="flex gap-2">
                <button onClick={() => setConfirmNoAccount((p) => p.filter((x) => x.email !== c.email))}
                  className="flex-1 border border-gray-200 bg-white text-gray-600 rounded-xl py-2 text-sm">Cancel</button>
                <button onClick={() => doInvite.mutate([c.email])} disabled={doInvite.isPending}
                  className="flex-1 bg-amber-600 text-white rounded-xl py-2 text-sm font-semibold disabled:opacity-50">Email invite</button>
              </div>
            </div>
          ))}

          {results.length > 0 && (
            <div>
              <p className="section-title mb-2">Just now</p>
              <div className="space-y-2">
                {results.map((r) => {
                  const canUndo = ['invited', 'emailed'].includes(r.status);
                  return (
                    <div key={r.email} className="flex items-center justify-between gap-2 bg-white border border-gray-100 rounded-xl px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-800 truncate">{r.name ? <><strong>{r.name}</strong> <span className="text-gray-400">· {r.email}</span></> : r.email}</p>
                        <p className={`text-xs truncate ${r.status === 'failed' || r.status === 'invalid' ? 'text-red-500' : 'text-gray-500'}`}>
                          {r.status === 'invited' && 'Invite sent — they join once they accept'}
                          {r.status === 'emailed' && 'Emailed a link to sign up & join · ask them to check Spam too'}
                          {r.status === 'approved' && 'They had asked to join — now approved'}
                          {r.status === 'already_member' && 'Already in this event'}
                          {r.status === 'self' && "That's you"}
                          {(r.status === 'failed' || r.status === 'invalid') && (r.reason || "Couldn't send — share the link instead")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full flex items-center gap-1 ${
                          r.status === 'invited' || r.status === 'emailed' ? 'bg-blue-100 text-blue-700'
                          : r.status === 'approved' || r.status === 'already_member' ? 'bg-green-100 text-green-700'
                          : 'bg-red-100 text-red-700'}`}>
                          {r.status === 'invited' && (<><Check size={11} /> Invited</>)}
                          {r.status === 'emailed' && (<><Mail size={11} /> Emailed</>)}
                          {(r.status === 'approved' || r.status === 'already_member') && (<><UserCheck size={11} /> In</>)}
                          {(r.status === 'failed' || r.status === 'invalid' || r.status === 'self') && (<><AlertTriangle size={11} /> Not sent</>)}
                        </span>
                        {canUndo && (
                          <button onClick={() => undo.mutate(r.email)} disabled={undo.isPending}
                            className="text-xs font-semibold text-indigo-600 flex items-center gap-0.5 px-1.5 py-1 rounded-lg hover:bg-indigo-50" title="Withdraw invite">
                            <Undo2 size={13} /> Undo
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {earlier.length > 0 && (
            <div>
              <p className="text-xs font-medium text-gray-600 mb-1">Invited earlier ({earlier.length})</p>
              <div className="flex flex-wrap gap-1">
                {earlier.map((e) => (
                  <span key={e} className="text-xs bg-gray-100 text-gray-600 pl-2 pr-1 py-1 rounded-full inline-flex items-center gap-1">
                    {e}
                    <button onClick={() => undo.mutate(e)} className="p-0.5 rounded-full hover:bg-gray-200" title="Withdraw invite" aria-label={`Withdraw invite for ${e}`}><X size={11} /></button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
    </>
  );
}
