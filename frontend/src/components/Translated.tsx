import { useLanguage } from '../contexts/LanguageContext';

// Text in the viewer's language with the original kept underneath (spec:
// "Every member sees the event in their language, with the original text kept below").
export function Translated({ original, translated, className = '', originalClassName = '' }: {
  original?: string; translated?: string; className?: string; originalClassName?: string;
}) {
  const { pick, t } = useLanguage();
  const { text, original: orig } = pick(original || '', translated);
  if (!text) return null;
  return (
    <>
      <span className={className}>{text}</span>
      {orig && (
        <span className={`block mt-1 text-xs text-gray-400 ${originalClassName}`}>
          <span className="uppercase tracking-wide text-[10px] font-semibold mr-1">{t('original')}:</span><span data-notranslate>{orig}</span>
        </span>
      )}
    </>
  );
}
