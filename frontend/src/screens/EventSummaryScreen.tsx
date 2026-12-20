import { themeStyle, themeOf } from '../lib/themes';
import { OccasionDecor } from '../components/OccasionDecor';
import { renderThankYouCard } from '../lib/shareCard';
import { PersonName, Avatar } from '../components/PersonSheet';
import { confetti } from '../lib/confetti';
import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Star, CheckCircle, ClipboardList, Users, Trophy, IndianRupee, Share2, Copy, Download, MessageCircle, Hourglass, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { useLanguage } from '../contexts/LanguageContext';
import { ListenButton } from '../components/ListenButton';

interface PersonalSummary {
  userName: string;
  role: string;
  tasksCompleted: number;
  tasksPosted: number;
  kudosReceived: number;
  kudosNotes: string[];
  thankYouNote: string | null;
  thankYouNoteOriginal?: string;
}
interface LeaderRow { userId: string; name: string; role: string; tasksCompleted: number; kudosReceived: number; tasksPosted: number }
interface MoneyRow { userId: string; name: string; approved: number; spent: number; owed: number }
interface SummaryResponse {
  event: { eventId: string; name: string; theme?: string; place?: string; startDate?: string; endDate?: string; status: string; endedAt?: string };
  isFinal: boolean;
  personal: PersonalSummary;
  stats: { totalTasks: number; completedTasks: number; approvedTasks: number; openTasks: number; lateTasks: number; totalKudos: number; memberCount: number; leaderboard: LeaderRow[] };
  money: { totalApproved: number; totalSpent: number; totalOwed: number; people: MoneyRow[] };
}

const medal = ['🥇', '🥈', '🥉'];
const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function EventSummaryScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { t } = useLanguage();

  const { data, isLoading, error } = useQuery({
    queryKey: ['summary', eventId],
    queryFn: () => api.get<SummaryResponse>(`/events/${eventId}/summary`),
  });

  const share = async () => {
    if (!data) return;
    const text = `${data.event.name}: ${data.stats.completedTasks} tasks done by ${data.stats.memberCount} volunteers, ${data.stats.totalKudos} kudos. Thank you everyone! 🎉`;
    try {
      if (navigator.share) await navigator.share({ title: data.event.name, text });
      else { await navigator.clipboard.writeText(text); toast.success('Copied to clipboard'); }
    } catch { /* user cancelled */ }
  };

  // A little celebration the first time the wrap-up is opened per event
  useEffect(() => {
    if (!data?.isFinal || !eventId) return;
    const k = `milkar.celebrated.${eventId}`;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, '1');
    confetti({ count: 140, originY: 0.35 });
  }, [data?.isFinal, eventId]);

  const [cardBusy, setCardBusy] = useState(false);
  const p = data?.personal;
  const noteText = p?.thankYouNote
    ? `${p.thankYouNote}\n\n— ${data?.event.name}, organised on Milkar 🤝 ${window.location.origin}`
    : '';
  const makeCard = () => {
    const grads = (themeOf(data?.event.theme).gradient.match(/#[0-9a-f]{6}/gi) || []) as string[];
    return renderThankYouCard({
      eventName: data!.event.name, personName: p!.userName, note: p!.thankYouNote || '',
      stats: [{ label: 'Tasks done', value: p!.tasksCompleted }, { label: 'Tasks posted', value: p!.tasksPosted }, { label: 'Kudos', value: p!.kudosReceived }],
      gradient: grads.length >= 3 ? [grads[0], grads[1], grads[2]] : undefined,
    });
  };
  const shareNote = async () => {
    try {
      setCardBusy(true);
      const blob = await makeCard();
      const file = new File([blob], 'milkar-thank-you.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `Thank you — ${data!.event.name}`, text: noteText });
      else if (navigator.share) await navigator.share({ title: data!.event.name, text: noteText });
      else { await navigator.clipboard.writeText(noteText); toast.success('Note copied'); }
    } catch { /* cancelled */ } finally { setCardBusy(false); }
  };
  const downloadCard = async () => {
    try {
      setCardBusy(true);
      const url = URL.createObjectURL(await makeCard());
      const a = document.createElement('a'); a.href = url; a.download = 'milkar-thank-you.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast.success('Image saved — post it to Instagram or your WhatsApp status');
    } catch (e) { toast.error((e as Error).message); } finally { setCardBusy(false); }
  };
  const s = data?.stats;
  const completion = s && s.totalTasks ? Math.round((s.completedTasks / s.totalTasks) * 100) : 0;

  return (
    <div className="min-h-screen festive-header !rounded-none text-white" style={themeStyle(data?.event.theme)}>
      <OccasionDecor theme={data?.event.theme} className="inset-x-0 top-0 h-80" />
      <div className="px-4 pt-12 pb-6 max-w-2xl mx-auto">
        <div className="flex items-center gap-3 mb-5">
          <button onClick={() => navigate(-1)} className="p-1 -ml-1"><ArrowLeft size={20} /></button>
          <div className="flex-1 min-w-0">
            <p className="text-white/70 text-xs uppercase tracking-wider font-semibold">{data?.isFinal ? t('eventEnded') : `${t('summary')} · live preview`}</p>
            <h1 className="text-2xl font-bold truncate">{data?.event.name || '…'}</h1>
          </div>
          {data && <button onClick={share} className="p-2 bg-white/15 rounded-full hover:bg-white/25" title="Share"><Share2 size={16} /></button>}
        </div>

        {s && (
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Tasks done', value: `${s.completedTasks}/${s.totalTasks}`, icon: <CheckCircle size={18} /> },
              { label: 'Volunteers', value: s.memberCount, icon: <Users size={18} /> },
              { label: 'Kudos given', value: s.totalKudos, icon: <Star size={18} /> },
            ].map((x) => (
              <div key={x.label} className="bg-white/15 backdrop-blur rounded-2xl p-3 text-center ring-1 ring-white/20">
                <div className="flex justify-center mb-1 opacity-80">{x.icon}</div>
                <p className="text-2xl font-bold tabular-nums">{x.value}</p>
                <p className="text-[11px] opacity-80">{x.label}</p>
              </div>
            ))}
          </div>
        )}
        {s && (
          <div className="mt-4">
            <div className="flex justify-between text-xs text-white/80 mb-1"><span>{completion}% complete</span>{s.lateTasks > 0 && <span>{s.lateTasks} late</span>}</div>
            <div className="h-2 rounded-full bg-white/20 overflow-hidden"><div className="h-full bg-white rounded-full transition-all" style={{ width: `${completion}%` }} /></div>
          </div>
        )}
      </div>

      <div className="bg-gray-50 rounded-t-3xl min-h-[60vh] text-gray-900">
        <div className="px-4 pt-6 pb-12 space-y-4 max-w-2xl mx-auto">
          {isLoading && <div className="text-center py-12 text-gray-400">Writing your thank-you note…</div>}
          {error && <div className="text-center py-12 text-gray-400">Could not load the summary</div>}

          {p && (
            <div className="relative overflow-hidden bg-white rounded-2xl p-5 shadow-sm ring-1 ring-amber-100">
              <div className="absolute -right-6 -top-6 text-8xl opacity-10 select-none">🏅</div>
              {data?.isFinal && p.thankYouNote ? (<>
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-11 h-11 rounded-full bg-gradient-to-br from-amber-300 to-orange-400 flex items-center justify-center text-xl shadow">🙏</div>
                  <div className="flex-1">
                    <p className="font-semibold">Thank you, {p.userName}!</p>
                    <p className="text-xs text-gray-500">Your thank-you note</p>
                  </div>
                  <ListenButton tone="light" prefetch text={p.thankYouNote} fallbackText={p.thankYouNoteOriginal} />
                </div>
                <p className="text-gray-700 leading-relaxed">{p.thankYouNote}</p>
                {p.thankYouNoteOriginal && <p className="text-xs text-gray-400 mt-3 border-l-2 border-gray-200 pl-2">{p.thankYouNoteOriginal}</p>}

                {/* Share the note */}
                <div className="mt-4 pt-4 border-t border-gray-100">
                  <p className="section-title mb-2">Share your note</p>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs font-semibold">
                    <button onClick={shareNote} disabled={cardBusy} className="col-span-3 sm:col-span-2 btn-festive !py-2.5 text-sm">
                      {cardBusy ? <Loader2 size={15} className="animate-spin" /> : <Share2 size={15} />} Share…
                    </button>
                    <a href={`https://wa.me/?text=${encodeURIComponent(noteText)}`} target="_blank" rel="noreferrer"
                      className="flex flex-col items-center gap-1 rounded-xl py-2 bg-green-50 text-green-700"><MessageCircle size={16} /> WhatsApp</a>
                    <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(window.location.origin)}&summary=${encodeURIComponent(noteText)}`} target="_blank" rel="noreferrer"
                      className="flex flex-col items-center gap-1 rounded-xl py-2 bg-sky-50 text-sky-700"><span className="text-[13px] font-black leading-4">in</span> LinkedIn</a>
                    <a href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(noteText.slice(0, 250))}`} target="_blank" rel="noreferrer"
                      className="flex flex-col items-center gap-1 rounded-xl py-2 bg-gray-100 text-gray-800"><span className="text-base font-black leading-4">𝕏</span> Post</a>
                    <button onClick={() => { navigator.clipboard.writeText(noteText); toast.success('Note copied'); }}
                      className="flex flex-col items-center gap-1 rounded-xl py-2 bg-indigo-50 text-indigo-700"><Copy size={16} /> Copy</button>
                    <button onClick={downloadCard} disabled={cardBusy}
                      className="flex flex-col items-center gap-1 rounded-xl py-2 bg-pink-50 text-pink-700"><Download size={16} /> Image</button>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-2">"Image" makes a picture of your note for Instagram or a WhatsApp status.</p>
                </div>
              </>) : (
                <div className="flex items-start gap-3 mb-1">
                  <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center flex-shrink-0"><Hourglass size={20} /></div>
                  <div>
                    <p className="font-semibold">Your thank-you note is on its way</p>
                    <p className="text-sm text-gray-500">It's written from everything you did once the organiser ends the event. Here's how you're doing so far:</p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 mt-4">
                {[
                  { label: 'Tasks done', value: p.tasksCompleted, c: 'bg-emerald-50 text-emerald-700' },
                  { label: 'Tasks posted', value: p.tasksPosted, c: 'bg-sky-50 text-sky-700' },
                  { label: 'Kudos', value: p.kudosReceived, c: 'bg-amber-50 text-amber-700' },
                ].map((x) => (
                  <div key={x.label} className={`rounded-xl p-2.5 text-center ${x.c}`}>
                    <p className="text-xl font-bold tabular-nums">{x.value}</p>
                    <p className="text-[11px]">{x.label}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {s && s.leaderboard.length > 0 && (
            <div className="bg-white rounded-2xl p-4 shadow-sm ring-1 ring-gray-100">
              <h3 className="font-semibold flex items-center gap-2 mb-3"><Trophy size={16} className="text-amber-500" /> Helpers</h3>
              <div className="divide-y divide-gray-50">
                {s.leaderboard.map((r, i) => (
                  <div key={r.userId} className="flex items-center gap-3 py-2">
                    <span className="w-6 text-center">{r.tasksCompleted > 0 && i < 3 ? medal[i] : <span className="text-xs text-gray-400">{i + 1}</span>}</span>
                    <Avatar userId={r.userId} name={r.name} size={32} ring={false} />
                    <div className="flex-1 min-w-0">
                      <PersonName userId={r.userId} name={r.name} eventId={data?.event.eventId} className="text-sm font-medium truncate block" />
                      <p className="text-xs text-gray-400 capitalize">{r.role}{r.tasksPosted ? ` · posted ${r.tasksPosted}` : ''}</p>
                    </div>
                    <div className="text-right text-xs">
                      <p className="font-semibold text-gray-800 tabular-nums">{r.tasksCompleted} done</p>
                      {r.kudosReceived > 0 && <p className="text-amber-600">★ {r.kudosReceived}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data && (data.money.totalApproved > 0 || data.money.totalSpent > 0) && (
            <div className="bg-white rounded-2xl p-4 shadow-sm ring-1 ring-gray-100">
              <h3 className="font-semibold flex items-center gap-2 mb-3"><IndianRupee size={16} className="text-emerald-600" /> Money</h3>
              <div className="grid grid-cols-3 gap-2 text-center mb-3">
                <div className="rounded-xl bg-gray-50 p-2"><p className="text-sm font-bold">{rupees(data.money.totalApproved)}</p><p className="text-[11px] text-gray-500">approved</p></div>
                <div className="rounded-xl bg-gray-50 p-2"><p className="text-sm font-bold">{rupees(data.money.totalSpent)}</p><p className="text-[11px] text-gray-500">spent</p></div>
                <div className={`rounded-xl p-2 ${data.money.totalOwed ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}><p className="text-sm font-bold">{rupees(data.money.totalOwed)}</p><p className="text-[11px]">still owed</p></div>
              </div>
              {data.money.people.filter((m) => m.owed > 0).map((m) => (
                <div key={m.userId} className="flex items-center justify-between text-sm py-1.5">
                  <PersonName userId={m.userId} name={m.name} eventId={data?.event.eventId} /><span className="font-medium text-rose-600">owed {rupees(m.owed)}</span>
                </div>
              ))}
              {data.money.totalOwed > 0 && (
                <button onClick={() => navigate(`/events/${eventId}/money`)} className="mt-2 w-full text-sm text-indigo-600 font-medium py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100">Settle up in Money →</button>
              )}
            </div>
          )}

          <button onClick={() => navigate('/')} className="btn-primary w-full">
            <ClipboardList size={16} className="inline mr-2 -mt-0.5" />Back to events
          </button>
        </div>
      </div>
    </div>
  );
}
