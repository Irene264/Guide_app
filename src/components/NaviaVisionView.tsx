import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Eye,
  Pause,
  Play,
  ShieldAlert,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  speakInstruction,
  triggerHapticPattern,
  type VoiceConfig,
} from '../lib/voice-haptic.ts';
import type {
  AlertSensitivity,
  DetectedSceneObject,
  NavigationMode,
  PrioritizedVisionAlert,
} from '../shared/navia-types.ts';

interface NaviaVisionViewProps {
  mode: NavigationMode;
  sensitivity: AlertSensitivity;
  onSensitivityChange: (val: AlertSensitivity) => void;
  voiceConfig: VoiceConfig;
  hapticEnabled: boolean;
  cameraConsent: boolean;
  onGrantCameraConsent: () => Promise<void>;
  onTriggerSos: () => Promise<void>;
}

const SAMPLE_STREET_IMAGE = '/src/assets/images/navia_urban_mobility_hero_1797508165341.jpg';

export const NaviaVisionView: React.FC<NaviaVisionViewProps> = ({
  mode,
  sensitivity,
  onSensitivityChange,
  voiceConfig,
  hapticEnabled,
  cameraConsent,
  onGrantCameraConsent,
  onTriggerSos,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [autoScan, setAutoScan] = useState(false);
  const [voiceAlertsEnabled, setVoiceAlertsEnabled] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [stillPreviewUrl, setStillPreviewUrl] = useState<string | null>(null);
  const [detections, setDetections] = useState<DetectedSceneObject[]>([]);
  const [alerts, setAlerts] = useState<PrioritizedVisionAlert[]>([]);
  const [sceneSummary, setSceneSummary] = useState<string>(
    'Camera idle. Activate live camera or load a street scene to run real NAVIA VISION analysis.',
  );
  const [lightingCondition, setLightingCondition] = useState<string>('UNKNOWN');
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [historyEvents, setHistoryEvents] = useState<
    Array<{
      id: string;
      objectClass: string;
      riskLevel: string;
      confidence: number;
      relativeDirection: string;
      latencyMs: number;
      createdAt: string;
    }>
  >([]);

  const loadVisionHistory = useCallback(async () => {
    try {
      const res = await authFetch('/api/vision/events');
      if (res.ok) {
        const data = (await res.json()) as { events: typeof historyEvents };
        setHistoryEvents(data.events ?? []);
      }
    } catch {
      // Ignore offline history fetch error
    }
  }, []);

  useEffect(() => {
    void loadVisionHistory();
  }, [loadVisionHistory]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setAutoScan(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    setError(null);
    if (!cameraConsent) {
      await onGrantCameraConsent();
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Device camera API is unavailable in this browser context. You can upload an image or test the street sample.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setStillPreviewUrl(null);
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `Camera permission denied or unavailable: ${err.message}`
          : 'Unable to access device camera.',
      );
    }
  };

  const drawOverlayBoxes = useCallback(
    (items: DetectedSceneObject[], width: number, height: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      for (const det of items) {
        const x = det.bbox.x * width;
        const y = det.bbox.y * height;
        const w = det.bbox.width * width;
        const h = det.bbox.height * height;

        const strokeColor =
          det.category === 'HAZARD'
            ? '#dc2626'
            : det.category === 'VEHICLE'
              ? '#d97706'
              : det.category === 'PERSON'
                ? '#2563eb'
                : '#16a34a';

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 3;
        ctx.strokeRect(x, y, w, h);

        const labelText = `${det.label} ${Math.round(det.confidence * 100)}%`;
        ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
        const textWidth = ctx.measureText(labelText).width;
        ctx.fillStyle = strokeColor;
        ctx.fillRect(x, Math.max(0, y - 22), textWidth + 12, 22);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(labelText, x + 6, Math.max(15, y - 6));
      }
    },
    [],
  );

  const runVisionAnalysis = useCallback(
    async (base64Data: string, mimeType: string, overlayWidth: number, overlayHeight: number) => {
      setAnalyzing(true);
      setError(null);
      try {
        const res = await authFetch('/api/vision/analyze', {
          method: 'POST',
          body: JSON.stringify({
            imageBase64: base64Data,
            mimeType,
            mode,
            sensitivity,
          }),
        });

        const data = (await res.json()) as {
          error?: string;
          detections?: DetectedSceneObject[];
          alerts?: PrioritizedVisionAlert[];
          sceneSummary?: string;
          lightingCondition?: string;
          latencyMs?: number;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Vision inference failed');
        }

        const nextDetections = data.detections ?? [];
        const nextAlerts = data.alerts ?? [];
        setDetections(nextDetections);
        setAlerts(nextAlerts);
        setSceneSummary(data.sceneSummary ?? 'Scene analyzed.');
        setLightingCondition(data.lightingCondition ?? 'UNKNOWN');
        setLatencyMs(data.latencyMs ?? 0);

        drawOverlayBoxes(nextDetections, overlayWidth, overlayHeight);

        if (voiceAlertsEnabled) {
          const topAlert = nextAlerts.find((a) => a.shouldSpeak);
          if (topAlert) {
            speakInstruction(
              topAlert.announcement,
              voiceConfig,
              topAlert.riskLevel === 'HIGH' ? 'URGENT' : 'NORMAL',
            );
            triggerHapticPattern(topAlert.hapticPattern, hapticEnabled);
          } else if (data.sceneSummary) {
            speakInstruction(data.sceneSummary, voiceConfig, 'NORMAL');
          }
        }

        void loadVisionHistory();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Vision analysis error');
      } finally {
        setAnalyzing(false);
      }
    },
    [
      drawOverlayBoxes,
      hapticEnabled,
      loadVisionHistory,
      mode,
      sensitivity,
      voiceAlertsEnabled,
      voiceConfig,
    ],
  );

  const captureAndAnalyzeCurrentFrame = useCallback(async () => {
    if (analyzing) return;

    if (cameraActive && videoRef.current && videoRef.current.videoWidth > 0) {
      const video = videoRef.current;
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = video.videoWidth;
      tempCanvas.height = video.videoHeight;
      const ctx = tempCanvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0);
      const dataUrl = tempCanvas.toDataURL('image/jpeg', 0.82);
      await runVisionAnalysis(dataUrl, 'image/jpeg', video.clientWidth, video.clientHeight);
      return;
    }

    if (stillPreviewUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = stillPreviewUrl;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = img.naturalWidth;
      tempCanvas.height = img.naturalHeight;
      const ctx = tempCanvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const dataUrl = tempCanvas.toDataURL('image/jpeg', 0.85);
      await runVisionAnalysis(dataUrl, 'image/jpeg', 800, 450);
    }
  }, [analyzing, cameraActive, runVisionAnalysis, stillPreviewUrl]);

  // Continuous scan cadence when Auto-Scan is enabled
  useEffect(() => {
    if (!autoScan || !cameraActive) return;
    const timer = window.setInterval(() => {
      void captureAndAnalyzeCurrentFrame();
    }, 6500);
    return () => window.clearInterval(timer);
  }, [autoScan, cameraActive, captureAndAnalyzeCurrentFrame]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCamera();
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      setStillPreviewUrl(result);
      setDetections([]);
      setAlerts([]);
      void runVisionAnalysis(result, file.type || 'image/jpeg', 800, 450);
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeSampleStreet = async () => {
    stopCamera();
    setStillPreviewUrl(SAMPLE_STREET_IMAGE);
    setDetections([]);
    setAlerts([]);
    try {
      const resp = await fetch(SAMPLE_STREET_IMAGE);
      const blob = await resp.blob();
      const reader = new FileReader();
      reader.onload = () => {
        void runVisionAnalysis(String(reader.result), 'image/jpeg', 800, 450);
      };
      reader.readAsDataURL(blob);
    } catch {
      setError('Could not load sample street frame.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls Bar */}
      <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">NAVIA VISION — Environmental Awareness</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Mode: {mode} · Privacy: On-demand frame analysis without facial recognition or photo storage · Lighting: {lightingCondition} · Latency: {latencyMs} ms
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!cameraActive ? (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 min-h-[44px]"
            >
              <Camera className="w-4 h-4" />
              <span>Start Live Camera</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setAutoScan((v) => !v)}
                className={`px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 min-h-[44px] ${
                  autoScan
                    ? 'bg-amber-600 text-white'
                    : 'bg-blue-700 text-white hover:bg-blue-800'
                }`}
              >
                {autoScan ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{autoScan ? 'Pause Continuous Scan' : 'Auto Scan (6s)'}</span>
              </button>
              <button
                type="button"
                onClick={stopCamera}
                className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Stop Camera
              </button>
            </>
          )}

          <button
            type="button"
            disabled={analyzing || (!cameraActive && !stillPreviewUrl)}
            onClick={() => void captureAndAnalyzeCurrentFrame()}
            className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-2 min-h-[44px] disabled:opacity-50"
          >
            <Eye className="w-4 h-4" />
            <span>{analyzing ? 'Analyzing Scene...' : 'Analyze Frame Now'}</span>
          </button>

          <label className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-2 cursor-pointer min-h-[44px]">
            <Upload className="w-4 h-4" />
            <span>Upload Photo</span>
            <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
          </label>

          <button
            type="button"
            onClick={() => void handleAnalyzeSampleStreet()}
            className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold min-h-[44px]"
          >
            Analyze Street Sample
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Camera / Scene Preview + Bounding Box Overlay */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-video flex items-center justify-center">
            {cameraActive ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : stillPreviewUrl ? (
              <img
                src={stillPreviewUrl}
                alt="Scene under NAVIA VISION inspection"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="text-center p-8 text-slate-300 space-y-3">
                <Camera className="w-10 h-10 mx-auto text-slate-400" />
                <p className="text-sm font-semibold">Camera Preview Inactive</p>
                <p className="text-xs text-slate-400 max-w-md">
                  Start your device camera, upload a street photograph, or click &ldquo;Analyze Street Sample&rdquo; to inspect real object, pedestrian, vehicle, and hazard detection.
                </p>
              </div>
            )}
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />
            {cameraActive && (
              <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-black/75 text-white text-xs font-medium">
                Camera Active · Local Frame Capture
              </div>
            )}
          </div>

          <div
            aria-live="polite"
            className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                Environmental Description
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setVoiceAlertsEnabled((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 min-h-[36px]"
                >
                  {voiceAlertsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{voiceAlertsEnabled ? 'Voice On' : 'Voice Muted'}</span>
                </button>
                <select
                  aria-label="Alert sensitivity"
                  value={sensitivity}
                  onChange={(e) => onSensitivityChange(e.target.value as AlertSensitivity)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold min-h-[36px]"
                >
                  <option value="low">Sensitivity: Low</option>
                  <option value="medium">Sensitivity: Medium</option>
                  <option value="high">Sensitivity: High</option>
                </select>
              </div>
            </div>
            <p className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed">
              {sceneSummary}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Caveat: Monocular camera frames cannot reliably measure exact metric distances without depth hardware. Never rely solely on vision alerts to cross roads.
            </p>
          </div>
        </div>

        {/* Prioritized Risk Alerts & Detected Objects */}
        <div className="lg:col-span-5 space-y-4">
          <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Prioritized Risk Alerts ({alerts.length})</h2>
              <button
                type="button"
                onClick={() => void onTriggerSos()}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold flex items-center gap-1.5 min-h-[36px]"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>SOS</span>
              </button>
            </div>

            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No active hazard alerts yet. Analyze a frame to run risk prioritization across detected people, vehicles, road signs, and obstacles.
              </p>
            ) : (
              <ul className="space-y-2.5 max-h-72 overflow-y-auto">
                {alerts.map((alert) => (
                  <li
                    key={alert.trackingId}
                    className={`p-3.5 rounded-lg border text-xs space-y-1 ${
                      alert.riskLevel === 'HIGH'
                        ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40'
                        : alert.riskLevel === 'MEDIUM'
                          ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
                          : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>
                          {alert.riskLevel} · {alert.objectClass}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(alert.confidence * 100)}% · {alert.relativeDirection}
                      </span>
                    </div>
                    <p>{alert.announcement}</p>
                    <p className="text-[11px] opacity-75">
                      Trend: {alert.movementTrend} · Distance:{' '}
                      {alert.estimatedDistanceMeters !== null
                        ? `~${alert.estimatedDistanceMeters}m`
                        : 'Unverified (monocular)'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="navia-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold">Recent Vision Telemetry (No Images Stored)</h3>
            {historyEvents.length === 0 ? (
              <p className="text-xs text-slate-500">No vision events logged in this account yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-52 overflow-y-auto">
                {historyEvents.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="py-2 flex items-center justify-between text-xs">
                    <span>
                      <strong>{ev.objectClass}</strong> · {ev.riskLevel} · {ev.relativeDirection}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {Math.round(ev.confidence * 100)}% · {ev.latencyMs}ms
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {detections.length > 0 && (
            <p className="text-xs text-slate-500 px-1">
              On native Android (API 36+), NAVIA VISION binds directly to CameraX + hardware-accelerated TensorFlow Lite / ML Kit object tracking for sub-50ms offline frame inference.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
