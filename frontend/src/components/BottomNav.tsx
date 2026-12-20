import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Home, LayoutDashboard, Megaphone, Users, IndianRupee } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { api } from '../lib/api';
import type { Notification } from '../lib/types';

type NavTab = 'tasks' | 'updates' | 'people' | 'money';

export function BottomNav({ eventId, active }: { eventId: string; active: NavTab }) {
  const navigate = useNavigate();
  const { t } = useLanguage();
  // Shares the cache with the header bell, so no extra request most of the time
  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 30000,
  });
  const unread = notifications.filter((n) => !n.read && (!n.eventId || n.eventId === eventId)).length;

  const tabs = [
    { key: 'home', label: 'Home', icon: Home, path: '/' },
    { key: 'tasks', label: t('tasks'), icon: LayoutDashboard, path: `/events/${eventId}` },
    { key: 'updates', label: t('updates'), icon: Megaphone, path: `/events/${eventId}/updates`, badge: unread },
    { key: 'people', label: t('people'), icon: Users, path: `/events/${eventId}/people` },
    { key: 'money', label: t('money'), icon: IndianRupee, path: `/events/${eventId}/money` },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-30 px-3 tab-bar pointer-events-none">
      <div className="pointer-events-auto flex max-w-md mx-auto bg-white/90 backdrop-blur-xl rounded-2xl border border-gray-100 shadow-lift px-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => navigate(tab.path)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex-1 flex flex-col items-center py-2 transition ${isActive ? 'text-indigo-700' : 'text-gray-400 hover:text-gray-700'}`}
            >
              <span className={`relative flex items-center justify-center w-11 h-7 rounded-full transition ${isActive ? 'bg-indigo-100' : ''}`}>
                <Icon size={20} strokeWidth={isActive ? 2.4 : 2} />
                {!!tab.badge && (
                  <span className="absolute -top-1.5 -right-2.5 bg-pink-600 text-white text-[10px] font-bold rounded-full px-1 min-w-[16px] leading-4 text-center">
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </span>
              <span className={`text-[11px] mt-0.5 ${isActive ? 'font-bold' : ''}`}>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
