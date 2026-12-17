import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  Compass,
  Eye,
  Footprints,
  Fuel,
  HeartPulse,
  Home,
  MapPin,
  Mic,
  Navigation,
  PhoneCall,
  Repeat,
  Search,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  getLastSpokenInstruction,
  speakInstruction,
  startVoiceRecognition,
  stopSpeaking,
  triggerHapticPattern,
  type VoiceCommandIntent,
  type VoiceConfig,
} from '../lib/voice-haptic.ts';
import type { OfflineLandmark } from '../lib/offline-store.ts';
import { haversineDistanceMeters } from '../shared/positioning-engine.ts';
import type {
  ComputedRoute,
  HybridPositionResult,
  NavigationMode,
} from '../shared/navia-types.ts';
import {
  OsmMapCanvas,
  type MapBeaconPin,
  type MapRoadReportPin,
} from './OsmMapCanvas.tsx';

export interface SavedDestItem {
  id: string;
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string;
}

interface NavigationWorkspaceProps {
  activeMode: NavigationMode;
  onModeChange: (mode: NavigationMode) => void;
  position: HybridPositionResult | null;
  voiceConfig: VoiceConfig;
  hapticEnabled: boolean;
  accessibleOnly: boolean;
  isOfflineMode: boolean;
  savedDestinations: SavedDestItem[];
  roadReports: MapRoadReportPin[];
  beacons: MapBeaconPin[];
  offlineLandmarks: OfflineLandmark[];
  onTriggerSos: () => Promise<void>;
  onOpenVisionDescribe: () => void;
  onDestinationsChanged: () => Promise<void>;
}

interface SearchResult {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string;
}

export const NavigationWorkspace: React.FC<NavigationWorkspaceProps> = ({
  activeMode,
  onModeChange,
  position,
  voiceConfig,
  hapticEnabled,
  accessibleOnly,
  isOfflineMode,
  savedDestinations,
  roadReports,
  beacons,
  offlineLandmarks,
  onTriggerSos,
  onOpenVisionDescribe,
  onDestinationsChanged,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeRoute, setActiveRoute] = useState<ComputedRoute | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [destination, setDestination] = useState<{
    label: string;
    latitude: number;
    longitude: number;
  } | null>(null);
  const [routingLoading, setRoutingLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Ready for navigation. Select or search a destination.',
  );
  const [listeningVoice, setListeningVoice] = useState(false);
  const [hapticNotice, setHapticNotice] = useState<string>('Idle');
  const [error, setError] = useState<string | null>(null);

  const currentStep = activeRoute?.steps[activeStepIndex] ?? null;

  const nearbyFacilities = useMemo(() => {
    if (!position) return offlineLandmarks.slice(0, 5);
    return [...offlineLandmarks]
      .map((lm) => ({
        ...lm,
        distanceM: Math.round(
          haversineDistanceMeters(position.latitude, position.longitude, lm.latitude, lm.longitude),
        ),
      }))
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, 6);
  }, [position, offlineLandmarks]);

  const announce = (msg: string, priority: 'URGENT' | 'NORMAL' = 'NORMAL') => {
    setStatusMessage(msg);
    speakInstruction(msg, voiceConfig, priority);
  };

  const handleSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? searchQuery).trim();
    if (q.length < 2) return;
    setError(null);
    setSearching(true);
    try {
      // Search offline landmarks first when offline or always merge matches
      const offlineMatches: SearchResult[] = offlineLandmarks
        .filter(
          (lm) =>
            lm.name.toLowerCase().includes(q.toLowerCase()) ||
            lm.streetName.toLowerCase().includes(q.toLowerCase()) ||
            lm.category.toLowerCase().includes(q.toLowerCase()),
        )
        .map((lm) => ({
          label: lm.name,
          address: `${lm.streetName} (Cached Offline Pack)`,
          latitude: lm.latitude,
          longitude: lm.longitude,
          category: lm.category,
        }));

      if (isOfflineMode) {
        setSearchResults(offlineMatches);
        if (offlineMatches.length === 0) {
          setError('No matching landmarks found in downloaded offline packs.');
        }
        return;
      }

      const params = new URLSearchParams({ q });
      if (position) {
        params.set('lat', String(position.latitude));
        params.set('lng', String(position.longitude));
      }
      const res = await authFetch(`/api/maps/search?${params.toString()}`);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Search failed');
      }
      const data = (await res.json()) as { places: SearchResult[] };
      setSearchResults([...offlineMatches, ...data.places].slice(0, 7));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search destinations.');
    } finally {
      setSearching(false);
    }
  };

  const startRouteTo = async (dest: {
    label: string;
    latitude: number;
    longitude: number;
    address?: string;
  }) => {
    const originLat = position?.latitude ?? 51.5074;
    const originLng = position?.longitude ?? -0.1278;

    setError(null);
    setRoutingLoading(true);
    setDestination({ label: dest.label, latitude: dest.latitude, longitude: dest.longitude });

    try {
      const res = await authFetch('/api/navigation/route', {
        method: 'POST',
        body: JSON.stringify({
          originLat,
          originLng,
          destLat: dest.latitude,
          destLng: dest.longitude,
          destLabel: dest.label,
          mode: activeMode,
          accessibleOnly,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Route calculation failed');
      }

      const data = (await res.json()) as { route: ComputedRoute; session?: { id: string } };
      setActiveRoute(data.route);
      setActiveSessionId(data.session?.id ?? null);
      setActiveStepIndex(0);
      setSearchResults([]);

      const firstStep = data.route.steps[0];
      const leadMsg = firstStep
        ? `Route to ${dest.label} started. Total ${data.route.totalDistanceMeters} metres. ${firstStep.instruction}`
        : `Route to ${dest.label} started.`;
      announce(leadMsg, 'URGENT');
      setHapticNotice(triggerHapticPattern('CAUTION_TAP', hapticEnabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not calculate route.');
    } finally {
      setRoutingLoading(false);
    }
  };

  const handleSaveDestination = async (item: SearchResult) => {
    try {
      const res = await authFetch('/api/destinations', {
        method: 'POST',
        body: JSON.stringify({
          label: item.label,
          address: item.address,
          latitude: item.latitude,
          longitude: item.longitude,
          category: 'SAVED',
        }),
      });
      if (res.ok) {
        await onDestinationsChanged();
        announce(`Saved ${item.label} to your destinations.`);
      }
    } catch {
      setError('Failed to save destination.');
    }
  };

  const handleNextStep = () => {
    if (!activeRoute) return;
    if (activeStepIndex + 1 < activeRoute.steps.length) {
      const nextIdx = activeStepIndex + 1;
      setActiveStepIndex(nextIdx);
      const step = activeRoute.steps[nextIdx];
      const crossingNote = step.crossingWarning ? ` ${step.crossingWarning}` : '';
      announce(`${step.instruction}${crossingNote}`);
      setHapticNotice(
        triggerHapticPattern(
          step.maneuverType.includes('left')
            ? 'DIRECTIONAL_LEFT'
            : step.maneuverType.includes('right')
              ? 'DIRECTIONAL_RIGHT'
              : 'CAUTION_TAP',
          hapticEnabled,
        ),
      );
    } else {
      announce(`You have arrived near ${destination?.label ?? 'your destination'}.`, 'URGENT');
    }
  };

  const handleStopNavigation = async () => {
    stopSpeaking();
    if (activeSessionId) {
      await authFetch(`/api/navigation/sessions/${activeSessionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'COMPLETED' }),
      }).catch(() => {});
    }
    setActiveRoute(null);
    setActiveSessionId(null);
    setDestination(null);
    setActiveStepIndex(0);
    announce('Navigation stopped.');
  };

  const handleWhereAmI = () => {
    if (!position) {
      announce('Position unavailable. Check location permissions or hybrid positioning sources.');
      return;
    }
    const approx = position.isApproximate ? 'approximate ' : '';
    const nearby = nearbyFacilities[0]
      ? ` Nearest landmark is ${nearbyFacilities[0].name}, about ${Math.round(
          haversineDistanceMeters(
            position.latitude,
            position.longitude,
            nearbyFacilities[0].latitude,
            nearbyFacilities[0].longitude,
          ),
        )} metres away.`
      : '';
    announce(
      `Your ${approx}location via ${position.source} has an estimated accuracy radius of ${position.accuracyMeters} metres, confidence ${Math.round(
        position.confidence * 100,
      )} percent.${nearby}`,
    );
  };

  const executeVoiceIntent = async (intent: VoiceCommandIntent) => {
    switch (intent.type) {
      case 'NAVIGATE_HOME': {
        const home =
          savedDestinations.find((d) => d.category === 'HOME') ?? savedDestinations[0];
        if (home) {
          await startRouteTo(home);
        } else {
          announce('No saved home destination yet. Save a destination first.');
        }
        break;
      }
      case 'DESCRIBE_SURROUNDINGS':
        onOpenVisionDescribe();
        break;
      case 'REPEAT_INSTRUCTION': {
        const prev = getLastSpokenInstruction() || currentStep?.instruction || statusMessage;
        announce(prev, 'URGENT');
        break;
      }
      case 'STOP_NAVIGATION':
        await handleStopNavigation();
        break;
      case 'CALL_EMERGENCY':
        await onTriggerSos();
        break;
      case 'WHERE_AM_I':
        handleWhereAmI();
        break;
      case 'NAVIGATE_TO':
        setSearchQuery(intent.destinationQuery);
        await handleSearch(intent.destinationQuery);
        break;
      case 'UNKNOWN':
        announce(`Heard "${intent.rawTranscript}". Try: Where am I, Repeat instructions, or Stop navigation.`);
        break;
    }
  };

  const handleVoiceMic = () => {
    setError(null);
    setListeningVoice(true);
    const stopFn = startVoiceRecognition(
      voiceConfig.language,
      (_transcript, intent) => {
        setListeningVoice(false);
        void executeVoiceIntent(intent);
      },
      (errMsg) => {
        setListeningVoice(false);
        setError(errMsg);
      },
    );
    if (!stopFn) {
      setListeningVoice(false);
    }
  };

  const nearbyAlerts = useMemo(() => {
    if (!position) return roadReports.slice(0, 3);
    return roadReports.filter(
      (r) =>
        haversineDistanceMeters(position.latitude, position.longitude, r.latitude, r.longitude) <=
        2500,
    );
  }, [position, roadReports]);

  return (
    <div className="space-y-6">
      {/* Workspace Mode Switcher Toolbar */}
      <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              { id: 'BLIND', label: 'Blind / Voice-First', icon: Eye },
              { id: 'DRIVER', label: 'Driver Cockpit', icon: Car },
              { id: 'PEDESTRIAN', label: 'Pedestrian Walk', icon: Footprints },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onModeChange(item.id);
                  announce(`Switched to ${item.label} navigation mode.`);
                }}
                className={`px-4 py-2 rounded-md text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 min-h-[42px] ${
                  active
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Honest Live Positioning Telemetry Strip (unboxed metadata) */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
          <span>
            Source: <strong className="text-slate-900 dark:text-white">{position?.source ?? 'ACQUIRING'}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Accuracy: <strong>{position ? `±${position.accuracyMeters}m` : '—'}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Confidence: <strong>{position ? `${Math.round(position.confidence * 100)}%` : '—'}</strong>
          </span>
          {position?.isApproximate && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                Approximate estimate only
              </span>
            </>
          )}
        </div>
      </div>

      {/* Positioning Signal Loss / Approximation Warning */}
      {(!position || position.isApproximate || position.jumpDetected) && (
        <div
          role="status"
          className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-semibold">
              {!position
                ? 'Waiting for positioning fix (GNSS, BLE, or Cellular)'
                : position.uncertaintyNote}
            </p>
            <p className="mt-0.5 opacity-90">
              NAVIA never treats approximate tower or dead-reckoning positions as exact GPS street locations.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {/* =========================================================
          EXPERIENCE A: BLIND & VISUALLY IMPAIRED VOICE-FIRST UI
         ========================================================= */}
      {activeMode === 'BLIND' && (
        <div className="space-y-6">
          {/* ARIA Live Guidance Banner */}
          <div
            aria-live="assertive"
            className="navia-surface bg-slate-900 text-white border-2 border-amber-400 rounded-xl p-6 space-y-3"
          >
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-semibold text-amber-300 tracking-wide">
                Voice-First Accessibility Guidance
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-300">
                Haptic: {hapticNotice}
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-bold leading-snug text-balance">
              {currentStep ? currentStep.instruction : statusMessage}
            </p>
            {currentStep?.crossingWarning && (
              <p className="text-sm font-semibold text-amber-300">
                Crossing notice: {currentStep.crossingWarning}
              </p>
            )}
            <p className="text-xs text-slate-300 pt-2 border-t border-slate-700">
              Safety notice: NAVIA audio cues support orientation only and cannot guarantee obstacle avoidance or crossing safety. Always use your white cane, guide dog, and auditory checks.
            </p>
          </div>

          {/* Large Accessible Voice & Quick Command Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={handleVoiceMic}
              className="min-h-[68px] px-5 py-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-base font-bold flex items-center justify-center gap-3 focus-visible:ring-4 focus-visible:ring-amber-400"
            >
              <Mic className="w-6 h-6" />
              <span>{listeningVoice ? 'Listening for Command...' : 'Speak Voice Command'}</span>
            </button>

            <button
              type="button"
              onClick={() => void executeVoiceIntent({ type: 'DESCRIBE_SURROUNDINGS' })}
              className="min-h-[68px] px-5 py-4 rounded-xl border-2 border-slate-800 dark:border-amber-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-base font-bold flex items-center justify-center gap-3 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Eye className="w-6 h-6" />
              <span>Describe Surroundings</span>
            </button>

            <button
              type="button"
              onClick={() => void executeVoiceIntent({ type: 'WHERE_AM_I' })}
              className="min-h-[68px] px-5 py-4 rounded-xl border-2 border-slate-800 dark:border-amber-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-base font-bold flex items-center justify-center gap-3 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Compass className="w-6 h-6" />
              <span>Where Am I?</span>
            </button>

            <button
              type="button"
              onClick={() => void executeVoiceIntent({ type: 'REPEAT_INSTRUCTION' })}
              className="min-h-[68px] px-5 py-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-base font-semibold flex items-center justify-center gap-3 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Repeat className="w-5 h-5" />
              <span>Repeat Instruction</span>
            </button>

            <button
              type="button"
              onClick={() => void executeVoiceIntent({ type: 'NAVIGATE_HOME' })}
              className="min-h-[68px] px-5 py-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-base font-semibold flex items-center justify-center gap-3 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Home className="w-5 h-5" />
              <span>Navigate to Home</span>
            </button>

            <button
              type="button"
              onClick={() => void onTriggerSos()}
              className="min-h-[68px] px-5 py-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-base font-bold flex items-center justify-center gap-3"
            >
              <PhoneCall className="w-6 h-6" />
              <span>Emergency SOS</span>
            </button>
          </div>
        </div>
      )}

      {/* =========================================================
          EXPERIENCE B: DRIVER LOW-DISTRACTION COCKPIT
         ========================================================= */}
      {activeMode === 'DRIVER' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-5 navia-surface bg-slate-900 text-white rounded-xl p-6 flex flex-col justify-between gap-6 border border-slate-800">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Driver Audio Guidance</span>
                <span className="font-mono tabular-nums">
                  {activeRoute
                    ? `${(activeRoute.totalDistanceMeters / 1000).toFixed(1)} km · ${Math.ceil(activeRoute.totalDurationSeconds / 60)} min`
                    : 'No active route'}
                </span>
              </div>
              <h2 className="text-2xl font-bold leading-snug">
                {currentStep ? currentStep.instruction : 'Set destination by voice or quick stop below'}
              </h2>
              {currentStep && (
                <p className="text-sm text-slate-300 font-mono tabular-nums">
                  Road: {currentStep.streetName} · {currentStep.distanceMeters} m
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handleSearch('Fuel station')}
                className="p-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex flex-col items-center gap-1.5 min-h-[56px]"
              >
                <Fuel className="w-4 h-4 text-amber-400" />
                <span>Fuel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSearch('EV charging station')}
                className="p-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex flex-col items-center gap-1.5 min-h-[56px]"
              >
                <Zap className="w-4 h-4 text-emerald-400" />
                <span>EV Charge</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSearch('Hospital')}
                className="p-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex flex-col items-center gap-1.5 min-h-[56px]"
              >
                <HeartPulse className="w-4 h-4 text-rose-400" />
                <span>Hospital</span>
              </button>
            </div>

            <div className="pt-3 border-t border-slate-800 space-y-2">
              <p className="text-xs text-slate-400">
                Nearby road hazards ({nearbyAlerts.length}):{' '}
                {nearbyAlerts[0]
                  ? `${nearbyAlerts[0].category.replace(/_/g, ' ')} (${nearbyAlerts[0].verificationStatus})`
                  : 'None reported within 2.5 km'}
              </p>
              <p className="text-[11px] text-slate-400">
                Keep attention on the road. NAVIA provides audio routing only and is not an autonomous driving or collision avoidance system.
              </p>
            </div>
          </div>

          <div className="lg:col-span-7">
            <OsmMapCanvas
              position={position}
              route={activeRoute}
              destination={destination}
              reports={roadReports}
              beacons={beacons}
              offlineLandmarks={offlineLandmarks}
              isOfflineMode={isOfflineMode}
              onMapClick={(lat, lng) =>
                void startRouteTo({ label: 'Selected Map Point', latitude: lat, longitude: lng })
              }
              heightClass="h-[380px] lg:h-full min-h-[380px]"
            />
          </div>
        </div>
      )}

      {/* =========================================================
          SHARED DESTINATION SEARCH, ROUTE CONTROLS & MAP (ALL MODES)
         ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSearch();
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search street, hospital, transit, or address..."
                aria-label="Destination search"
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm min-h-[44px]"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 min-h-[44px]"
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchResults.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {searchResults.map((place, idx) => (
                <div key={`${place.label}-${idx}`} className="p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{place.label}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {place.category} · {place.address}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleSaveDestination(place)}
                      className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => void startRouteTo(place)}
                      className="px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 min-h-[36px]"
                    >
                      Go
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active Route Steps & Controls */}
          {activeRoute ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold">Route to {destination?.label}</h3>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {activeRoute.totalDistanceMeters} m · {Math.ceil(activeRoute.totalDurationSeconds / 60)} min · {activeRoute.attribution}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="px-3 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg hover:bg-blue-800 min-h-[40px]"
                  >
                    Next Step
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStopNavigation()}
                    className="px-3 py-2 text-xs font-semibold border border-rose-300 text-rose-700 dark:text-rose-300 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-1 min-h-[40px]"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop</span>
                  </button>
                </div>
              </div>

              {activeRoute.warnings.map((w, i) => (
                <p key={i} className="text-xs text-amber-700 dark:text-amber-300">
                  {w}
                </p>
              ))}

              <ol className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {activeRoute.steps.map((step, i) => (
                  <li
                    key={i}
                    className={`p-3 rounded-lg border text-xs flex items-start justify-between gap-3 ${
                      i === activeStepIndex
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 font-semibold'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div>
                      <p>{step.instruction}</p>
                      {step.crossingWarning && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                          {step.crossingWarning}
                        </p>
                      )}
                    </div>
                    <span className="font-mono tabular-nums shrink-0">{step.distanceMeters}m</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Saved &amp; Nearby Landmarks</h3>
                {routingLoading && <span className="text-xs text-blue-600">Calculating route...</span>}
              </div>

              {savedDestinations.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500">Your Saved Places</p>
                  {savedDestinations.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => void startRouteTo(d)}
                      className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-left flex items-center justify-between gap-3 min-h-[48px]"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{d.label}</p>
                        <p className="text-xs text-slate-500 truncate">{d.category} · {d.address}</p>
                      </div>
                      <Navigation className="w-4 h-4 text-blue-700 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">
                  Offline Corridor Facilities &amp; Crossings
                </p>
                {nearbyFacilities.map((lm) => (
                  <button
                    key={lm.id}
                    type="button"
                    onClick={() =>
                      void startRouteTo({
                        label: lm.name,
                        latitude: lm.latitude,
                        longitude: lm.longitude,
                      })
                    }
                    className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-left flex items-center justify-between gap-3 min-h-[48px]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{lm.name}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {lm.category.replace(/_/g, ' ')} · {lm.streetName}
                        {lm.accessibilityNote ? ` · ${lm.accessibilityNote}` : ''}
                      </p>
                    </div>
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => announce(currentStep?.instruction || statusMessage, 'URGENT')}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <Volume2 className="w-4 h-4" />
              <span>Speak Current Cue</span>
            </button>
            <span className="text-xs text-slate-500">Click anywhere on map to route</span>
          </div>
        </div>

        {/* Map for Pedestrian & Blind spatial overview */}
        {activeMode !== 'DRIVER' && (
          <div className="lg:col-span-7">
            <OsmMapCanvas
              position={position}
              route={activeRoute}
              destination={destination}
              reports={roadReports}
              beacons={beacons}
              offlineLandmarks={offlineLandmarks}
              isOfflineMode={isOfflineMode}
              onMapClick={(lat, lng) =>
                void startRouteTo({ label: 'Selected Map Point', latitude: lat, longitude: lng })
              }
              heightClass="h-[460px] lg:h-[580px]"
            />
          </div>
        )}
      </div>
    </div>
  );
};
