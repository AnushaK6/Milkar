import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Trash2, User as UserIcon, Phone, Languages, Mail, LogOut, Check, CalendarHeart, Award, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';
import { phoneError, nameError } from '../lib/validate';
import { LANGUAGES } from '../lib/i18n';
import { Avatar } from '../components/PersonSheet';
import { Field, TextInput, PhoneVisibilityPicker, type PhoneVisibility } from '../components/Form';
import type { Event } from '../lib/types';

export function ProfileScreen() {
  const navigate = useNavigate();
  const { user, signOut, refreshUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [language, setLanguage] = useState(user?.preferredLanguage || 'en');
  const [phoneVisibility, setPhoneVisibility] = useState<PhoneVisibility>(user?.phoneVisibility || 'admins');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const { data: events = [] } = useQuery({ queryKey: ['events'], queryFn: () => api.get<Event[]>('/events') });
  const joined = events.filter((e) => !e.memberStatus || e.memberStatus === 'approved');
  const organised = joined.filter((e) => e.role === 'creator' || e.role === 'admin').length;

  const dirty = name !== (user?.name || '') || phone !== (user?.phone || '') ||
    language !== (user?.preferredLanguage || 'en') || phoneVisibility !== (user?.phoneVisibility || 'admins');
  const nameErr = name ? nameError(name) : 'Enter your name';
  const phoneErr = phoneError(phone);

  const updateMutation = useMutation({
    mutationFn: () => api.put('/profile', { name: name.trim(), phone: phone.trim(), preferredLanguage: language, phoneVisibility }),
    onSuccess: () => { toast.success('Profile saved'); refreshUser(); },
    onError: (e: Error) => toast.error(e.message),
  });

  // Email copies of reminders, reviews, join requests and money requests
  const [emailOn, setEmailOn] = useState(user?.notifPrefs?.emailEnabled !== false);
  const emailMutation = useMutation({
    mutationFn: (on: boolean) => api.put('/notifications/preferences', { emailEnabled: on, reminderEnabled: user?.notifPrefs?.reminderEnabled !== false }),
    onMutate: (on) => setEmailOn(on),
    onSuccess: (_r, on) => { toast.success(on ? "We'll email you too" : 'Emails turned off — you will still see everything in the app'); refreshUser(); },
    onError: (e: Error, on) => { setEmailOn(!on); toast.error(e.message); },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete('/profile'),
    onSuccess: () => { toast.success('Account deleted'); signOut(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const save = () => {
    const bad = nameErr || phoneErr;
    if (bad) { toast.error(bad); return; }
    updateMutation.mutate();
  };

  return (
    <div className="min-h-screen pb-28">
      <div className="festive-header px-4 pt-10 pb-20">
        <div className="max-w-xl mx-auto">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate(-1)} className="p-2 glass-chip" aria-label="Back"><ArrowLeft size={18} /></button>
            <h1 className="text-lg font-bold flex-1">Your profile</h1>
            <button onClick={signOut} className="glass-chip px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5"><LogOut size={13} /> Sign out</button>
          </div>
        </div>
      </div>

      <div className="px-4 -mt-16 max-w-xl mx-auto space-y-4 relative z-10">
        {/* Identity card */}
        <div className="card p-5 text-center">
          <div className="-mt-14 mb-2 inline-block rounded-full ring-4 ring-white shadow-lg">
            <Avatar userId={user?.userId} name={name || user?.name} size={84} ring={false} />
          </div>
          <h2 data-notranslate className="text-xl font-extrabold text-gray-900">{name || user?.name || 'You'}</h2>
          <p className="text-sm text-gray-500 flex items-center justify-center gap-1.5"><Mail size={13} /> {user?.email}</p>
          <div className="grid grid-cols-3 gap-2 mt-4">
            {[
              { I: CalendarHeart, v: joined.length, l: 'Events', c: 'text-pink-600 bg-pink-50' },
              { I: ShieldAlert, v: organised, l: 'Organising', c: 'text-indigo-600 bg-indigo-50' },
              { I: Award, v: user?.kudosCount || 0, l: 'Kudos', c: 'text-amber-600 bg-amber-50' },
            ].map(({ I, v, l, c }) => (
              <div key={l} className="rounded-xl bg-gray-50 py-2.5">
                <span className={`w-7 h-7 rounded-lg mx-auto flex items-center justify-center ${c}`}><I size={15} /></span>
                <div className="text-lg font-extrabold text-gray-900 leading-tight mt-1">{v}</div>
                <div className="text-[11px] text-gray-500">{l}</div>
              </div>
            ))}
          </div>
        </div>

        {/* About you */}
        <section className="card p-5 space-y-4">
          <h3 className="section-title">About you</h3>
          <Field label="Name" icon={UserIcon} error={name ? nameErr : null}>
            <TextInput maxLength={60} value={name} invalid={!!(name && nameErr)} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Phone" icon={Phone} optional error={phoneErr} hint="Used for Call and WhatsApp buttons on shared tasks">
            <TextInput type="tel" inputMode="tel" maxLength={24} placeholder="+91 98765 43210" value={phone}
              invalid={!!phoneErr} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Language" icon={Languages} hint="Tasks, comments and announcements are translated into this">
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code} translate="no">{l.label}</option>)}
            </select>
          </Field>
        </section>

        {/* Privacy */}
        <section className="card p-5 space-y-3">
          <div>
            <h3 className="section-title">Who can see your phone</h3>
            <p className="text-xs text-gray-500 mt-1">Organisers can always reach you. Your email is visible to people in your events.</p>
          </div>
          <PhoneVisibilityPicker value={phoneVisibility} onChange={setPhoneVisibility} />
        </section>

        {/* Email */}
        <section className="card p-5">
          <div className="flex items-start gap-3">
            <Mail size={18} className="text-gray-400 mt-0.5 flex-shrink-0" />
            <div className="flex-1">
              <h3 className="section-title">Email</h3>
              <p className="text-xs text-gray-500 mt-1">Also email me reminders, overdue tasks, reviews to do, join and money requests, and money still to settle. Invites and thank-you notes are always emailed.</p>
            </div>
            <button type="button" role="switch" aria-checked={emailOn} aria-label="Email notifications"
              disabled={emailMutation.isPending} onClick={() => emailMutation.mutate(!emailOn)}
              className={`relative flex-shrink-0 w-11 h-6 rounded-full transition ${emailOn ? 'bg-indigo-600' : 'bg-gray-300'} disabled:opacity-60`}>
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${emailOn ? 'translate-x-5' : ''}`} />
            </button>
          </div>
        </section>

        {/* Danger zone */}
        <section className="card p-5 border-red-100">
          <h3 className="section-title !text-red-500">Delete account</h3>
          <p className="text-xs text-gray-500 mt-1 mb-3">Your profile and sign-in are removed. Tasks and comments you made stay in their events, marked as from a deleted account. Running events you own pass to their longest-serving admin (or member).</p>
          {!showDeleteConfirm ? (
            <button onClick={() => setShowDeleteConfirm(true)} className="w-full border border-red-200 text-red-600 rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-red-50">
              <Trash2 size={15} /> Delete my account
            </button>
          ) : (
            <div className="space-y-2.5">
              <p className="text-sm text-red-700">Type <strong>DELETE</strong> to confirm. This can't be undone.</p>
              <input className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" autoFocus />
              <div className="flex gap-2">
                <button onClick={() => { setShowDeleteConfirm(false); setConfirmText(''); }} className="btn-ghost flex-1">Cancel</button>
                <button onClick={() => deleteMutation.mutate()} disabled={confirmText.trim() !== 'DELETE' || deleteMutation.isPending}
                  className="flex-1 bg-red-600 text-white rounded-xl py-2.5 font-semibold disabled:opacity-40">{deleteMutation.isPending ? 'Deleting…' : 'Delete forever'}</button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Save bar appears once something changed */}
      <div className={`fixed inset-x-0 bottom-0 z-30 transition-transform duration-300 ${dirty ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="max-w-xl mx-auto m-3 card !rounded-2xl p-3 flex items-center gap-3 shadow-xl">
          <p className="text-sm text-gray-600 flex-1">You have unsaved changes</p>
          <button onClick={() => { setName(user?.name || ''); setPhone(user?.phone || ''); setLanguage(user?.preferredLanguage || 'en'); setPhoneVisibility(user?.phoneVisibility || 'admins'); }}
            className="text-sm text-gray-500 px-3 py-2">Undo</button>
          <button onClick={save} disabled={updateMutation.isPending} className="btn-primary !py-2.5 !px-5 text-sm">
            {updateMutation.isPending ? 'Saving…' : <><Check size={15} /> Save</>}
          </button>
        </div>
      </div>
    </div>
  );
}
