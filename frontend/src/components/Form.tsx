import { useState, type ReactNode, type InputHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Eye, EyeOff, Users, Globe2, ShieldCheck, AlertCircle } from 'lucide-react';

/** Label + control + hint/error, with an optional leading icon. */
export function Field({ label, hint, error, icon: Icon, children, optional }: {
  label: string; hint?: ReactNode; error?: string | null; icon?: LucideIcon; children: ReactNode; optional?: boolean;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between mb-1.5">
        <span className="text-[13px] font-semibold text-gray-700">{label}</span>
        {optional && <span className="text-[11px] text-gray-400">Optional</span>}
      </span>
      <span className={`relative block ${Icon ? 'field-has-icon' : ''}`}>
        {Icon && <Icon size={17} className={`absolute z-10 left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${error ? 'text-red-400' : 'text-gray-400'}`} />}
        {children}
      </span>
      {error
        ? <span className="flex items-center gap-1 text-xs text-red-600 mt-1.5"><AlertCircle size={12} /> {error}</span>
        : hint ? <span className="block text-xs text-gray-400 mt-1.5">{hint}</span> : null}
    </label>
  );
}

/** Text input styled for Field (adds icon padding and error ring). */
export function TextInput({ invalid, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...rest} aria-invalid={invalid || undefined}
    className={`input ${invalid ? '!border-red-300 focus:!ring-red-100' : ''} ${className}`} />;
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative block">
      <input {...props} type={show ? 'text' : 'password'} className="input !pr-11" />
      <button type="button" onClick={() => setShow((v) => !v)} tabIndex={-1}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
        aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}

export type PhoneVisibility = 'admins' | 'all' | 'none';

// 'admins' is the stored value of the default (kept for existing accounts).
const VIS: Array<{ v: PhoneVisibility; icon: LucideIcon; title: string; sub: string }> = [
  { v: 'admins', icon: Users, title: 'People I work with', sub: 'Organisers, plus whoever is on a task with me (the poster and helpers)' },
  { v: 'all', icon: Globe2, title: 'Everyone in my events', sub: 'Any member of an event I belong to' },
  { v: 'none', icon: ShieldCheck, title: 'Organisers only', sub: 'Just the creator and admins of each event' },
];

/** Who can see my phone number — radio cards. */
export function PhoneVisibilityPicker({ value, onChange, compact = false }: { value: PhoneVisibility; onChange: (v: PhoneVisibility) => void; compact?: boolean }) {
  return (
    <div role="radiogroup" className="space-y-2">
      {VIS.map(({ v, icon: Icon, title, sub }) => {
        const on = value === v;
        return (
          <button key={v} type="button" role="radio" aria-checked={on} onClick={() => onChange(v)}
            className={`w-full text-left flex items-start gap-3 rounded-xl border-2 transition ${compact ? 'p-2.5' : 'p-3'} ${
              on ? 'border-indigo-500 bg-indigo-50/60' : 'border-gray-100 bg-white hover:border-gray-200'}`}>
            <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${on ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-500'}`}><Icon size={16} /></span>
            <span className="flex-1 min-w-0">
              <span className={`block text-sm font-semibold ${on ? 'text-indigo-900' : 'text-gray-800'}`}>
                {title}{v === 'admins' && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-600">Recommended</span>}
              </span>
              {!compact || on ? <span className="block text-xs text-gray-500 mt-0.5">{sub}</span> : null}
            </span>
            <span className={`mt-1 w-4 h-4 rounded-full border-2 flex-shrink-0 ${on ? 'border-indigo-600 bg-indigo-600 shadow-[inset_0_0_0_3px_white]' : 'border-gray-300'}`} />
          </button>
        );
      })}
    </div>
  );
}
