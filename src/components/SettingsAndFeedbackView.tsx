import React, { useEffect, useState } from 'react';
import { Bug, Download, LogOut, Save, Trash2 } from 'lucide-react';
import { authFetch, logOut } from '../lib/firebase.ts';
import { listAvailableVoices, speakInstruction } from '../lib/voice-haptic.ts';
import type { AlertSensitivity, NavigationMode, ThemeMode } from '../shared/navia-types.ts';

export interface UserRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  phoneNumber: string | null;
  role: string;
  primaryMode: NavigationMode;
  createdAt: string;
}

export interface ProfileRecord {
  preferredLanguage: string;
  themeMode: ThemeMode;
  fontScale: number;
  speechRate: number;
  speechVolume: number;
  voiceName: string;
  alertSensitivity: AlertSensitivity;
  hapticEnabled: boolean;
  accessibleRoutingOnly: boolean;
  avoidStairs: boolean;
  vehicleType: string;
  shareLocationConsent: boolean;
  cameraConsent: boolean;
  notificationsEnabled: boolean;
  dataRetentionDays: number;
}

interface SettingsAndFeedbackViewProps {
  user: UserRecord;
  profile: ProfileRecord;
  onUpdated: (u: UserRecord, p: ProfileRecord) => void;
  onAccountDeleted: () => void;
}

export const SettingsAndFeedbackView: React.FC<SettingsAndFeedbackViewProps> = ({
  user,
  profile,
  onUpdated,
  onAccountDeleted,
}) => {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber ?? '');
  const [primaryMode, setPrimaryMode] = useState<NavigationMode>(user.primaryMode);
  const [themeMode, setThemeMode] = useState<ThemeMode>(profile.themeMode);
  const [fontScale, setFontScale] = useState(profile.fontScale);
  const [speechRate, setSpeechRate] = useState(profile.speechRate);
  const [speechVolume, setSpeechVolume] = useState(profile.speechVolume);
  const [preferredLanguage, setPreferredLanguage] = useState(profile.preferredLanguage);
  const [voiceName, setVoiceName] = useState(profile.voiceName);
  const [alertSensitivity, setAlertSensitivity] = useState<AlertSensitivity>(profile.alertSensitivity);
  const [hapticEnabled, setHapticEnabled] = useState(profile.hapticEnabled);
  const [accessibleRoutingOnly, setAccessibleRoutingOnly] = useState(profile.accessibleRoutingOnly);
  const [avoidStairs, setAvoidStairs] = useState(profile.avoidStairs);
  const [vehicleType, setVehicleType] = useState(profile.vehicleType);
  const [shareLocationConsent, setShareLocationConsent] = useState(profile.shareLocationConsent);
  const [cameraConsent, setCameraConsent] = useState(profile.cameraConsent);
  const [dataRetentionDays, setDataRetentionDays] = useState(profile.dataRetentionDays);

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Feedback / Bug / Crash form
  const [fbType, setFbType] = useState<'FEEDBACK' | 'BUG' | 'CRASH'>('FEEDBACK');
  const [fbTitle, setFbTitle] = useState('');
  const [fbDetails, setFbDetails] = useState('');
  const [fbSeverity, setFbSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');

  useEffect(() => {
    setVoices(listAvailableVoices());
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          phoneNumber: phoneNumber.trim() || null,
          primaryMode,
          themeMode,
          fontScale,
          speechRate,
          speechVolume,
          preferredLanguage,
          voiceName,
          alertSensitivity,
          hapticEnabled,
          accessibleRoutingOnly,
          avoidStairs,
          vehicleType,
          shareLocationConsent,
          cameraConsent,
          dataRetentionDays,
        }),
      });
      const data = (await res.json()) as { user?: UserRecord; profile?: ProfileRecord; error?: string };
      if (!res.ok || !data.user || !data.profile) {
        throw new Error(data.error || 'Failed to save preferences');
      }
      onUpdated(data.user, data.profile);
      setNotice('Personalized accessibility, voice, and privacy preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    const res = await authFetch('/api/me/export');
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `navia-personal-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteAccount = async () => {
    const res = await authFetch('/api/me', { method: 'DELETE' });
    if (res.ok) {
      await logOut();
      onAccountDeleted();
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({
          type: fbType,
          category: primaryMode,
          title: fbTitle.trim(),
          details: fbDetails.trim(),
          severity: fbSeverity,
          deviceInfo: {
            platform: navigator.platform || 'Web',
            osVersion: navigator.userAgent.slice(0, 80),
            appVersion: '1.0.0-beta',
            hasGnss: 'geolocation' in navigator,
            hasBle: 'bluetooth' in navigator,
            hasCamera: Boolean(navigator.mediaDevices),
            hasAccelerometer: 'DeviceMotionEvent' in window,
          },
        }),
      });
      if (!res.ok) throw new Error('Failed to submit feedback');
      setFbTitle('');
      setFbDetails('');
      setNotice('Thank you! Your testing report has been logged for the NAVIA engineering team.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feedback submission failed');
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div role="status" className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="p-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Profile, Accessibility, Voice & Privacy Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="lg:col-span-7 navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
        >
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold">Personalization, Accessibility &amp; Privacy</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Account: {user.email} · Role: {user.role} · Member since{' '}
                {new Date(user.createdAt).toLocaleDateString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void logOut()}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 min-h-[40px]"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm min-h-[42px]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Phone Number (Emergency Profile)</label>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+44..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm min-h-[42px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Primary Mode</label>
              <select
                value={primaryMode}
                onChange={(e) => setPrimaryMode(e.target.value as NavigationMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[42px]"
              >
                <option value="BLIND">Blind / Visually Impaired</option>
                <option value="DRIVER">Driver</option>
                <option value="PEDESTRIAN">Pedestrian</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Visual Theme</label>
              <select
                value={themeMode}
                onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[42px]"
              >
                <option value="light">Light Mode</option>
                <option value="dark">Dark Mode</option>
                <option value="high-contrast">High-Contrast Accessible</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Language</label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[42px]"
              >
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="fr-FR">Français</option>
                <option value="de-DE">Deutsch</option>
                <option value="es-ES">Español</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="flex justify-between text-xs font-semibold mb-1">
                <span>Font Scale</span>
                <span className="font-mono tabular-nums">{fontScale.toFixed(2)}x</span>
              </label>
              <input
                type="range"
                min={0.9}
                max={1.4}
                step={0.05}
                value={fontScale}
                onChange={(e) => setFontScale(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <div>
              <label className="flex justify-between text-xs font-semibold mb-1">
                <span>Speech Speed</span>
                <span className="font-mono tabular-nums">{speechRate.toFixed(1)}x</span>
              </label>
              <input
                type="range"
                min={0.6}
                max={1.8}
                step={0.1}
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <div>
              <label className="flex justify-between text-xs font-semibold mb-1">
                <span>Speech Volume</span>
                <span className="font-mono tabular-nums">{Math.round(speechVolume * 100)}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.1}
                value={speechVolume}
                onChange={(e) => setSpeechVolume(Number(e.target.value))}
                className="w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Voice Persona</label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
              >
                <option value="default">System Default</option>
                {voices.slice(0, 12).map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Vision Alert Sensitivity</label>
              <select
                value={alertSensitivity}
                onChange={(e) => setAlertSensitivity(e.target.value as AlertSensitivity)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
              >
                <option value="low">Low (Urgent only)</option>
                <option value="medium">Medium (Balanced)</option>
                <option value="high">High (Detailed cues)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Driver Vehicle Profile</label>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
              >
                <option value="sedan">Standard Car</option>
                <option value="ev">Electric Vehicle</option>
                <option value="motorcycle">Motorcycle</option>
                <option value="van">Commercial Van</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={hapticEnabled}
                onChange={(e) => setHapticEnabled(e.target.checked)}
              />
              <span>Enable directional haptic alerts</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={accessibleRoutingOnly}
                onChange={(e) => setAccessibleRoutingOnly(e.target.checked)}
              />
              <span>Prefer accessible step-free pedestrian routes</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={avoidStairs}
                onChange={(e) => setAvoidStairs(e.target.checked)}
              />
              <span>Avoid stairs where map metadata permits</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={shareLocationConsent}
                onChange={(e) => setShareLocationConsent(e.target.checked)}
              />
              <span>Consent to share live SOS location with emergency contacts</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cameraConsent}
                onChange={(e) => setCameraConsent(e.target.checked)}
              />
              <span>Consent to on-demand NAVIA VISION camera frame analysis</span>
            </label>
            <label className="flex items-center gap-2">
              <span>Retention (days):</span>
              <input
                type="number"
                min={1}
                max={365}
                value={dataRetentionDays}
                onChange={(e) => setDataRetentionDays(Number(e.target.value))}
                className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 min-h-[42px]"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  speakInstruction(
                    'NAVIA voice speed and volume test.',
                    { language: preferredLanguage, rate: speechRate, volume: speechVolume, voiceName },
                    'URGENT',
                  )
                }
                className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold min-h-[42px]"
              >
                Test Voice
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExportData()}
                className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 min-h-[42px]"
              >
                <Download className="w-4 h-4" />
                <span>Export Data</span>
              </button>
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="px-3.5 py-2.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-semibold min-h-[42px]"
                >
                  Delete Account
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDeleteAccount()}
                  className="px-3.5 py-2.5 rounded-lg bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 min-h-[42px]"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Confirm Deletion</span>
                </button>
              )}
            </div>
          </div>
        </form>

        {/* Beta Tester Feedback, Bug & Crash Reporting */}
        <form
          onSubmit={(e) => void handleSubmitFeedback(e)}
          className="lg:col-span-5 navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 h-fit"
        >
          <div className="flex items-center gap-2">
            <Bug className="w-5 h-5 text-blue-700" />
            <h2 className="text-lg font-bold">Beta Testing Feedback &amp; Bug Report</h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Report positioning accuracy issues, offline route bugs, voice latency, or device compatibility findings.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <select
              value={fbType}
              onChange={(e) => setFbType(e.target.value as 'FEEDBACK' | 'BUG' | 'CRASH')}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            >
              <option value="FEEDBACK">Usability Feedback</option>
              <option value="BUG">Functional Bug</option>
              <option value="CRASH">Crash / Freeze Report</option>
            </select>
            <select
              value={fbSeverity}
              onChange={(e) =>
                setFbSeverity(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')
              }
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            >
              <option value="LOW">Severity: Low</option>
              <option value="MEDIUM">Severity: Medium</option>
              <option value="HIGH">Severity: High</option>
              <option value="CRITICAL">Severity: Critical</option>
            </select>
          </div>

          <input
            type="text"
            required
            minLength={3}
            value={fbTitle}
            onChange={(e) => setFbTitle(e.target.value)}
            placeholder="Short summary of observation"
            className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[42px]"
          />

          <textarea
            required
            minLength={5}
            rows={4}
            value={fbDetails}
            onChange={(e) => setFbDetails(e.target.value)}
            placeholder="Describe device conditions, lighting, connectivity, or steps to reproduce..."
            className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />

          <button
            type="submit"
            className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-blue-700 text-white text-xs font-semibold min-h-[42px]"
          >
            Submit Tester Report
          </button>
        </form>
      </div>
    </div>
  );
};
