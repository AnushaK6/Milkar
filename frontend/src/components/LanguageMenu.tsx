import { useEffect, useRef, useState } from 'react';
import { Languages, Check, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useLanguage } from '../contexts/LanguageContext';
import { LANGUAGES } from '../lib/i18n';

// Header language selector: pick your language (saved to your profile, so
// every screen and notification follows) or peek at the original text.
export function LanguageMenu() {
  const { lang, setLanguage, showOriginal, toggleOriginal, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const choose = async (code: string) => {
    if (code === lang) { setOpen(false); return; }
    setSaving(code);
    try {
      await setLanguage(code);
      toast.success(`${LANGUAGES.find((l) => l.code === code)?.label} ✓`);
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not change language');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-full transition-colors ${showOriginal ? 'bg-amber-300 text-amber-900' : 'bg-white/15 text-white hover:bg-white/25'}`}
        title={t('language')}>
        <Languages size={14} />{lang.toUpperCase()}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-56 bg-white text-gray-800 rounded-2xl shadow-xl ring-1 ring-black/5 z-50 overflow-hidden">
          <label className="flex items-center justify-between gap-2 px-4 py-3 text-sm border-b border-gray-100 cursor-pointer hover:bg-gray-50">
            <span>{t('showOriginal')}</span>
            <input type="checkbox" className="accent-indigo-600 w-4 h-4" checked={showOriginal} onChange={toggleOriginal} />
          </label>
          <div className="max-h-72 overflow-y-auto py-1">
            {LANGUAGES.map((l) => (
              <button key={l.code} onClick={() => choose(l.code)} disabled={!!saving}
                className={`w-full flex items-center justify-between px-4 py-2 text-sm hover:bg-indigo-50 ${l.code === lang ? 'text-indigo-700 font-semibold' : ''}`}>
                <span data-notranslate>{l.label}</span>
                {saving === l.code ? <Loader2 size={14} className="animate-spin" /> : l.code === lang ? <Check size={14} /> : null}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
