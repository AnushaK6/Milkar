import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';
import { phoneError, nameError } from '../lib/validate';

const LANGUAGES = [
  { code: 'en', label: 'English' }, { code: 'hi', label: 'हिंदी' },
  { code: 'ta', label: 'Tamil' }, { code: 'te', label: 'Telugu' },
  { code: 'ml', label: 'Malayalam' }, { code: 'kn', label: 'Kannada' },
  { code: 'mr', label: 'Marathi' }, { code: 'bn', label: 'Bengali' },
  { code: 'fr', label: 'Français' }, { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' }, { code: 'ar', label: 'العربية' },
  { code: 'zh', label: '中文' },
];

export function ProfileScreen() {
  const navigate = useNavigate();
  const { user, signOut, refreshUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [language, setLanguage] = useState(user?.preferredLanguage || 'en');
  const [phoneVisibility, setPhoneVisibility] = useState(user?.phoneVisibility || 'admins');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const updateMutation = useMutation({
    mutationFn: () => api.put('/profile', { name, phone, preferredLanguage: language, phoneVisibility }),
    onSuccess: () => { toast.success('Profile updated'); refreshUser(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete('/profile'),
    onSuccess: () => { toast.success('Account deleted'); signOut(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="festive-header px-4 pt-12 pb-6">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)}><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold">Profile</h1>
        </div>
      </div>

      <div className="px-4 py-4 space-y-4">
        <div className="bg-white rounded-xl p-4 space-y-4">
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Name</label>
            <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Phone number</label>
            <input className={`input ${phoneError(phone) ? '!border-red-300' : ''}`} type="tel" inputMode="tel" maxLength={24} placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
            {phoneError(phone) && <p className="text-xs text-red-600 mt-1">{phoneError(phone)}</p>}
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Preferred language</label>
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code} translate="no">{l.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Who can see your phone?</label>
            <select className="input" value={phoneVisibility} onChange={(e) => setPhoneVisibility(e.target.value as 'admins' | 'all' | 'none')}>
              <option value="admins">Admins only</option>
              <option value="all">Everyone on shared tasks</option>
              <option value="none">No one</option>
            </select>
          </div>
          <button onClick={() => { const bad = nameError(name) || phoneError(phone); if (bad) { toast.error(bad); return; } updateMutation.mutate(); }} disabled={updateMutation.isPending} className="btn-primary w-full">
            {updateMutation.isPending ? 'Saving...' : 'Save changes'}
          </button>
        </div>

        <div className="bg-white rounded-xl p-4">
          <p className="text-sm text-gray-500 mb-1">Email</p>
          <p className="font-medium text-gray-900">{user?.email}</p>
        </div>

        {user?.kudosCount !== undefined && user.kudosCount > 0 && (
          <div className="bg-yellow-50 rounded-xl p-4 text-center">
            <p className="text-2xl mb-1">🏅</p>
            <p className="font-semibold text-yellow-700">{user.kudosCount} kudos earned</p>
          </div>
        )}

        <button
          onClick={() => setShowDeleteConfirm(true)}
          className="w-full border border-red-200 text-red-600 rounded-xl py-3 flex items-center justify-center gap-2"
        >
          <Trash2 size={16} /> Delete my account
        </button>

        {showDeleteConfirm && (
          <div className="bg-red-50 rounded-xl p-4 space-y-3">
            <p className="text-sm font-medium text-red-700">This permanently deletes your account. You cannot undo this.</p>
            <div className="flex gap-2">
              <button onClick={() => setShowDeleteConfirm(false)} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-2">Cancel</button>
              <button onClick={() => deleteMutation.mutate()} className="flex-1 bg-red-600 text-white rounded-xl py-2">Yes, delete</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
