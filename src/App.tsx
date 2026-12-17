import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Camera,
  Compass,
  Map as MapIcon,
  Navigation,
  PhoneCall,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { auth, authFetch } from './lib/firebase.ts';
import { listOfflineRegionPacks, type OfflineRegionPack } from './lib/offline-store.ts';
import { speakInstruction, triggerHapticPattern } from './lib/voice-haptic.ts';
import type { HybridPositionResult, NavigationMode, UserRole } from './shared/navia-types.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { NavigationWorkspace, type SavedDestItem } from './components/NavigationWorkspace.tsx';
import { NaviaVisionView } from './components/NaviaVisionView.tsx';
import { HybridPositioningView, type BleBeaconRecord } from './components/HybridPositioningView.tsx';
import {
  CommunityAndOfflineView,
  type EmergencyContactRecord,
  type RoadReportRecord,
} from './components/CommunityAndOfflineView.tsx';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import {
  SettingsAndFeedbackView,
  type ProfileRecord,
  type UserRecord,
} from './components/SettingsAndFeedbackView.tsx';

type AppTab = 'navigate' | 'vision' | 'positioning' | 'community' | 'settings' | 'admin';

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [userRecord, setUserRecord] = useState<UserRecord | null>(null);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [activeMode, setActiveMode] = useState<NavigationMode>('PEDESTRIAN');
  const [activeTab, setActiveTab] = useState<AppTab>('navigate');

  const [position, setPosition] = useState<HybridPositionResult | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [downloadedPacks, setDownloadedPacks] = useState<OfflineRegionPack[]>([]);
  const [savedDestinations, setSavedDestinations] = useState<SavedDestItem[]>([]);
  const [roadReports, setRoadReports] = useState<RoadReportRecord[]>([]);
  const [beacons, setBeacons] = useState<BleBeaconRecord[]>([]);
  const [contacts, setContacts] = useState<EmergencyContactRecord[]>([]);

  const [sosBanner, setSosBanner] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  // Sync browser online/offline events
  useEffect(() => {
    const goOffline = () => setIsOfflineMode(true);
    const goOnline = () => setIsOfflineMode(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  // Apply personalized themeMode and fontScale to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'high-contrast');
    if (profile?.themeMode === 'dark') {
      root.classList.add('dark');
    } else if (profile?.themeMode === 'high-contrast') {
      root.classList.add('dark', 'high-contrast');
    }
    root.style.setProperty('--navia-font-scale', String(profile?.fontScale ?? 1.0));
  }, [profile?.themeMode, profile?.fontScale]);

  const loadWorkspaceData = useCallback(async () => {
    const packs = await listOfflineRegionPacks().catch(() => []);
    setDownloadedPacks(packs);

    if (!navigator.onLine) return;

    const [destRes, repRes, beaRes, conRes] = await Promise.all([
      authFetch('/api/destinations'),
      authFetch('/api/reports'),
      authFetch('/api/positioning/beacons'),
      authFetch('/api/contacts'),
    ]);

    if (destRes.ok) {
      const d = (await destRes.json()) as { destinations: SavedDestItem[] };
      setSavedDestinations(d.destinations ?? []);
    }
    if (repRes.ok) {
      const r = (await repRes.json()) as { reports: RoadReportRecord[] };
      setRoadReports(r.reports ?? []);
    }
    if (beaRes.ok) {
      const b = (await beaRes.json()) as { beacons: BleBeaconRecord[] };
      setBeacons(b.beacons ?? []);
    }
    if (conRes.ok) {
      const c = (await conRes.json()) as { contacts: EmergencyContactRecord[] };
      setContacts(c.contacts ?? []);
    }
  }, []);

  const bootstrapSession = useCallback(
    async (preferredMode?: NavigationMode, displayName?: string, language?: string) => {
      setBootError(null);
      const res = await authFetch('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          primaryMode: preferredMode,
          displayName,
          preferredLanguage: language,
        }),
      });
      const data = (await res.json()) as {
        user?: UserRecord;
        profile?: ProfileRecord;
        error?: string;
      };
      if (!res.ok || !data.user || !data.profile) {
        throw new Error(data.error || 'Failed to load NAVIA account');
      }
      setUserRecord(data.user);
      setProfile(data.profile);
      setActiveMode(data.user.primaryMode);
      await loadWorkspaceData();
    },
    [loadWorkspaceData],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
      if (fbUser) {
        void bootstrapSession().catch((err) => {
          setBootError(err instanceof Error ? err.message : 'Session initialization failed');
        });
      } else {
        setUserRecord(null);
        setProfile(null);
      }
    });
    return () => unsub();
  }, [bootstrapSession]);

  // Real Browser GNSS Positioning Watcher
  const requestBrowserGnss = useCallback(() => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      async (geo) => {
        const gnssPayload = {
          latitude: geo.coords.latitude,
          longitude: geo.coords.longitude,
          accuracyMeters: Math.max(4, geo.coords.accuracy || 15),
          speedMps: geo.coords.speed ?? 0,
          headingDeg: geo.coords.heading ?? 0,
          timestampMs: geo.timestamp || Date.now(),
        };

        if (isOfflineMode || !navigator.onLine) {
          setPosition({
            latitude: gnssPayload.latitude,
            longitude: gnssPayload.longitude,
            source: 'GNSS',
            accuracyMeters: Number(gnssPayload.accuracyMeters.toFixed(1)),
            confidence: 0.88,
            uncertaintyNote: 'Direct device GNSS satellite fix (offline mode).',
            isApproximate: gnssPayload.accuracyMeters > 25,
            jumpDetected: false,
            speedMps: gnssPayload.speedMps,
            headingDeg: gnssPayload.headingDeg,
            contributingSources: ['GNSS'],
            timestampIso: new Date().toISOString(),
          });
          return;
        }

        const res = await authFetch('/api/positioning/estimate', {
          method: 'POST',
          body: JSON.stringify({
            gnss: gnssPayload,
            previousEstimate: position,
          }),
        }).catch(() => null);

        if (res && res.ok) {
          const data = (await res.json()) as { estimate: HybridPositionResult };
          setPosition(data.estimate);
        }
      },
      () => {
        // If geolocation permission denied, leave position null until user selects hybrid fallback
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 15000 },
    );
  }, [isOfflineMode, position]);

  useEffect(() => {
    if (userRecord && !position) {
      requestBrowserGnss();
    }
  }, [userRecord, position, requestBrowserGnss]);

  const voiceConfig = {
    language: profile?.preferredLanguage ?? 'en-US',
    rate: profile?.speechRate ?? 1.0,
    volume: profile?.speechVolume ?? 1.0,
    voiceName: profile?.voiceName ?? 'default',
  };

  const handleTriggerSos = async () => {
    triggerHapticPattern('URGENT_PULSE', profile?.hapticEnabled ?? true);

    if (isOfflineMode || !navigator.onLine) {
      const msg =
        'Connectivity unavailable: Emergency SOS cannot be transmitted over the network. Dial local emergency services directly.';
      setSosBanner({ message: msg, isError: true });
      speakInstruction(msg, voiceConfig, 'URGENT');
      return;
    }

    try {
      const res = await authFetch('/api/emergency/sos', {
        method: 'POST',
        body: JSON.stringify({
          latitude: position?.latitude ?? 51.5074,
          longitude: position?.longitude ?? -0.1278,
          accuracyMeters: position?.accuracyMeters ?? 500,
          positioningSource: position?.source ?? 'UNAVAILABLE',
          note: `Emergency SOS triggered in ${activeMode} mode`,
        }),
      });
      const data = (await res.json()) as { notifiedContactsCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'SOS dispatch failed');

      const msg = `Emergency SOS logged at ${new Date().toLocaleTimeString()} via ${
        position?.source ?? 'last known fix'
      } (±${position?.accuracyMeters ?? 'unknown'}m). ${
        data.notifiedContactsCount ?? 0
      } trusted contact record(s) linked.`;
      setSosBanner({ message: msg });
      speakInstruction(msg, voiceConfig, 'URGENT');
    } catch (err) {
      setSosBanner({
        message: err instanceof Error ? err.message : 'Emergency SOS failed.',
        isError: true,
      });
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-600 dark:text-slate-300">
        Initializing NAVIA session...
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <AuthGate
        onAuthenticated={async (mode, name, lang) => {
          await bootstrapSession(mode, name, lang);
        }}
      />
    );
  }

  if (!userRecord || !profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-slate-50 dark:bg-slate-950">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          {bootError ? bootError : 'Loading personalized NAVIA profile...'}
        </p>
        {bootError && (
          <button
            type="button"
            onClick={() => void bootstrapSession()}
            className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold"
          >
            Retry Connection
          </button>
        )}
      </div>
    );
  }

  const isAdminStaff = ['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER', 'SUPPORT_AGENT'].includes(
    userRecord.role,
  );

  const allOfflineLandmarks = downloadedPacks.flatMap((p) => p.landmarks);

  const navTabs: Array<{ id: AppTab; label: string }> = [
    { id: 'navigate', label: 'Navigate' },
    { id: 'vision', label: 'NAVIA Vision' },
    { id: 'positioning', label: 'Positioning' },
    { id: 'community', label: 'Offline & Roads' },
    { id: 'settings', label: 'Settings' },
  ];
  if (isAdminStaff) {
    navTabs.push({ id: 'admin', label: 'Admin' });
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20 md:pb-10">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('navigate')}
            className="text-xl font-bold tracking-tight font-display whitespace-nowrap shrink-0 text-left"
          >
            NAVIA
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                  activeTab === item.id
                    ? 'border-blue-700 text-blue-700 dark:text-blue-400 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => void handleTriggerSos()}
            className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Emergency SOS</span>
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {sosBanner && (
          <div
            role="alert"
            className={`p-4 rounded-xl border flex items-start justify-between gap-4 text-xs ${
              sosBanner.isError
                ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200'
                : 'border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
            }`}
          >
            <p className="font-semibold">{sosBanner.message}</p>
            <button
              type="button"
              onClick={() => setSosBanner(null)}
              aria-label="Dismiss SOS notice"
              className="p-1 rounded hover:bg-black/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'navigate' && (
          <NavigationWorkspace
            activeMode={activeMode}
            onModeChange={(nextMode) => setActiveMode(nextMode)}
            position={position}
            voiceConfig={voiceConfig}
            hapticEnabled={profile.hapticEnabled}
            accessibleOnly={profile.accessibleRoutingOnly}
            isOfflineMode={isOfflineMode}
            savedDestinations={savedDestinations}
            roadReports={roadReports}
            beacons={beacons}
            offlineLandmarks={allOfflineLandmarks}
            onTriggerSos={handleTriggerSos}
            onOpenVisionDescribe={() => setActiveTab('vision')}
            onDestinationsChanged={loadWorkspaceData}
          />
        )}

        {activeTab === 'vision' && (
          <NaviaVisionView
            mode={activeMode}
            sensitivity={profile.alertSensitivity}
            onSensitivityChange={(val) => {
              setProfile((prev) => (prev ? { ...prev, alertSensitivity: val } : prev));
              void authFetch('/api/me/profile', {
                method: 'PATCH',
                body: JSON.stringify({ alertSensitivity: val }),
              });
            }}
            voiceConfig={voiceConfig}
            hapticEnabled={profile.hapticEnabled}
            cameraConsent={profile.cameraConsent}
            onGrantCameraConsent={async () => {
              setProfile((prev) => (prev ? { ...prev, cameraConsent: true } : prev));
              await authFetch('/api/me/profile', {
                method: 'PATCH',
                body: JSON.stringify({ cameraConsent: true }),
              });
            }}
            onTriggerSos={handleTriggerSos}
          />
        )}

        {activeTab === 'positioning' && (
          <HybridPositioningView
            position={position}
            userRole={userRecord.role as UserRole}
            beacons={beacons}
            onPositionUpdated={(next) => setPosition(next)}
            onRequestBrowserGnss={requestBrowserGnss}
            onBeaconsChanged={loadWorkspaceData}
          />
        )}

        {activeTab === 'community' && (
          <CommunityAndOfflineView
            position={position}
            isOfflineMode={isOfflineMode}
            onToggleOfflineSimulation={(val) => setIsOfflineMode(val)}
            downloadedPacks={downloadedPacks}
            onRefreshPacks={loadWorkspaceData}
            roadReports={roadReports}
            onRefreshReports={loadWorkspaceData}
            contacts={contacts}
            onRefreshContacts={loadWorkspaceData}
            onTriggerSos={handleTriggerSos}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsAndFeedbackView
            user={userRecord}
            profile={profile}
            onUpdated={(u, p) => {
              setUserRecord(u);
              setProfile(p);
              setActiveMode(u.primaryMode);
            }}
            onAccountDeleted={() => {
              setUserRecord(null);
              setProfile(null);
            }}
          />
        )}

        {activeTab === 'admin' && isAdminStaff && (
          <AdminDashboardView currentUserRole={userRecord.role as UserRole} />
        )}
      </main>

      {/* Compact Mobile Thumb Navigation (<= 15% viewport height) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        <button
          type="button"
          onClick={() => setActiveTab('navigate')}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeTab === 'navigate' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <Navigation className="w-5 h-5" />
          <span className="mt-0.5">Navigate</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('vision')}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeTab === 'vision' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <Camera className="w-5 h-5" />
          <span className="mt-0.5">Vision</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('positioning')}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeTab === 'positioning' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <Compass className="w-5 h-5" />
          <span className="mt-0.5">Position</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('community')}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeTab === 'community' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <MapIcon className="w-5 h-5" />
          <span className="mt-0.5">Offline</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab(isAdminStaff ? 'admin' : 'settings')}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeTab === 'settings' || activeTab === 'admin'
              ? 'text-blue-700 dark:text-blue-400'
              : 'text-slate-500'
          }`}
        >
          {isAdminStaff ? <Shield className="w-5 h-5" /> : <Settings className="w-5 h-5" />}
          <span className="mt-0.5">{isAdminStaff ? 'Admin' : 'Settings'}</span>
        </button>
      </nav>
    </div>
  );
}
