import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { Task } from '../lib/types';
import { useAuth } from './AuthContext';

interface LanguageContextValue {
  showingEnglish: boolean;
  toggleLanguage: () => void;
  displayField: (task: Task, field: 'title' | 'description') => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  showingEnglish: false,
  toggleLanguage: () => {},
  displayField: (task, field) => field === 'title' ? task.title : (task.description || ''),
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [showingEnglish, setShowingEnglish] = useState(false);
  const nativeLang = user?.preferredLanguage || 'en';

  const displayField = (task: Task, field: 'title' | 'description'): string => {
    if (showingEnglish || nativeLang === 'en') {
      return field === 'title' ? task.title : (task.description || '');
    }
    // Try stored translations map first (populated by backend at task-create time)
    const tr = task.translations?.[nativeLang];
    if (tr) return field === 'title' ? (tr.title || task.title) : (tr.description || task.description || '');
    // Fall back to displayTitle/displayDescription set by backend for the current user
    return field === 'title'
      ? (task.displayTitle || task.title)
      : (task.displayDescription || task.description || '');
  };

  return (
    <LanguageContext.Provider value={{ showingEnglish, toggleLanguage: () => setShowingEnglish(p => !p), displayField }}>
      {children}
    </LanguageContext.Provider>
  );
}

export const useLanguage = () => useContext(LanguageContext);
