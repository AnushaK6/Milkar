import { useEffect, useRef, useState } from 'react';
import { X, Send, Sparkles, Loader2 } from 'lucide-react';
import { api } from '../lib/api';

// engine 'bedrock': already written in the reader's language, so the app's
// screen translator leaves it alone; rule-based replies are English and get translated.
interface Msg { role: 'user' | 'assistant'; content: string; engine?: string }

const SUGGESTIONS = ['What needs people?', "What's late?", 'What am I on?', "What's due today?", 'Any announcements?'];

/** "Ask Milkar": questions about what's happening in the event, answered from
 *  the live board (Bedrock when available, otherwise rule-based answers). */
export function AskMilkar({ eventId, eventName, onClose }: { eventId: string; eventName?: string; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, busy]);

  const ask = async (q: string) => {
    const message = q.trim();
    if (!message || busy) return;
    const history = msgs.slice(-6).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    try {
      const r = await api.post<{ reply: string; engine?: string }>('/ai/chat', {
        message, eventId, conversationHistory: history, tzOffset: new Date().getTimezoneOffset(),
      });
      setMsgs((m) => [...m, { role: 'assistant', content: r.reply, engine: r.engine }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: e instanceof Error ? e.message : "Sorry, I couldn't answer that just now." }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet flex flex-col max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500 to-pink-500 text-white flex items-center justify-center"><Sparkles size={16} /></span>
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-bold leading-tight">Ask Milkar</h2>
            {eventName && <p data-notranslate className="text-xs text-gray-500 truncate">{eventName}</p>}
          </div>
          <button onClick={onClose} title="Close"><X size={20} /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 min-h-[14rem]">
          {msgs.length === 0 && (
            <p className="text-sm text-gray-500">Ask about tasks, deadlines, who's on what, or the latest announcements.</p>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <p {...(m.role === 'user' || m.engine === 'bedrock' ? { 'data-notranslate': true } : {})}
                className={`max-w-[85%] text-sm whitespace-pre-line rounded-2xl px-3 py-2 ${m.role === 'user' ? 'bg-indigo-600 text-white rounded-br-md' : 'bg-gray-100 text-gray-800 rounded-bl-md'}`}>
                {m.content}
              </p>
            </div>
          ))}
          {busy && <div className="flex"><span className="bg-gray-100 rounded-2xl px-3 py-2"><Loader2 size={14} className="animate-spin text-gray-400" /></span></div>}
          <div ref={endRef} />
        </div>

        <div className="px-4 pt-2 pb-4 border-t border-gray-100 space-y-2">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => ask(s)} disabled={busy}
                className="flex-shrink-0 text-xs bg-indigo-50 text-indigo-700 rounded-full px-3 py-1.5 font-medium disabled:opacity-50">{s}</button>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex gap-2">
            <input className="input flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask anything about this event…" maxLength={500} />
            <button type="submit" disabled={busy || !text.trim()} className="btn-primary !px-3.5" title="Send"><Send size={16} /></button>
          </form>
        </div>
      </div>
    </div>
  );
}
