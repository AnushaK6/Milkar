import { Mic } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { ListenButton } from './ListenButton';

/** What a voice note said, in the viewer's language (original kept below),
 *  with read-aloud in a voice like the original speaker's. */
export function VoiceTranscript({ original, translated, gender, speakerId }: {
  original: string; translated?: string; gender?: 'male' | 'female'; speakerId?: string;
}) {
  const { pick } = useLanguage();
  const { text, original: orig } = pick(original, translated);
  return (
    <div className="mt-1.5 flex items-start gap-2 rounded-xl bg-indigo-50/60 px-3 py-2">
      <Mic size={13} className="text-indigo-400 mt-0.5 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-xs text-gray-700 italic">“{text}”</p>
        {orig && <p data-notranslate className="text-[11px] text-gray-400 mt-0.5">{orig}</p>}
      </div>
      <ListenButton tone="light" iconOnly text={text} gender={gender} speakerId={speakerId} />
    </div>
  );
}
