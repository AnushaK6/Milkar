import { useNavigate } from 'react-router-dom';
import { LayoutList, Bell, Users, DollarSign } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type NavTab = 'tasks' | 'updates' | 'people' | 'money';

export function BottomNav({ eventId, active }: { eventId: string; active: NavTab }) {
  const navigate = useNavigate();
  const { t } = useLanguage();

  const tabs = [
    { key: 'tasks', label: t('tasks'), icon: LayoutList, path: `/events/${eventId}` },
    { key: 'updates', label: t('updates'), icon: Bell, path: `/events/${eventId}/updates` },
    { key: 'people', label: t('people'), icon: Users, path: `/events/${eventId}/people` },
    { key: 'money', label: t('money'), icon: DollarSign, path: `/events/${eventId}/money` },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 tab-bar z-30">
      <div className="flex">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => navigate(tab.path)}
              className={`flex-1 flex flex-col items-center py-2 ${isActive ? 'text-indigo-600' : 'text-gray-400'}`}
            >
              <Icon size={22} />
              <span className="text-xs mt-0.5">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
