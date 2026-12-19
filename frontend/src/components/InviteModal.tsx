import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X, Copy, MailPlus, Link2 } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { Event } from '../lib/types';

interface Props {
  event: Event;
  onClose: () => void;
}

// One place to manage sharing: invite by email list + copy the invite link/code.
export function InviteModal({ event, onClose }: Props) {
  const [emails, setEmails] = useState('');

  const inviteMutation = useMutation({
    mutationFn: () => api.post<{ invitedEmails: string[]; addedImmediately: number }>(
      `/events/${event.eventId}/invite`,
      { emails },
    ),
    onSuccess: (res) => {
      toast.success(
        `${(res.invitedEmails || []).length} invite(s) recorded${res.addedImmediately ? `, ${res.addedImmediately} added now` : ''}`
      );
      setEmails('');
    },
    onError: (e: Error) => toast.error(e.message),
  });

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
              <MailPlus size={13} /> Invite by email
            </label>
            <textarea
              className="input resize-none h-24"
              placeholder={'one@example.com, two@example.com\n(paste a list — comma, space or newline separated)'}
              value={emails}
              onChange={(e) => setEmails(e.target.value)}
            />
            <p className="text-xs text-gray-400 mt-1">
              People with a Milkar account are added and notified immediately.
              Others get an email (when delivered) and can join instantly with the code below.
            </p>
            <button
              onClick={() => emails.trim() && inviteMutation.mutate()}
              disabled={inviteMutation.isPending || !emails.trim()}
              className="btn-primary w-full mt-2"
            >
              {inviteMutation.isPending ? 'Sending…' : 'Send invites'}
            </button>
          </div>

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
              <p className="text-xs font-medium text-gray-600 mb-1">Already invited ({event.invitedEmails.length})</p>
              <div className="flex flex-wrap gap-1">
                {event.invitedEmails.map((e) => (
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
