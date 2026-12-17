import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  HardDrive,
  PhoneCall,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  AVAILABLE_OFFLINE_PACK_CATALOG,
  clearQueuedOfflineReport,
  getQueuedOfflineReports,
  queueOfflineReport,
  removeOfflineRegionPack,
  saveOfflineRegionPack,
  type OfflineRegionPack,
  type QueuedOfflineReport,
} from '../lib/offline-store.ts';
import type { HybridPositionResult } from '../shared/navia-types.ts';

export interface RoadReportRecord {
  id: string;
  category: string;
  description: string;
  latitude: number;
  longitude: number;
  verificationStatus: string;
  upvotes: number;
  downvotes: number;
  expiresAt: string;
  createdAt: string;
}

export interface EmergencyContactRecord {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary: boolean;
}

interface CommunityAndOfflineViewProps {
  position: HybridPositionResult | null;
  isOfflineMode: boolean;
  onToggleOfflineSimulation: (val: boolean) => void;
  downloadedPacks: OfflineRegionPack[];
  onRefreshPacks: () => Promise<void>;
  roadReports: RoadReportRecord[];
  onRefreshReports: () => Promise<void>;
  contacts: EmergencyContactRecord[];
  onRefreshContacts: () => Promise<void>;
  onTriggerSos: () => Promise<void>;
}

export const CommunityAndOfflineView: React.FC<CommunityAndOfflineViewProps> = ({
  position,
  isOfflineMode,
  onToggleOfflineSimulation,
  downloadedPacks,
  onRefreshPacks,
  roadReports,
  onRefreshReports,
  contacts,
  onRefreshContacts,
  onTriggerSos,
}) => {
  const [category, setCategory] = useState('POTHOLE');
  const [description, setDescription] = useState('');
  const [queuedReports, setQueuedReports] = useState<QueuedOfflineReport[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactRelation, setContactRelation] = useState('Family');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadQueue = async () => {
    const items = await getQueuedOfflineReports().catch(() => []);
    setQueuedReports(items);
  };

  useEffect(() => {
    void loadQueue();
  }, []);

  const handleDownloadPack = async (pack: OfflineRegionPack) => {
    setBusy(true);
    setError(null);
    try {
      const updatedPack: OfflineRegionPack = { ...pack, cachedAtIso: new Date().toISOString() };
      await saveOfflineRegionPack(updatedPack);

      if (!isOfflineMode) {
        await authFetch('/api/maps/regions', {
          method: 'POST',
          body: JSON.stringify({
            regionKey: pack.regionKey,
            name: pack.name,
            minLat: pack.minLat,
            minLng: pack.minLng,
            maxLat: pack.maxLat,
            maxLng: pack.maxLng,
            sizeMb: pack.sizeMb,
            roadSegmentsCount: pack.roadSegmentsCount,
            landmarksCount: pack.landmarks.length,
          }),
        });
      }

      await onRefreshPacks();
      setNotice(`Downloaded ${pack.name} (${pack.sizeMb} MB) into offline IndexedDB storage.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to store offline region.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePack = async (regionKey: string) => {
    await removeOfflineRegionPack(regionKey);
    await onRefreshPacks();
    setNotice('Removed offline map region from local storage.');
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const lat = position?.latitude ?? 51.5074;
    const lng = position?.longitude ?? -0.1278;

    if (isOfflineMode || !navigator.onLine) {
      await queueOfflineReport({
        id: crypto.randomUUID(),
        category,
        description: description.trim(),
        latitude: lat,
        longitude: lng,
        createdAtIso: new Date().toISOString(),
      });
      setDescription('');
      await loadQueue();
      setNotice('Offline mode active: report queued locally and will sync when connectivity returns.');
      return;
    }

    try {
      const res = await authFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          category,
          description: description.trim(),
          latitude: lat,
          longitude: lng,
        }),
      });
      const data = (await res.json()) as { mergedDuplicate?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Report failed');
      setDescription('');
      await onRefreshReports();
      setNotice(
        data.mergedDuplicate
          ? 'A matching report already existed nearby; your confirmation vote was added.'
          : 'Road report submitted as unverified until community or admin confirmation.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit road report.');
    }
  };

  const handleSyncQueuedReports = async () => {
    if (isOfflineMode || !navigator.onLine) {
      setError('Cannot sync queued reports while offline.');
      return;
    }
    for (const q of queuedReports) {
      const res = await authFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          category: q.category,
          description: q.description,
          latitude: q.latitude,
          longitude: q.longitude,
        }),
      });
      if (res.ok) {
        await clearQueuedOfflineReport(q.id);
      }
    }
    await loadQueue();
    await onRefreshReports();
    setNotice('Synchronized queued offline reports.');
  };

  const handleVote = async (reportId: string, direction: 'UP' | 'DOWN') => {
    await authFetch(`/api/reports/${reportId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ direction }),
    });
    await onRefreshReports();
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await authFetch('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({
          name: contactName.trim(),
          phone: contactPhone.trim(),
          relationship: contactRelation.trim(),
          isPrimary: contacts.length === 0,
        }),
      });
      if (!res.ok) throw new Error('Failed to add contact');
      setContactName('');
      setContactPhone('');
      await onRefreshContacts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add emergency contact.');
    }
  };

  const handleDeleteContact = async (id: string) => {
    await authFetch(`/api/contacts/${id}`, { method: 'DELETE' });
    await onRefreshContacts();
  };

  const totalLocalMb = downloadedPacks.reduce((acc, p) => acc + p.sizeMb, 0);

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

      {/* Offline Maps & Storage Management */}
      <section className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Offline OpenStreetMap Regions &amp; Storage</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              Cached Packs: {downloadedPacks.length} · Local IndexedDB Usage: {totalLocalMb.toFixed(1)} MB
            </p>
          </div>
          <button
            type="button"
            onClick={() => onToggleOfflineSimulation(!isOfflineMode)}
            className={`px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 min-h-[42px] ${
              isOfflineMode
                ? 'bg-amber-600 text-white'
                : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <WifiOff className="w-4 h-4" />
            <span>{isOfflineMode ? 'Offline Mode Active (Click to Reconnect)' : 'Simulate Offline Mode'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {AVAILABLE_OFFLINE_PACK_CATALOG.map((pack) => {
            const installed = downloadedPacks.find((d) => d.regionKey === pack.regionKey);
            return (
              <div
                key={pack.regionKey}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold">{pack.name}</h2>
                    <HardDrive className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {pack.sizeMb} MB · {pack.roadSegmentsCount.toLocaleString()} road segments · {pack.landmarks.length} landmarks
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {installed
                      ? `Cached locally (${new Date(installed.cachedAtIso).toLocaleDateString()})`
                      : 'Available for offline download'}
                  </p>
                </div>

                {installed ? (
                  <button
                    type="button"
                    onClick={() => void handleRemovePack(pack.regionKey)}
                    className="w-full py-2 px-3 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Offline Pack</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDownloadPack(pack)}
                    className="w-full py-2 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Region</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Community Road Intelligence & Emergency Contacts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Community Road Reporting */}
        <section className="lg:col-span-7 navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Community Road Intelligence</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Unverified reports are clearly labeled until confirmed by 3+ community votes or an administrator.
              </p>
            </div>
            {queuedReports.length > 0 && (
              <button
                type="button"
                onClick={() => void handleSyncQueuedReports()}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 min-h-[36px]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Queued ({queuedReports.length})</span>
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleSubmitReport(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="sm:col-span-4 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[44px]"
            >
              <option value="POTHOLE">Pothole</option>
              <option value="BLOCKED_ROAD">Blocked Road</option>
              <option value="CONSTRUCTION">Road Construction</option>
              <option value="FLOODED">Flooded Road</option>
              <option value="DANGEROUS_CROSSING">Dangerous Crossing</option>
              <option value="BROKEN_SIDEWALK">Broken Sidewalk</option>
              <option value="ACCIDENT">Road Accident</option>
              <option value="OBSTACLE">Temporary Obstacle</option>
              <option value="TRAFFIC">Heavy Traffic</option>
            </select>
            <input
              type="text"
              required
              minLength={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe hazard near your current position..."
              className="sm:col-span-6 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[44px]"
            />
            <button
              type="submit"
              className="sm:col-span-2 px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px]"
            >
              Report
            </button>
          </form>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {roadReports.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No active community road reports right now.
              </p>
            ) : (
              roadReports.map((r) => (
                <div key={r.id} className="py-3 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                      <span>{r.category.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-normal text-slate-500">{r.verificationStatus}</span>
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-300">{r.description}</p>
                    <p className="text-[11px] font-mono tabular-nums text-slate-500">
                      {r.latitude.toFixed(4)}, {r.longitude.toFixed(4)} · Expires{' '}
                      {new Date(r.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleVote(r.id, 'UP')}
                      className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-mono tabular-nums flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{r.upvotes}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleVote(r.id, 'DOWN')}
                      className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-mono tabular-nums flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>{r.downvotes}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Trusted Emergency Contacts & SOS */}
        <section className="lg:col-span-5 navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Emergency SOS &amp; Trusted Contacts</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Includes position source, accuracy radius, and timestamp. Never claims delivery if offline.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onTriggerSos()}
              className="px-4 py-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 min-h-[42px]"
            >
              <PhoneCall className="w-4 h-4" />
              <span>Trigger SOS</span>
            </button>
          </div>

          <form onSubmit={(e) => void handleAddContact(e)} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Contact name"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
              />
              <input
                type="tel"
                required
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+44 7700 900000"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono min-h-[40px]"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={contactRelation}
                onChange={(e) => setContactRelation(e.target.value)}
                placeholder="Relationship"
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold min-h-[40px]"
              >
                Add Contact
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {contacts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No trusted contacts configured yet.</p>
            ) : (
              contacts.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold">
                      {c.name} {c.isPrimary ? '(Primary)' : ''}
                    </p>
                    <p className="text-slate-500 font-mono">
                      {c.phone} · {c.relationship}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteContact(c.id)}
                    aria-label={`Remove ${c.name}`}
                    className="p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded min-h-[36px] min-w-[36px]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
