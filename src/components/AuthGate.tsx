import React, { useState } from 'react';
import { Eye, Car, Footprints, ShieldCheck, ArrowRight, KeyRound, Mail, UserPlus } from 'lucide-react';
import {
  registerWithEmail,
  requestPasswordReset,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase.ts';
import type { NavigationMode } from '../shared/navia-types.ts';

interface AuthGateProps {
  onAuthenticated: (preferredMode?: NavigationMode, displayName?: string, language?: string) => Promise<void>;
}

const HERO_IMAGE = '/src/assets/images/navia_urban_mobility_hero_1797508165341.jpg';

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [authTab, setAuthTab] = useState<'signin' | 'register' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [primaryMode, setPrimaryMode] = useState<NavigationMode>('PEDESTRIAN');
  const [preferredLanguage, setPreferredLanguage] = useState('en-US');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      await onAuthenticated(primaryMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not complete.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (authTab === 'signin') {
        await signInWithEmail(email.trim(), password);
        await onAuthenticated();
      } else if (authTab === 'register') {
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        await registerWithEmail(email.trim(), password, displayName.trim());
        await onAuthenticated(primaryMode, displayName.trim(), preferredLanguage);
      } else {
        await requestPasswordReset(email.trim());
        setNotice('Password recovery email sent. Check your inbox to reset your password.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="text-xl font-bold tracking-tight font-display whitespace-nowrap shrink-0">
            NAVIA
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#modes" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Accessibility
            </a>
            <a href="#modes" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Hybrid Positioning
            </a>
            <a href="#modes" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Offline Maps
            </a>
            <a href="#modes" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Vision AI
            </a>
          </nav>
          <button
            type="button"
            onClick={() => setAuthTab('register')}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            Create Account
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        {/* Left Hero Column */}
        <section className="lg:col-span-7 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              Universal Mobility &amp; Environmental Awareness Platform
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-white text-balance leading-[1.12]">
              Navigation built for every traveler, online or offline.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              NAVIA combines satellite GNSS, registered BLE beacons, cellular reference estimation,
              offline OpenStreetMap corridors, and NAVIA VISION environmental analysis into tailored
              experiences for blind users, drivers, and pedestrians.
            </p>
          </div>

          {/* Hero Visual */}
          <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 aspect-video">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE}
                alt="Sunlit urban pedestrian crossing with tactile paving and traffic signal"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-slate-100 dark:bg-slate-900">
                <Footprints className="w-10 h-10 text-blue-700 mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  NAVIA Multimodal Urban Navigation
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white">
              <p className="text-sm font-medium">
                Know where you are · Understand what is around you · Identify hazards honestly
              </p>
              <p className="text-xs text-slate-200 mt-1">
                Visual &amp; sensor estimates assist awareness and never replace primary mobility aids or driver attention.
              </p>
            </div>
          </div>

          {/* Three Experience Summary */}
          <div id="modes" className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Eye className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <span>Blind Voice-First</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Spoken turn-by-turn guidance, directional haptics, crossing warnings, and on-demand scene descriptions.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Car className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <span>Driver Audio Cockpit</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Low-distraction road routing, GNSS loss alerts, fuel and EV hubs, and community hazard audio warnings.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Footprints className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <span>Pedestrian Paths</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Walkway routing, step-free preferences, nearby hospitals and transit stops, plus offline corridor packs.
              </p>
            </div>
          </div>
        </section>

        {/* Right Auth Panel */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                {authTab === 'signin'
                  ? 'Sign in to NAVIA'
                  : authTab === 'register'
                    ? 'Create your NAVIA account'
                    : 'Recover password'}
              </h2>
              <ShieldCheck className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
            </div>

            {/* Segmented Control */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signin');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[40px] ${
                  authTab === 'signin'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('register');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[40px] ${
                  authTab === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Register
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('reset');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[40px] ${
                  authTab === 'reset'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Recovery
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200"
              >
                {error}
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="p-3.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200"
              >
                {notice}
              </div>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-sm font-semibold text-slate-900 dark:text-white flex items-center justify-center gap-2 transition-colors min-h-[44px] disabled:opacity-60"
            >
              <span>Continue with Google</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="relative flex items-center justify-center">
              <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
              <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-500 whitespace-nowrap">
                or use email credentials
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {authTab === 'register' && (
                <>
                  <div>
                    <label htmlFor="navia-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Display Name
                    </label>
                    <input
                      id="navia-name"
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your preferred name"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 min-h-[44px]"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Primary Navigation Profile
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'BLIND', label: 'Blind / Low Vision' },
                          { id: 'DRIVER', label: 'Driver' },
                          { id: 'PEDESTRIAN', label: 'Pedestrian' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setPrimaryMode(mode.id)}
                          className={`py-2 px-2.5 rounded-lg border text-xs font-semibold transition-colors min-h-[44px] ${
                            primaryMode === mode.id
                              ? 'border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="navia-lang" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Preferred Voice &amp; Interface Language
                    </label>
                    <select
                      id="navia-lang"
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm min-h-[44px]"
                    >
                      <option value="en-US">English (US)</option>
                      <option value="en-GB">English (UK)</option>
                      <option value="fr-FR">Français</option>
                      <option value="de-DE">Deutsch</option>
                      <option value="es-ES">Español</option>
                      <option value="rw-RW">Kinyarwanda / Regional</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="navia-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    id="navia-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="traveler@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 min-h-[44px]"
                  />
                </div>
              </div>

              {authTab !== 'reset' && (
                <div>
                  <label htmlFor="navia-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      id="navia-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 min-h-[44px]"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors min-h-[44px] disabled:opacity-60"
              >
                {authTab === 'register' && <UserPlus className="w-4 h-4" />}
                <span>
                  {loading
                    ? 'Authenticating...'
                    : authTab === 'signin'
                      ? 'Sign In'
                      : authTab === 'register'
                        ? 'Create Personalized Account'
                        : 'Send Recovery Link'}
                </span>
              </button>
            </form>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 pt-6 border-t border-slate-200 dark:border-slate-800 mt-6 leading-relaxed">
            Location and camera permissions are strictly isolated per account. NAVIA never sells
            personal location data or stores raw camera footage.
          </p>
        </section>
      </main>
    </div>
  );
};
