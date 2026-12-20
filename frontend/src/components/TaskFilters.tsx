import { Search, SlidersHorizontal, X } from 'lucide-react';
import type { TaskStatus, Priority, ProofType } from '../lib/types';
import { activeFilterCount, EMPTY_FILTERS, type TaskFilterState, type TimingFilter, type PeopleFilter, type SortKey } from '../lib/taskFilters';
import { useLanguage } from '../contexts/LanguageContext';

const STATUS_OPTS: Array<[TaskStatus, string]> = [
  ['open', 'Open'], ['help_requested', 'Help needed'], ['claimed', 'In progress'], ['done', 'Awaiting review'],
  ['approved', 'Approved'], ['needs_fixing', 'Needs fixing'], ['escalated', 'Escalated'],
];
const TIMING_OPTS: Array<[TimingFilter, string]> = [['late', 'Late'], ['due_today', 'Due today'], ['due_24h', 'Next 24h'], ['no_deadline', 'No deadline']];
const PEOPLE_OPTS: Array<[PeopleFilter, string]> = [['claimed_by_me', "I'm on it"], ['posted_by_me', 'Posted by me'], ['unclaimed', 'Nobody yet'], ['spots_open', 'Spots open']];
const PROOF_OPTS: Array<[ProofType, string]> = [['photo', 'Photo'], ['voice', 'Voice'], ['note', 'Note'], ['none', 'No proof']];
const SORT_OPTS: Array<[SortKey, string]> = [['smart', 'Late → priority → deadline'], ['deadline', 'Deadline soonest'], ['priority', 'Priority'], ['newest', 'Newest']];

function toggle<T>(list: T[], v: T) { return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]; }

function Chips<T extends string>({ label, opts, value, onChange, tone = 'indigo' }: {
  label: string; opts: Array<[T, string]>; value: T[]; onChange: (v: T[]) => void; tone?: 'indigo' | 'rose';
}) {
  const on = tone === 'rose' ? 'bg-rose-600 text-white border-rose-600' : 'bg-indigo-600 text-white border-indigo-600';
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {opts.map(([k, l]) => (
          <button key={k} type="button" onClick={() => onChange(toggle(value, k))}
            className={`text-xs rounded-full px-3 py-1 border transition-colors ${value.includes(k) ? on : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>{l}</button>
        ))}
      </div>
    </div>
  );
}

interface Props {
  value: TaskFilterState;
  onChange: (f: TaskFilterState) => void;
  open: boolean;
  onToggle: () => void;
  resultCount: number;
}

export function TaskFilters({ value: f, onChange, open, onToggle, resultCount }: Props) {
  const { t } = useLanguage();
  const n = activeFilterCount(f);
  const set = (patch: Partial<TaskFilterState>) => onChange({ ...f, ...patch });

  // one-tap removable summary of what's active
  const pills: Array<{ label: string; clear: () => void }> = [
    ...f.statuses.map((s) => ({ label: STATUS_OPTS.find(([k]) => k === s)?.[1] || s, clear: () => set({ statuses: toggle(f.statuses, s) }) })),
    ...f.priorities.map((p) => ({ label: t(p), clear: () => set({ priorities: toggle(f.priorities, p) }) })),
    ...f.timing.map((x) => ({ label: TIMING_OPTS.find(([k]) => k === x)?.[1] || x, clear: () => set({ timing: toggle(f.timing, x) }) })),
    ...f.people.map((x) => ({ label: PEOPLE_OPTS.find(([k]) => k === x)?.[1] || x, clear: () => set({ people: toggle(f.people, x) }) })),
    ...f.proof.map((x) => ({ label: `Proof: ${PROOF_OPTS.find(([k]) => k === x)?.[1]}`, clear: () => set({ proof: toggle(f.proof, x) }) })),
    ...(f.followUpOnly ? [{ label: 'Follow-ups', clear: () => set({ followUpOnly: false }) }] : []),
  ];

  return (
    <div>
      <div className="px-4 py-2 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search tasks, places…"
            className="w-full bg-white border border-gray-200 shadow-soft rounded-full pl-8 pr-8 py-2 text-sm focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-300" />
          {f.q && <button onClick={() => set({ q: '' })} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400"><X size={13} /></button>}
        </div>
        <button onClick={onToggle}
          className={`flex items-center gap-1.5 text-xs font-medium rounded-full px-3 py-2 border transition-colors ${open || n ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white text-gray-600 border-gray-200'}`}>
          <SlidersHorizontal size={13} /> {t('filter')}{n > 0 && <span className="bg-indigo-600 text-white rounded-full px-1.5 text-[10px]">{n}</span>}
        </button>
      </div>

      {!open && pills.length > 0 && (
        <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
          {pills.map((p) => (
            <button key={p.label} onClick={p.clear} className="flex-shrink-0 flex items-center gap-1 text-xs bg-indigo-50 text-indigo-700 rounded-full pl-2.5 pr-1.5 py-0.5">
              {p.label} <X size={11} />
            </button>
          ))}
          <button onClick={() => onChange({ ...EMPTY_FILTERS, sort: f.sort })} className="flex-shrink-0 text-xs text-gray-400 px-2">Clear</button>
        </div>
      )}

      {open && (
        <div className="px-4 pb-4 pt-1 space-y-3">
          <Chips label="Status" opts={STATUS_OPTS} value={f.statuses} onChange={(v) => set({ statuses: v })} />
          <Chips label="Priority" opts={(['high', 'medium', 'low'] as Priority[]).map((p) => [p, t(p)] as [Priority, string])} value={f.priorities} onChange={(v) => set({ priorities: v })} />
          <Chips label="Timing" opts={TIMING_OPTS} value={f.timing} onChange={(v) => set({ timing: v })} tone="rose" />
          <Chips label="People" opts={PEOPLE_OPTS} value={f.people} onChange={(v) => set({ people: v })} />
          <Chips label="Proof required" opts={PROOF_OPTS} value={f.proof} onChange={(v) => set({ proof: v })} />
          <label className="flex items-center gap-2 text-sm text-gray-600">
            <input type="checkbox" className="accent-indigo-600" checked={f.followUpOnly} onChange={(e) => set({ followUpOnly: e.target.checked })} /> Follow-up tasks only
          </label>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Sort</span>
            <select value={f.sort} onChange={(e) => set({ sort: e.target.value as SortKey })} className="flex-1 text-sm bg-gray-50 rounded-lg px-2 py-1.5 border border-gray-200">
              {SORT_OPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="flex items-center justify-between pt-1">
            <button onClick={() => onChange(EMPTY_FILTERS)} className="text-sm text-gray-500 hover:text-gray-700">Reset all</button>
            <button onClick={onToggle} className="text-sm font-medium bg-indigo-600 text-white rounded-full px-4 py-1.5">Show {resultCount}</button>
          </div>
        </div>
      )}
    </div>
  );
}
