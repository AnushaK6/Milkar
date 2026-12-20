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
    <nav className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur border-t border-orange-100 tab-bar z-30 shadow-[0_-4px_20px_-12px_rgba(124,45,146,.35)]">
      <div className="flex max-w-xl mx-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => navigate(tab.path)}
              className={`relative flex-1 flex flex-col items-center pt-2 pb-1 transition ${isActive ? 'text-indigo-600' : 'text-gray-400 hover:text-gray-600'}`}
            >
              {isActive && <span className="absolute top-0 h-1 w-10 rounded-b-full bg-gradient-to-r from-orange-400 to-pink-600" />}
              <span className="relative">
                <Icon size={22} strokeWidth={isActive ? 2.4 : 2} />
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
