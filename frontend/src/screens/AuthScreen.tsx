import { useState } from 'react';
import {
  signUp, signIn, confirmSignUp, resendSignUpCode,
} from 'aws-amplify/auth';
import toast from 'react-hot-toast';

type Mode = 'signin' | 'signup' | 'confirm';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिंदी (Hindi)' },
  { code: 'ta', label: 'தமிழ் (Tamil)' },
  { code: 'te', label: 'తెలుగు (Telugu)' },
  { code: 'ml', label: 'മലയാളം (Malayalam)' },
  { code: 'kn', label: 'ಕನ್ನಡ (Kannada)' },
  { code: 'mr', label: 'मराठी (Marathi)' },
  { code: 'bn', label: 'বাংলা (Bengali)' },
  { code: 'gu', label: 'ગુજરાતી (Gujarati)' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'ar', label: 'العربية' },
  { code: 'zh', label: '中文' },
];

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState('en');
  const [phoneVisibility, setPhoneVisibility] = useState<'admins' | 'all' | 'none'>('admins');
  const [confirmCode, setConfirmCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await signUp({
        username: email,
        password,
        options: {
          userAttributes: {
            email, name,
            phone_number: phone || undefined,
            'custom:preferred_language': language,
            'custom:phone_visibility': phoneVisibility,
          },
        },
      });
      setMode('confirm');
      toast.success('Check your email for the confirmation code');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Sign up failed');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await confirmSignUp({ username: email, confirmationCode: confirmCode });
      await signIn({ username: email, password });
      toast.success('Welcome to Milkar!');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Confirmation failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await signIn({ username: email, password });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 to-purple-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-lg p-6">
        <div className="text-center mb-6">
          <div className="text-4xl mb-2">🎉</div>
          <h1 className="text-2xl font-bold text-indigo-600">Milkar</h1>
          <p className="text-sm text-gray-500 mt-1">Volunteer event task manager</p>
        </div>

        {mode === 'confirm' && (
          <form onSubmit={handleConfirm} className="space-y-4">
            <h2 className="text-lg font-semibold text-center">Confirm your email</h2>
            <p className="text-sm text-gray-500 text-center">Enter the code sent to {email}</p>
            <input
              className="input"
              type="text"
              placeholder="Confirmation code"
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
              required
            />
            <button className="btn-primary w-full" type="submit" disabled={loading}>
              {loading ? 'Confirming...' : 'Confirm'}
            </button>
            <button
              type="button"
              className="text-sm text-indigo-600 w-full text-center"
              onClick={() => resendSignUpCode({ username: email }).then(() => toast.success('Code resent'))}
            >
              Resend code
            </button>
          </form>
        )}

        {mode === 'signin' && (
          <form onSubmit={handleSignIn} className="space-y-4">
            <input className="input" type="email" placeholder="Email" value={email}
              onChange={(e) => setEmail(e.target.value)} required />
            <input className="input" type="password" placeholder="Password" value={password}
              onChange={(e) => setPassword(e.target.value)} required />
            <button className="btn-primary w-full" type="submit" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
            <p className="text-sm text-center text-gray-500">
              No account?{' '}
              <button type="button" className="text-indigo-600 font-medium" onClick={() => setMode('signup')}>
                Sign up
              </button>
            </p>
          </form>
        )}

        {mode === 'signup' && (
          <form onSubmit={handleSignUp} className="space-y-3">
            <input className="input" type="text" placeholder="Full name" value={name}
              onChange={(e) => setName(e.target.value)} required />
            <input className="input" type="email" placeholder="Email" value={email}
              onChange={(e) => setEmail(e.target.value)} required />
            <input className="input" type="password" placeholder="Password (min 8 chars)" value={password}
              onChange={(e) => setPassword(e.target.value)} minLength={8} required />
            <input className="input" type="tel" placeholder="Phone (optional)" value={phone}
              onChange={(e) => setPhone(e.target.value)} />

            <div>
              <label className="text-xs text-gray-500 mb-1 block">Preferred language</label>
              <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </div>

            <div>
              <label className="text-xs text-gray-500 mb-1 block">Who can see your phone number?</label>
              <select className="input" value={phoneVisibility} onChange={(e) => setPhoneVisibility(e.target.value as 'admins' | 'all' | 'none')}>
                <option value="admins">Admins only</option>
                <option value="all">Everyone on shared tasks</option>
                <option value="none">No one</option>
              </select>
            </div>

            <button className="btn-primary w-full" type="submit" disabled={loading}>
              {loading ? 'Creating account...' : 'Create account'}
            </button>
            <p className="text-sm text-center text-gray-500">
              Have an account?{' '}
              <button type="button" className="text-indigo-600 font-medium" onClick={() => setMode('signin')}>
                Sign in
              </button>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
