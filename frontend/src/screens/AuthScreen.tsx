import { useState } from 'react';
import { signUp, signIn, confirmSignUp, resendSignUpCode, signInWithRedirect } from 'aws-amplify/auth';
import toast from 'react-hot-toast';
import { emailError, nameError, phoneError } from '../lib/validate';
import { Logo } from '../components/Logo';
import { Field, TextInput, PasswordInput, PhoneVisibilityPicker, type PhoneVisibility } from '../components/Form';
import { User, Mail, Lock, Phone, Languages, KeyRound, ListChecks, Mic, Wallet } from 'lucide-react';

type Mode = 'signin' | 'signup' | 'confirm';

// Google sign-in needs a Google IdP on the user pool; show the button only once it's configured.
const GOOGLE_ENABLED = import.meta.env.VITE_GOOGLE_SIGNIN === 'true';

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

// "98765 43210" → "+919876543210" (Indian numbers without a country code)
const toE164 = (p: string) => {
  const t = p.trim();
  if (!t) return undefined;
  const digits = t.replace(/\D/g, '');
  return t.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
};

export function AuthScreen({ joinCode }: { joinCode?: string } = {}) {
  const [mode, setMode] = useState<Mode>(joinCode ? 'signup' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState('en');
  const [phoneVisibility, setPhoneVisibility] = useState<PhoneVisibility>('admins');
  const [confirmCode, setConfirmCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    // Cognito also enforces the email format and password policy; these give
    // a clearer message first. Phone must be E.164 for Cognito (+919876543210).
    const bad = nameError(name) || emailError(email) || (password.length < 8 ? 'Password must be at least 8 characters' : null) || phoneError(phone);
    if (bad) { toast.error(bad); return; }
    setLoading(true);
    try {
      await signUp({
        username: email,
        password,
        options: {
          // Phone is optional: leave the attribute out entirely when it's blank
          // (Amplify would otherwise send an empty phone_number, which Cognito rejects)
          userAttributes: {
            email, name,
            ...(phone.trim() ? { phone_number: toE164(phone), 'custom:phone_visibility': phoneVisibility } : {}),
            'custom:preferred_language': language,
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
    <div className="min-h-screen lg:grid lg:grid-cols-2">
      {/* Hero (top band on phones, left half on desktop) */}
      <div className="festive-header lg:!rounded-none px-6 pt-10 pb-16 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-80 h-80 rounded-full bg-white/10 blur-2xl pointer-events-none" />
        <div className="absolute -left-16 bottom-0 w-64 h-64 rounded-full bg-amber-300/20 blur-3xl pointer-events-none" />
        <Logo size={40} tagline />
        <div className="mt-8 lg:mt-0 max-w-md relative">
          <h1 className="text-3xl lg:text-5xl font-extrabold leading-[1.08] tracking-tight">Many hands,<br />one board.</h1>
          <p className="text-white/85 mt-3 lg:text-lg">Post the jobs, share them out, see what's done — for birthdays, weddings, parties, festivals and community drives. In everyone's own language.</p>
          <ul className="hidden lg:grid gap-3 mt-8">
            {[
              { I: ListChecks, t: 'Claim a task in one tap', s: 'Everyone sees who is on what, and what is late' },
              { I: Mic, t: 'Speak it, in any language', s: 'Voice notes become tasks; everything is translated' },
              { I: Wallet, t: 'Money tracked fairly', s: 'Requests, approvals, receipts and who to pay back' },
            ].map(({ I, t, s }) => (
              <li key={t} className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-xl bg-white/15 ring-1 ring-white/25 flex items-center justify-center flex-shrink-0"><I size={18} /></span>
                <span><span className="block font-semibold">{t}</span><span className="block text-sm text-white/70">{s}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="hidden lg:block text-white/55 text-xs relative">🎂 💍 🎆 🎄 🪔 🏆 · Built on AWS</p>
      </div>

      <div className="flex items-start lg:items-center justify-center px-4 -mt-10 lg:mt-0 pb-10 relative z-10">
      <div className="w-full max-w-sm card p-6 animate-fade-up">
        {mode !== 'confirm' && (
          <div className="grid grid-cols-2 p-1 bg-gray-100 rounded-xl mb-5 text-sm font-semibold" role="tablist">
            {(['signin', 'signup'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
                className={`py-2 rounded-lg transition ${mode === m ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
                {m === 'signin' ? 'Sign in' : 'Sign up'}
              </button>
            ))}
          </div>
        )}
        <div className="mb-5">
          <h2 className="text-xl font-extrabold text-gray-900">{mode === 'signup' ? 'Create your account' : mode === 'confirm' ? 'Check your email' : 'Welcome back'}</h2>
          <p className="text-sm text-gray-500 mt-0.5">{mode === 'signup' ? 'Takes less than a minute.' : mode === 'confirm' ? 'We sent you a code.' : 'Sign in to see your events.'}</p>
        </div>

        {joinCode && (
          <div className="mb-5 rounded-xl bg-indigo-50 border border-indigo-100 px-4 py-3 text-center">
            <p className="text-sm font-semibold text-indigo-700">You've been invited to an event</p>
            <p className="text-xs text-indigo-500 mt-0.5">Sign up or sign in to join with code <span className="font-mono font-bold tracking-wider">{joinCode}</span></p>
          </div>
        )}

        {mode !== 'confirm' && GOOGLE_ENABLED && (
          <>
            <button
              type="button"
              onClick={() => signInWithRedirect({ provider: 'Google' }).catch((e) => toast.error(e.message || 'Google sign-in failed'))}
              className="w-full flex items-center justify-center gap-3 border border-gray-200 rounded-xl py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 mb-4"
            >
              <svg width="18" height="18" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.1l6.7-6.7C35.8 2.4 30.3 0 24 0 14.7 0 6.8 5.4 2.9 13.3l7.8 6C12.4 13 17.8 9.5 24 9.5z"/>
                <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 6.1-10 6.1-17z"/>
                <path fill="#FBBC05" d="M10.7 28.7A14.6 14.6 0 0 1 9.5 24c0-1.6.3-3.2.7-4.7l-7.8-6A23.9 23.9 0 0 0 0 24c0 3.9.9 7.5 2.9 10.7l7.8-6z"/>
                <path fill="#34A853" d="M24 48c6.3 0 11.6-2.1 15.5-5.6l-7.5-5.8c-2.1 1.4-4.8 2.3-8 2.3-6.2 0-11.5-4.2-13.3-9.9l-7.8 6C6.8 42.6 14.7 48 24 48z"/>
              </svg>
              Continue with Google
            </button>
            <div className="relative mb-4">
              <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-200" /></div>
              <span className="relative block text-center bg-white w-8 mx-auto text-xs text-gray-400">or</span>
            </div>
          </>
        )}

        {mode === 'confirm' && (
          <form onSubmit={handleConfirm} className="space-y-4">
            <p className="text-sm text-gray-500 text-center">Enter the code sent to {email}</p>
            <Field label="Confirmation code" icon={KeyRound}>
              <TextInput inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value.trim())} required className="tracking-[.3em] font-semibold" />
            </Field>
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
            <Field label="Email" icon={Mail}>
              <TextInput type="email" autoComplete="email" placeholder="you@example.com" value={email}
                onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password" icon={Lock}>
              <PasswordInput autoComplete="current-password" placeholder="Your password" value={password}
                onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <button className="btn-primary w-full" type="submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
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
            <Field label="Your name" icon={User} hint="This is how people in your events will see you">
              <TextInput autoComplete="name" placeholder="e.g. Priya Sharma" maxLength={60} value={name}
                onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="Email" icon={Mail}>
              <TextInput type="email" autoComplete="email" placeholder="you@example.com" value={email}
                onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password" icon={Lock} hint={password && password.length < 8 ? `${8 - password.length} more character${8 - password.length === 1 ? '' : 's'}` : 'At least 8 characters'}>
              <PasswordInput autoComplete="new-password" placeholder="Choose a password" value={password}
                onChange={(e) => setPassword(e.target.value)} minLength={8} required />
            </Field>
            <Field label="Phone" icon={Phone} optional error={phoneError(phone)} hint="So people on your tasks can call or WhatsApp you">
              <TextInput type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" maxLength={24} value={phone}
                invalid={!!phoneError(phone)} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field label="Language" icon={Languages} hint="Tasks and messages are shown to you in this language">
              <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map((l) => <option key={l.code} value={l.code} translate="no">{l.label}</option>)}
              </select>
            </Field>
            {phone.trim() && (
              <div>
                <p className="text-[13px] font-semibold text-gray-700 mb-1.5">Who can see your phone?</p>
                <PhoneVisibilityPicker compact value={phoneVisibility} onChange={setPhoneVisibility} />
              </div>
            )}

            <button className="btn-primary w-full" type="submit" disabled={loading}>
              {loading ? 'Creating account…' : 'Create account'}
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
    </div>
  );
}
