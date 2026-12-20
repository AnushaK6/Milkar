import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Task } from '../lib/types';
import { useAuth } from './AuthContext';
import { api } from '../lib/api';
import { UI_STRINGS, HINDI_STRINGS, type UIKey } from '../lib/i18n';


type Field = 'title' | 'description';

interface LanguageContextValue {
  lang: string;
  showOriginal: boolean;
  toggleOriginal: () => void;
  setLanguage: (code: string) => Promise<void>;
  /** Text in the viewer's language (or the original when "show original" is on). */
  displayField: (task: Task, field: Field) => string;
  /** The original text, only when it differs from what's displayed. */
  originalField: (task: Task, field: Field) => string | null;
  /** Generic pair for comments / announcements / notifications. */
  pick: (original?: string, translated?: string) => { text: string; original: string | null };
  t: (key: UIKey) => string;
  /** @deprecated kept for older call sites */
  showingEnglish: boolean;
  toggleLanguage: () => void;
}

const fallback: LanguageContextValue = {
  lang: 'en', showOriginal: false, toggleOriginal: () => {}, setLanguage: async () => {},
  displayField: (task, field) => (field === 'title' ? task.title : task.description || ''),
  originalField: () => null,
  pick: (o = '') => ({ text: o, original: null }),
  t: (k) => UI_STRINGS[k],
  showingEnglish: false, toggleLanguage: () => {},
};

const LanguageContext = createContext<LanguageContextValue>(fallback);


export function LanguageProvider({ children }: { children: ReactNode }) {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [showOriginal, setShowOriginal] = useState(false);
  const lang = user?.preferredLanguage || 'en';
  // Content is localized server-side per viewer, so refetch everything when
  // the language changes.
  useEffect(() => {
    queryClient.invalidateQueries();
  }, [lang, queryClient]);

  // Hindi labels are hand-written; every other language's UI text is handled
  // by <AutoTranslate/>, which translates the rendered English in place.
  const uiStrings = useMemo<Partial<Record<UIKey, string>>>(() => (lang === 'hi' ? HINDI_STRINGS : {}), [lang]);

  const translatedField = useCallback((task: Task, field: Field) => {
    const tr = task.translations?.[lang];
    const fromMap = field === 'title' ? tr?.title : tr?.description;
    const fromServer = field === 'title' ? task.displayTitle : task.displayDescription;
    return fromMap || fromServer || (field === 'title' ? task.title : task.description || '');
  }, [lang]);

  const value = useMemo<LanguageContextValue>(() => {
    const displayField = (task: Task, field: Field) => {
      const original = field === 'title' ? task.title : task.description || '';
      return showOriginal ? original : translatedField(task, field);
    };
    const originalField = (task: Task, field: Field) => {
      const original = field === 'title' ? task.title : task.description || '';
      if (showOriginal || !original) return null;
      return translatedField(task, field).trim() !== original.trim() ? original : null;
    };
    const pick = (original = '', translated?: string) => {
      if (showOriginal || !translated || translated.trim() === original.trim()) return { text: original, original: null };
      return { text: translated, original };
    };
    const setLanguage = async (code: string) => {
      await api.put('/profile', { preferredLanguage: code });
      await refreshUser();
    };
    return {
      lang, showOriginal, displayField, originalField, pick, setLanguage,
      toggleOriginal: () => setShowOriginal((p) => !p),
      t: (k: UIKey) => uiStrings[k] || UI_STRINGS[k],
      showingEnglish: showOriginal,
      toggleLanguage: () => setShowOriginal((p) => !p),
    };
  }, [lang, showOriginal, translatedField, uiStrings, refreshUser]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useLanguage = () => useContext(LanguageContext);
