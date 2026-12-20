import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  addMonths, differenceInCalendarDays, eachDayOfInterval, endOfMonth, endOfWeek,
  format, isSameMonth, startOfDay, startOfMonth, startOfWeek,
} from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight, Lightbulb, Plus, Sparkles } from 'lucide-react';
import type { Event } from '../lib/types';
import { THEMES, themeOf, themeStyle } from '../lib/themes';
import { eventSpan as span, whenLabel } from '../lib/eventDates';

// Everything here is worked out from the events list the home screen already
// has — no extra requests.

const isMember = (ev: Event) => (ev.memberStatus ?? 'approved') === 'approved';

const TIPS = [
  'Give tasks a deadline — late ones float to the top of the board so nothing slips.',
  'Share the invite link on WhatsApp: people join in a tap, and you approve them.',
  'Everyone reads tasks in their own language. Pick yours from the language menu.',
  'Ending an event sends every helper a thank-you note written from what they did.',
  'Log expenses against a task so the Money page always knows who is owed.',
  'Tap someone’s name anywhere to see what they’re on and what they’ve finished.',
];

export function HomeSidebar({ events, onCreate, needsYou }: { events: Event[]; onCreate: (theme?: string) => void; needsYou?: React.ReactNode }) {
  const navigate = useNavigate();
  const today = startOfDay(new Date());
  const visible = events.filter((e) => e.memberStatus !== 'invited');

  const upcoming = visible
    .filter((e) => e.status === 'active' && isMember(e))
    .map((e) => ({ ev: e, s: span(e) }))
    .filter((x): x is { ev: Event; s: { start: Date; end: Date } } => !!x.s && x.s.end >= today)
    .sort((a, b) => a.s.start.getTime() - b.s.start.getTime());
  const next = upcoming[0];

  const stats = [
    { label: 'On the go', value: visible.filter((e) => e.status === 'active').length, emoji: '🚀' },
    { label: 'Organising', value: visible.filter((e) => e.status === 'active' && (e.role === 'creator' || e.role === 'admin')).length, emoji: '🧭' },
    { label: 'Invites', value: events.filter((e) => e.memberStatus === 'invited' && e.status === 'active').length, emoji: '💌' },
    { label: 'Wrapped up', value: visible.filter((e) => e.status === 'ended').length, emoji: '🏅' },
  ];

  const dayOfYear = differenceInCalendarDays(today, new Date(today.getFullYear(), 0, 1));
  const tip = TIPS[dayOfYear % TIPS.length];

  return (
    <div className="space-y-5">
      {/* Next up: a countdown to the nearest event */}
      {next ? (
        <button onClick={() => navigate(`/events/${next.ev.eventId}`)}
          className="relative w-full text-left rounded-3xl p-5 text-white overflow-hidden shadow-lift hover:-translate-y-0.5 transition animate-fade-up"
          style={themeStyle(next.ev.theme)}>
          <span aria-hidden className="absolute -right-3 -bottom-6 text-[96px] leading-none opacity-25 rotate-12 select-none">{themeOf(next.ev.theme).emoji}</span>
          <span className="relative block text-[11px] font-bold uppercase tracking-[.14em] text-white/75">Next up</span>
          <span className="relative block text-xl font-extrabold leading-tight mt-1 truncate" style={{ fontFamily: 'var(--font-display)' }}>{next.ev.name}</span>
          <span className="relative block text-sm text-white/85 mt-0.5">{format(next.s.start, 'EEE, d MMM')}{next.ev.place ? ` · ${next.ev.place}` : ''}</span>
          <span className="relative inline-flex items-center gap-1.5 mt-4 bg-white/20 ring-1 ring-white/25 backdrop-blur rounded-full px-3 py-1 text-sm font-bold">
            <Sparkles size={14} /> {whenLabel(next.ev, today)}
          </span>
          {upcoming.length > 1 && (
            <span className="relative block text-xs text-white/75 mt-3">+{upcoming.length - 1} more coming up</span>
          )}
        </button>
      ) : (
        <div className="card p-5 text-center">
          <div className="text-4xl">🗓️</div>
          <p className="font-bold text-gray-900 mt-2">Nothing on the calendar</p>
          <p className="text-sm text-gray-500 mt-0.5">Plan the next get-together.</p>
          <button onClick={() => onCreate()} className="btn-festive text-sm px-4 py-2 mt-3"><Plus size={15} /> New event</button>
        </div>
      )}

      {needsYou}

      <MiniCalendar events={visible} />

      {/* At a glance */}
      <section>
        <h2 className="section-title mb-2.5">At a glance</h2>
        <div className="grid grid-cols-2 gap-2.5">
          {stats.map((s) => (
            <div key={s.label} className="card px-3.5 py-3">
              <div className="flex items-center justify-between">
                <span className="text-2xl font-extrabold text-gray-900 tabular-nums" style={{ fontFamily: 'var(--font-display)' }}>{s.value}</span>
                <span className="text-lg">{s.emoji}</span>
              </div>
              <p className="text-xs text-gray-500 font-medium">{s.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Start something themed */}
      <section>
        <h2 className="section-title mb-2.5">Start something</h2>
        <div className="card p-2 grid grid-cols-3 gap-1">
          {THEMES.map((th) => (
            <button key={th.key} onClick={() => onCreate(th.key)}
              className="group rounded-xl px-1 py-2.5 text-center hover:bg-gray-50 transition">
              <span className="mx-auto w-10 h-10 rounded-2xl flex items-center justify-center text-xl shadow-sm group-hover:scale-110 transition" style={themeStyle(th.key)}>{th.emoji}</span>
              <span className="block text-[11px] font-semibold text-gray-600 mt-1.5 leading-tight">{th.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Tip of the day */}
      <div className="rounded-2xl p-4 bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-100 flex gap-3">
        <span className="w-8 h-8 rounded-xl bg-amber-400/90 text-white flex items-center justify-center flex-shrink-0"><Lightbulb size={16} /></span>
        <div>
          <p className="text-xs font-bold text-amber-900 uppercase tracking-wider">Tip</p>
          <p className="text-sm text-amber-900/80 mt-0.5 leading-snug">{tip}</p>
        </div>
      </div>
    </div>
  );
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** Month view with a coloured dot (in each occasion's colour) on event days */
function MiniCalendar({ events }: { events: Event[] }) {
  const navigate = useNavigate();
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const [picked, setPicked] = useState<string | null>(null);
  const todayKey = format(new Date(), 'yyyy-MM-dd');

  const byDay = useMemo(() => {
    const map = new Map<string, Event[]>();
    for (const ev of events) {
      const s = span(ev);
      if (!s) continue;
      // a long event marks every day it runs (capped so a typo can't hang the page)
      const days = eachDayOfInterval({ start: s.start, end: s.end }).slice(0, 62);
      for (const d of days) {
        const k = format(d, 'yyyy-MM-dd');
        map.set(k, [...(map.get(k) || []), ev]);
      }
    }
    return map;
  }, [events]);

  const grid = eachDayOfInterval({
    start: startOfWeek(cursor, { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }),
  });
  const pickedEvents = picked ? byDay.get(picked) || [] : [];

  return (
    <section className="card p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-bold text-gray-900 flex items-center gap-2 text-sm"><CalendarDays size={16} className="text-indigo-600" /> {format(cursor, 'MMMM yyyy')}</h2>
        <div className="flex items-center gap-1">
          <button onClick={() => { setCursor((c) => addMonths(c, -1)); setPicked(null); }} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Previous month"><ChevronLeft size={16} /></button>
          <button onClick={() => { setCursor(startOfMonth(new Date())); setPicked(null); }} className="px-2 py-1 rounded-lg hover:bg-gray-100 text-xs font-semibold text-indigo-600">Today</button>
          <button onClick={() => { setCursor((c) => addMonths(c, 1)); setPicked(null); }} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Next month"><ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d) => <span key={d} className="text-[10px] font-bold text-gray-400 uppercase pb-1">{d}</span>)}
        {grid.map((day) => {
          const k = format(day, 'yyyy-MM-dd');
          const evs = byDay.get(k) || [];
          const inMonth = isSameMonth(day, cursor);
          const isPicked = picked === k;
          return (
            <button key={k} disabled={!evs.length} onClick={() => setPicked(isPicked ? null : k)}
              title={evs.map((e) => e.name).join(', ') || undefined}
              className={`relative h-9 rounded-xl text-xs font-semibold transition
                ${isPicked ? 'bg-indigo-600 text-white' : evs.length ? 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100' : inMonth ? 'text-gray-700' : 'text-gray-300'}
                ${k === todayKey && !isPicked ? 'ring-2 ring-pink-400' : ''} ${evs.length ? 'cursor-pointer' : 'cursor-default'}`}>
              {format(day, 'd')}
              {evs.length > 0 && (
                <span className="absolute left-1/2 -translate-x-1/2 bottom-1 flex gap-0.5">
                  {evs.slice(0, 3).map((e) => (
                    <span key={e.eventId} className={`w-1 h-1 rounded-full ${isPicked ? 'ring-1 ring-white' : ''}`} style={{ background: themeOf(e.theme).primary }} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {pickedEvents.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-100 space-y-1 animate-fade-up">
          {pickedEvents.map((ev) => (
            <button key={ev.eventId} onClick={() => navigate(`/events/${ev.eventId}`)}
              className="w-full flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-gray-50 text-left">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center text-sm flex-shrink-0" style={themeStyle(ev.theme)}>{themeOf(ev.theme).emoji}</span>
              <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 truncate">{ev.name}</span>
              <ChevronRight size={14} className="text-gray-300" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
