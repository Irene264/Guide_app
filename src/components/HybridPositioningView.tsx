import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bluetooth,
  Compass,
  Plus,
  Radio,
  Satellite,
  ShieldAlert,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { HybridPositionResult, UserRole } from '../shared/navia-types.ts';

export interface CellTowerRecord {
  id: string;
  mcc: number;
  mnc: number;
  lac: number;
  cellId: string;
  radioType: string;
  latitude: number;
  longitude: number;
  rangeMeters: number;
  signalDbm: number;
}

export interface BleBeaconRecord {
  id: string;
  uuid: string;
  major: number;
  minor: number;
  name: string;
  venueType: string;
  floor: string;
  latitude: number;
  longitude: number;
  txPowerDbm: number;
  status: string;
}

interface PositionHistoryRow {
  id: string;
  source: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  confidence: number;
  uncertaintyNote: string;
  recordedAt: string;
}

interface HybridPositioningViewProps {
  position: HybridPositionResult | null;
  userRole: UserRole;
  beacons: BleBeaconRecord[];
  onPositionUpdated: (next: HybridPositionResult) => void;
  onRequestBrowserGnss: () => void;
  onBeaconsChanged: () => Promise<void>;
}

export const HybridPositioningView: React.FC<HybridPositioningViewProps> = ({
  position,
  userRole,
  beacons,
  onPositionUpdated,
  onRequestBrowserGnss,
  onBeaconsChanged,
}) => {
  const [towers, setTowers] = useState<CellTowerRecord[]>([]);
  const [history, setHistory] = useState<PositionHistoryRow[]>([]);
  const [selectedTowerIds, setSelectedTowerIds] = useState<string[]>([]);
  const [selectedBeaconIds, setSelectedBeaconIds] = useState<string[]>([]);
  const [beaconRssi, setBeaconRssi] = useState(-66);
  const [compassHeading, setCompassHeading] = useState(45);
  const [stepDelta, setStepDelta] = useState(14);
  const [loadingEstimate, setLoadingEstimate] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin BLE beacon registration form
  const [newBeaconName, setNewBeaconName] = useState('');
  const [newBeaconVenue, setNewBeaconVenue] = useState('HOSPITAL');
  const [newBeaconMajor, setNewBeaconMajor] = useState(104);
  const [newBeaconMinor, setNewBeaconMinor] = useState(1);
  const [newBeaconLat, setNewBeaconLat] = useState(51.505);
  const [newBeaconLng, setNewBeaconLng] = useState(-0.125);

  const canManageInfra =
    userRole === 'SUPER_ADMIN' || userRole === 'ADMIN' || userRole === 'TEST_MANAGER';

  const loadData = async () => {
    try {
      const [tRes, hRes] = await Promise.all([
        authFetch('/api/positioning/towers'),
        authFetch('/api/positioning/history'),
      ]);
      if (tRes.ok) {
        const td = (await tRes.json()) as { towers: CellTowerRecord[] };
        setTowers(td.towers ?? []);
        if ((td.towers ?? []).length > 0 && selectedTowerIds.length === 0) {
          setSelectedTowerIds(td.towers.slice(0, 2).map((t) => t.id));
        }
      }
      if (hRes.ok) {
        const hd = (await hRes.json()) as { history: PositionHistoryRow[] };
        setHistory(hd.history ?? []);
      }
    } catch {
      // Ignore transient offline error
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Listen to real DeviceOrientation compass heading when available
  useEffect(() => {
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
        setCompassHeading(Math.round((360 - e.alpha) % 360));
      }
    };
    window.addEventListener('deviceorientation', handleOrientation);
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, []);

  const runHybridEstimate = async (mode: 'CELL_ONLY' | 'BLE_ONLY' | 'DEAD_RECKONING') => {
    setError(null);
    setStatusMsg(null);
    setLoadingEstimate(true);
    try {
      const payload: Record<string, unknown> = {
        previousEstimate: position,
      };

      if (mode === 'CELL_ONLY') {
        const chosen = towers.filter((t) => selectedTowerIds.includes(t.id));
        if (chosen.length === 0) {
          throw new Error('Select at least one cellular tower reference.');
        }
        payload.cells = chosen.map((t) => ({
          mcc: t.mcc,
          mnc: t.mnc,
          lac: t.lac,
          cellId: t.cellId,
          signalDbm: t.signalDbm,
          radioType: t.radioType,
        }));
      } else if (mode === 'BLE_ONLY') {
        const chosen = beacons.filter((b) => selectedBeaconIds.includes(b.id) && b.status === 'ACTIVE');
        if (chosen.length === 0) {
          throw new Error('Select at least one active registered BLE beacon.');
        }
        payload.beacons = chosen.map((b) => ({
          uuid: b.uuid,
          major: b.major,
          minor: b.minor,
          rssi: beaconRssi,
        }));
      } else {
        if (!position) {
          throw new Error('Acquire an initial GNSS, BLE, or Cellular fix before projecting dead reckoning.');
        }
        payload.deadReckoning = {
          stepCountDelta: stepDelta,
          stepLengthMeters: 0.74,
          headingDeg: compassHeading,
          elapsedSeconds: Math.max(4, Math.round(stepDelta * 0.8)),
        };
      }

      const res = await authFetch('/api/positioning/estimate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { estimate?: HybridPositionResult; error?: string };
      if (!res.ok || !data.estimate) {
        throw new Error(data.error || 'Position estimation failed');
      }
      onPositionUpdated(data.estimate);
      setStatusMsg(
        `Updated position via ${data.estimate.source} (±${data.estimate.accuracyMeters}m, confidence ${Math.round(
          data.estimate.confidence * 100,
        )}%).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Estimation failed');
    } finally {
      setLoadingEstimate(false);
    }
  };

  const handleWebBluetoothScan = async () => {
    setError(null);
    const navBle = navigator as unknown as {
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string; id: string }>;
      };
    };
    if (!navBle.bluetooth) {
      setError(
        'Web Bluetooth API is unavailable in this browser. On Android native, NAVIA uses BluetoothLeScanner against registered venue beacons.',
      );
      return;
    }
    try {
      const device = await navBle.bluetooth.requestDevice({ acceptAllDevices: true });
      setStatusMsg(`Detected BLE hardware peripheral: ${device.name || device.id}. Match against registered venue beacons.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bluetooth scan cancelled.');
    }
  };

  const handleRegisterBeacon = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await authFetch('/api/positioning/beacons', {
        method: 'POST',
        body: JSON.stringify({
          uuid: '74278bda-b644-4520-8f0c-720eaf059935',
          major: Number(newBeaconMajor),
          minor: Number(newBeaconMinor),
          name: newBeaconName.trim(),
          venueType: newBeaconVenue,
          floor: 'Ground',
          latitude: Number(newBeaconLat),
          longitude: Number(newBeaconLng),
          txPowerDbm: -59,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Failed to register beacon');
      }
      setNewBeaconName('');
      await onBeaconsChanged();
      setStatusMsg('Registered new BLE beacon in PostgreSQL.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Beacon registration failed');
    }
  };

  const handleToggleBeaconStatus = async (id: string, currentStatus: string) => {
    const nextStatus = currentStatus === 'ACTIVE' ? 'MAINTENANCE' : 'ACTIVE';
    await authFetch(`/api/positioning/beacons/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await onBeaconsChanged();
  };

  return (
    <div className="space-y-6">
      {/* Current Hybrid Position Card */}
      <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Hybrid Positioning &amp; Sensor Fusion Engine</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Intelligent fallback across Satellite GNSS, Registered BLE Beacons, Cellular Tower References, and IMU Dead Reckoning.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestBrowserGnss}
            className="px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Satellite className="w-4 h-4" />
            <span>Acquire Live GNSS Fix</span>
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 font-mono tabular-nums">
          <div>
            <p className="text-xs text-slate-500">Active Source</p>
            <p className="text-lg font-bold">{position?.source ?? 'NONE'}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Latitude / Longitude</p>
            <p className="text-sm font-semibold">
              {position ? `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}` : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Estimated Radius</p>
            <p className="text-lg font-bold">{position ? `±${position.accuracyMeters} m` : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Confidence</p>
            <p className="text-lg font-bold">
              {position ? `${Math.round(position.confidence * 100)}%` : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Jump Guard</p>
            <p className="text-sm font-bold">
              {position?.jumpDetected ? 'Anomaly Flagged' : 'Nominal'}
            </p>
          </div>
        </div>

        {position && (
          <p className="text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800">
            Uncertainty assessment: {position.uncertaintyNote}
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}
      {statusMsg && (
        <div role="status" className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Fallback Evaluation Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Cellular Tower Reference Estimator */}
        <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Radio className="w-4 h-4 text-blue-700" />
              <span>Cellular Tower Positioning</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select cached serving/neighboring cells (MCC/MNC/LAC/Cell ID). Cellular estimation is approximate (200m–1km+) and cannot identify exact streets or sidewalks.
            </p>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {towers.map((t) => {
                const checked = selectedTowerIds.includes(t.id);
                return (
                  <label
                    key={t.id}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedTowerIds((prev) =>
                            checked ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                          )
                        }
                      />
                      <span className="font-mono">
                        {t.cellId} ({t.radioType})
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500">
                      {t.signalDbm} dBm · ±{t.rangeMeters}m
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={loadingEstimate}
            onClick={() => void runHybridEstimate('CELL_ONLY')}
            className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold min-h-[42px]"
          >
            Estimate from Selected Towers
          </button>
        </div>

        {/* Registered BLE Beacon Positioning */}
        <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Bluetooth className="w-4 h-4 text-blue-700" />
                <span>Registered BLE Beacons</span>
              </div>
              <button
                type="button"
                onClick={() => void handleWebBluetoothScan()}
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
              >
                Browser BLE Scan
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Only registered venue beacons in hospitals, transit stations, and crossings are used for indoor proximity estimation.
            </p>
            <div className="space-y-2 max-h-36 overflow-y-auto">
              {beacons.map((b) => {
                const checked = selectedBeaconIds.includes(b.id);
                return (
                  <div
                    key={b.id}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <label className="flex items-center gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        disabled={b.status !== 'ACTIVE'}
                        checked={checked}
                        onChange={() =>
                          setSelectedBeaconIds((prev) =>
                            checked ? prev.filter((x) => x !== b.id) : [...prev, b.id],
                          )
                        }
                      />
                      <span className="truncate">
                        {b.name} ({b.venueType})
                      </span>
                    </label>
                    {canManageInfra ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleBeaconStatus(b.id, b.status)}
                        className="text-[11px] font-mono underline shrink-0 ml-2"
                      >
                        {b.status}
                      </button>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-500 shrink-0 ml-2">
                        {b.status}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <div>
              <label className="flex justify-between text-xs font-medium mb-1">
                <span>Measured RSSI</span>
                <span className="font-mono tabular-nums">{beaconRssi} dBm</span>
              </label>
              <input
                type="range"
                min={-95}
                max={-40}
                value={beaconRssi}
                onChange={(e) => setBeaconRssi(Number(e.target.value))}
                className="w-full"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={loadingEstimate}
            onClick={() => void runHybridEstimate('BLE_ONLY')}
            className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold min-h-[42px]"
          >
            Estimate Indoor BLE Proximity
          </button>
        </div>

        {/* IMU Dead Reckoning Fallback */}
        <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Compass className="w-4 h-4 text-blue-700" />
              <span>Sensor Fusion Dead Reckoning</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Temporary step-detector + compass vector projection when GNSS and BLE drop. Drift penalty increases with distance until re-sync.
            </p>
            <div className="space-y-3 pt-1">
              <div>
                <label className="flex justify-between text-xs font-medium mb-1">
                  <span>Compass Heading</span>
                  <span className="font-mono tabular-nums">{compassHeading}°</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={359}
                  value={compassHeading}
                  onChange={(e) => setCompassHeading(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <div>
                <label className="flex justify-between text-xs font-medium mb-1">
                  <span>Step Count Delta</span>
                  <span className="font-mono tabular-nums">{stepDelta} steps</span>
                </label>
                <input
                  type="range"
                  min={1}
                  max={80}
                  value={stepDelta}
                  onChange={(e) => setStepDelta(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingEstimate}
            onClick={() => void runHybridEstimate('DEAD_RECKONING')}
            className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold min-h-[42px]"
          >
            Project Dead Reckoning Step
          </button>
        </div>
      </div>

      {/* Admin BLE Beacon Registration */}
      {canManageInfra && (
        <form
          onSubmit={(e) => void handleRegisterBeacon(e)}
          className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold">
            <Plus className="w-4 h-4 text-blue-700" />
            <span>Register Venue BLE Beacon (Admin / Test Manager)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <input
              type="text"
              required
              value={newBeaconName}
              onChange={(e) => setNewBeaconName(e.target.value)}
              placeholder="Venue & Gate Name"
              className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            />
            <select
              value={newBeaconVenue}
              onChange={(e) => setNewBeaconVenue(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            >
              <option value="HOSPITAL">Hospital</option>
              <option value="TRANSIT">Transit Station</option>
              <option value="MALL">Shopping Centre</option>
              <option value="SCHOOL">School</option>
              <option value="PUBLIC_BUILDING">Public Building</option>
              <option value="CROSSING">Pedestrian Crossing</option>
            </select>
            <input
              type="number"
              step="0.0001"
              value={newBeaconLat}
              onChange={(e) => setNewBeaconLat(Number(e.target.value))}
              aria-label="Beacon latitude"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono min-h-[40px]"
            />
            <input
              type="number"
              step="0.0001"
              value={newBeaconLng}
              onChange={(e) => setNewBeaconLng(Number(e.target.value))}
              aria-label="Beacon longitude"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono min-h-[40px]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold min-h-[40px]"
            >
              Save Beacon
            </button>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-500">
            <label className="flex items-center gap-2">
              <span>Major:</span>
              <input
                type="number"
                value={newBeaconMajor}
                onChange={(e) => setNewBeaconMajor(Number(e.target.value))}
                className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
            <label className="flex items-center gap-2">
              <span>Minor:</span>
              <input
                type="number"
                value={newBeaconMinor}
                onChange={(e) => setNewBeaconMinor(Number(e.target.value))}
                className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </label>
          </div>
        </form>
      )}

      {/* Positioning Estimate Audit Table */}
      <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Activity className="w-4 h-4 text-blue-700" />
            <span>Your Position Estimate History</span>
          </div>
          <span className="text-xs text-slate-500 flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Isolated to your account</span>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Source</th>
                <th className="py-2 pr-4 font-medium">Coordinates</th>
                <th className="py-2 pr-4 font-medium text-right">Accuracy</th>
                <th className="py-2 pr-4 font-medium text-right">Confidence</th>
                <th className="py-2 pr-4 font-medium">Assessment</th>
                <th className="py-2 font-medium text-right">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    No position estimates logged yet. Acquire GNSS or run a hybrid estimate above.
                  </td>
                </tr>
              ) : (
                history.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-2.5 pr-4 font-semibold">{row.source}</td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">
                      {row.latitude.toFixed(5)}, {row.longitude.toFixed(5)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-right">
                      ±{row.accuracyMeters}m
                    </td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-right">
                      {Math.round(row.confidence * 100)}%
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                      {row.uncertaintyNote}
                    </td>
                    <td className="py-2.5 font-mono tabular-nums text-right text-slate-500">
                      {new Date(row.recordedAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
