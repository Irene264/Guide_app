import React, { useEffect, useState } from 'react';
import { Download, Flag, Shield, Users } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { UserRole } from '../shared/navia-types.ts';

interface AdminDashboardViewProps {
  currentUserRole: UserRole;
}

interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  totalNavigationSessions: number;
  activeRoadReports: number;
  modeBreakdown: Array<{ mode: string; count: number }>;
  positioningBreakdown: Array<{ source: string; count: number; avgAccuracy: number }>;
  offlineUsageBreakdown: Array<{ isOffline: boolean; count: number }>;
  feedbackBreakdown: Array<{ type: string; count: number }>;
  visionStats: { avgLatency: number; totalDetections: number };
}

interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  accountStatus: string;
  primaryMode: string;
  testingParticipation: boolean;
  testerGroupId: string | null;
  createdAt: string;
}

interface TesterGroupRow {
  id: string;
  name: string;
  description: string;
  targetMode: string;
  isActive: boolean;
}

interface FeatureFlagRow {
  id: string;
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  rolloutPercentage: number;
}

interface AdminFeedbackRow {
  id: string;
  type: string;
  category: string;
  title: string;
  details: string;
  severity: string;
  status: string;
  createdAt: string;
}

interface AuditLogRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: string;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ currentUserRole }) => {
  const [tab, setTab] = useState<'overview' | 'users' | 'flags' | 'feedback' | 'compliance'>(
    'overview',
  );
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [groups, setGroups] = useState<TesterGroupRow[]>([]);
  const [flags, setFlags] = useState<FeatureFlagRow[]>([]);
  const [feedback, setFeedback] = useState<AdminFeedbackRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupMode, setNewGroupMode] = useState('ALL');
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setError(null);
    try {
      const [ovRes, uRes, gRes, fRes, fbRes] = await Promise.all([
        authFetch('/api/admin/overview'),
        authFetch('/api/admin/users'),
        authFetch('/api/admin/groups'),
        authFetch('/api/flags'),
        authFetch('/api/admin/feedback'),
      ]);

      if (ovRes.ok) {
        const d = (await ovRes.json()) as { overview: AdminOverview };
        setOverview(d.overview);
      }
      if (uRes.ok) {
        const d = (await uRes.json()) as { users: AdminUserRow[] };
        setUsers(d.users ?? []);
      }
      if (gRes.ok) {
        const d = (await gRes.json()) as { groups: TesterGroupRow[] };
        setGroups(d.groups ?? []);
      }
      if (fRes.ok) {
        const d = (await fRes.json()) as { flags: FeatureFlagRow[] };
        setFlags(d.flags ?? []);
      }
      if (fbRes.ok) {
        const d = (await fbRes.json()) as { feedback: AdminFeedbackRow[] };
        setFeedback(d.feedback ?? []);
      }

      if (currentUserRole === 'SUPER_ADMIN' || currentUserRole === 'ADMIN') {
        const logRes = await authFetch('/api/admin/audit-logs');
        if (logRes.ok) {
          const ld = (await logRes.json()) as { logs: AuditLogRow[] };
          setAuditLogs(ld.logs ?? []);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin console');
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleUpdateUser = async (
    userId: string,
    updates: { role?: string; accountStatus?: string; testerGroupId?: string | null },
  ) => {
    const res = await authFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const b = (await res.json().catch(() => ({}))) as { error?: string };
      setError(b.error || 'User update rejected');
      return;
    }
    await loadAll();
  };

  const handleToggleFlag = async (flag: FeatureFlagRow) => {
    await authFetch(`/api/admin/flags/${flag.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !flag.enabled, rolloutPercentage: flag.rolloutPercentage }),
    });
    await loadAll();
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    await authFetch('/api/admin/groups', {
      method: 'POST',
      body: JSON.stringify({
        name: newGroupName.trim(),
        description: newGroupDesc.trim(),
        targetMode: newGroupMode,
      }),
    });
    setNewGroupName('');
    setNewGroupDesc('');
    await loadAll();
  };

  const handleFeedbackStatus = async (id: string, status: string) => {
    await authFetch(`/api/admin/feedback/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadAll();
  };

  const handleExportAnonymized = async () => {
    const res = await authFetch('/api/admin/export');
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `navia-anonymized-analytics-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSourceZip = async () => {
    setError(null);
    const res = await authFetch('/api/admin/source-bundle');
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error || 'Failed to package GitHub source zip');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'navia-github-source.zip';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">NAVIA Administration &amp; Testing Console</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Role: {currentUserRole} · Aggregated telemetry only; personal location histories are never exposed in testing analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(currentUserRole === 'SUPER_ADMIN' || currentUserRole === 'ADMIN') && (
            <button
              type="button"
              onClick={() => void handleDownloadSourceZip()}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 min-h-[40px]"
            >
              <Download className="w-4 h-4" />
              <span>Download GitHub Source (.zip)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportAnonymized()}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-2 min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            <span>Export Anonymized Report</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
        {(
          [
            { id: 'overview', label: 'System Overview' },
            { id: 'users', label: 'Users & Cohorts' },
            { id: 'flags', label: 'Feature Flags' },
            { id: 'feedback', label: 'Bugs & Audit Logs' },
            { id: 'compliance', label: 'Android API 36 & Play Readiness' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap min-h-[38px] ${
              tab === t.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl border border-rose-300 bg-rose-50 text-xs text-rose-800">
          {error}
        </div>
      )}

      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-500">Total Users</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{overview.totalUsers}</p>
            </div>
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-500">Active Accounts</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{overview.activeUsers}</p>
            </div>
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-500">Navigation Sessions</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">
                {overview.totalNavigationSessions}
              </p>
            </div>
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-500">Active Road Reports</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">
                {overview.activeRoadReports}
              </p>
            </div>
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-500">Avg Vision Latency</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">
                {overview.visionStats.avgLatency} ms
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold">Positioning Source Distribution</h2>
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2">Source</th>
                    <th className="py-2 text-right">Samples</th>
                    <th className="py-2 text-right">Avg Accuracy Radius</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {overview.positioningBreakdown.map((p) => (
                    <tr key={p.source}>
                      <td className="py-2 font-semibold">{p.source}</td>
                      <td className="py-2 text-right">{p.count}</td>
                      <td className="py-2 text-right">±{p.avgAccuracy} m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold">User Navigation Categories &amp; Offline Usage</h2>
              <div className="space-y-2 text-xs">
                {overview.modeBreakdown.map((m) => (
                  <div key={m.mode} className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-800">
                    <span className="font-semibold">{m.mode}</span>
                    <span className="font-mono tabular-nums">{m.count} accounts</span>
                  </div>
                ))}
                {overview.offlineUsageBreakdown.map((o, idx) => (
                  <div key={idx} className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-800">
                    <span>{o.isOffline ? 'Offline Fallback Routes' : 'Online Routes'}</span>
                    <span className="font-mono tabular-nums">{o.count} sessions</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 overflow-x-auto">
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-700" />
              <span>Account Governance &amp; Beta Group Assignment</span>
            </h2>
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 pr-4">User</th>
                  <th className="py-2 pr-4">Profile</th>
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Tester Cohort</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold">{u.displayName}</p>
                      <p className="text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-2.5 pr-4">{u.primaryMode}</td>
                    <td className="py-2.5 pr-4">
                      <select
                        aria-label={`Role for ${u.email}`}
                        disabled={currentUserRole !== 'SUPER_ADMIN' && currentUserRole !== 'ADMIN'}
                        value={u.role}
                        onChange={(e) => void handleUpdateUser(u.id, { role: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="USER">USER</option>
                        <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                        <option value="TEST_MANAGER">TEST_MANAGER</option>
                        <option value="ADMIN">ADMIN</option>
                        <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                      </select>
                    </td>
                    <td className="py-2.5 pr-4">
                      <select
                        aria-label={`Status for ${u.email}`}
                        disabled={currentUserRole !== 'SUPER_ADMIN' && currentUserRole !== 'ADMIN'}
                        value={u.accountStatus}
                        onChange={(e) => void handleUpdateUser(u.id, { accountStatus: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="SUSPENDED">SUSPENDED</option>
                        <option value="PENDING">PENDING</option>
                      </select>
                    </td>
                    <td className="py-2.5">
                      <select
                        aria-label={`Cohort for ${u.email}`}
                        disabled={currentUserRole !== 'SUPER_ADMIN' && currentUserRole !== 'ADMIN'}
                        value={u.testerGroupId ?? ''}
                        onChange={(e) =>
                          void handleUpdateUser(u.id, { testerGroupId: e.target.value || null })
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="">Unassigned</option>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={(e) => void handleCreateGroup(e)}
            className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3"
          >
            <input
              type="text"
              required
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="New beta cohort name"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            />
            <input
              type="text"
              required
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder="Testing focus description"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            />
            <select
              value={newGroupMode}
              onChange={(e) => setNewGroupMode(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs min-h-[40px]"
            >
              <option value="ALL">All Modes</option>
              <option value="BLIND">Blind Accessibility</option>
              <option value="DRIVER">Driver</option>
              <option value="PEDESTRIAN">Pedestrian</option>
            </select>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold min-h-[40px]"
            >
              Create Tester Group
            </button>
          </form>
        </div>
      )}

      {tab === 'flags' && (
        <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 divide-y divide-slate-200 dark:divide-slate-800">
          {flags.map((flag) => (
            <div key={flag.id} className="py-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-bold flex items-center gap-2">
                  <Flag className="w-4 h-4 text-blue-700" />
                  <span>{flag.name}</span>
                  <span className="font-mono text-xs font-normal text-slate-500">({flag.key})</span>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{flag.description}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleToggleFlag(flag)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[40px] ${
                  flag.enabled
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {flag.enabled ? `Enabled (${flag.rolloutPercentage}%)` : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'feedback' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold">Beta Feedback, Bug &amp; Crash Queue</h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {feedback.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No feedback reports submitted.</p>
              ) : (
                feedback.map((f) => (
                  <div key={f.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">
                        {f.type} · {f.severity} · {f.title}
                      </span>
                      <select
                        value={f.status}
                        onChange={(e) => void handleFeedbackStatus(f.id, e.target.value)}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="OPEN">OPEN</option>
                        <option value="TRIAGED">TRIAGED</option>
                        <option value="RESOLVED">RESOLVED</option>
                      </select>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{f.details}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-700" />
              <span>Security Audit Trail</span>
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {auditLogs.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between text-xs">
                  <span>
                    <strong>{l.action}</strong> · {l.targetType}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {new Date(l.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'compliance' && (
        <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs leading-relaxed">
          <h2 className="text-base font-bold">
            Android 16 (API 36+) &amp; Google Play Store Engineering Readiness
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <h3 className="font-bold text-sm">Native Mobile Bridge &amp; Permissions</h3>
              <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
                <li>Target SDK: Android 16 (API 36) for post-August 31, 2026 Play Store submissions.</li>
                <li>Foreground Service Types: <code>location</code>, <code>camera</code>, <code>microphone</code> with prominent in-app disclosures prior to OS permission prompts.</li>
                <li>Bluetooth Permissions: <code>BLUETOOTH_SCAN</code> (neverForLocation flag disabled only when beacon positioning is enabled) + <code>BLUETOOTH_CONNECT</code>.</li>
                <li>On-Device AI: CameraX ImageAnalysis pipeline feeding quantized TensorFlow Lite / ML Kit object detectors; zero continuous frame uploads.</li>
              </ul>
            </div>
            <div className="space-y-2">
              <h3 className="font-bold text-sm">Data Safety &amp; Honest Safety Disclaimers</h3>
              <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
                <li>Account deletion and JSON data export are active inside User Settings (<code>DELETE /api/me</code>, <code>GET /api/me/export</code>).</li>
                <li>Location estimates are encrypted in transit via HTTPS and strictly isolated by authenticated Firebase UID / PostgreSQL UUID.</li>
                <li>Explicitly disclosed limitations: Cellular positioning is approximate; monocular vision cannot guarantee metric distances or obstacle avoidance.</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
