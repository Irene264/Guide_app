import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { requireAuth, requireRoles, type AuthRequest } from './src/middleware/auth.ts';
import { rateLimit } from './src/server/rate-limit.ts';
import { createProjectZipBuffer } from './src/server/zip-bundle.ts';
import { analyzeCameraFrame } from './src/server/gemini-vision.ts';
import {
  calculateOpenStreetMapRoute,
  searchOpenStreetMapPlaces,
} from './src/server/routing-service.ts';
import { computeHybridPosition } from './src/shared/positioning-engine.ts';
import { prioritizeVisionDetections } from './src/shared/risk-engine.ts';
import type { AlertSensitivity, NavigationMode } from './src/shared/navia-types.ts';
import {
  addContact,
  addDestination,
  bootstrapOrGetUser,
  createNavigationSession,
  createRoadReportWithDuplicateCheck,
  createTesterGroup,
  deleteContact,
  deleteDestination,
  deleteOfflineRegion,
  deleteUserAccount,
  exportUserData,
  getActiveFeatureFlags,
  getActiveRoadReports,
  getAdminAuditLogs,
  getAdminFeedbackList,
  getAdminOverviewStats,
  getAdminUsersList,
  getBleBeacons,
  getCellTowers,
  getContacts,
  getDestinations,
  getDeviceCompatibilitySummary,
  getEmergencyHistory,
  getOfflineRegions,
  getPositionHistory,
  getTesterGroups,
  getUserFeedbackList,
  getUserNavigationSessions,
  getVisionHistory,
  logEmergencyAlert,
  logVisionEvents,
  moderateRoadReport,
  recordPositionEstimate,
  registerBleBeacon,
  registerCellTower,
  submitUserFeedback,
  toggleFeatureFlag,
  updateAdminUser,
  updateBleBeaconStatus,
  updateFeedbackStatus,
  updateNavigationSessionStatus,
  updateUserAndProfile,
  upsertOfflineRegion,
  voteRoadReport,
} from './src/db/repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'navia-platform', timestamp: new Date().toISOString() });
});

// ==========================================
// AUTHENTICATION & USER PROFILE ROUTES
// ==========================================

const bootstrapSchema = z.object({
  displayName: z.string().max(120).optional(),
  primaryMode: z.enum(['BLIND', 'DRIVER', 'PEDESTRIAN']).optional(),
  preferredLanguage: z.string().max(20).optional(),
});

app.post('/api/auth/bootstrap', requireAuth, rateLimit(60_000, 30), async (req: AuthRequest, res) => {
  try {
    const parsed = bootstrapSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bootstrap payload', details: parsed.error.flatten() });
      return;
    }

    const uid = req.user!.uid;
    const email = req.user!.email ?? `${uid}@navia.local`;
    const fallbackName =
      typeof req.user!.name === 'string' ? req.user!.name : email.split('@')[0];

    const data = await bootstrapOrGetUser({
      uid,
      email,
      displayName: parsed.data.displayName ?? fallbackName,
      primaryMode: parsed.data.primaryMode,
      preferredLanguage: parsed.data.preferredLanguage,
    });

    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Bootstrap failed' });
  }
});

app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? `${uid}@navia.local`;
    const data = await bootstrapOrGetUser({ uid, email });
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load user' });
  }
});

const profileUpdateSchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  phoneNumber: z.string().max(32).nullable().optional(),
  primaryMode: z.enum(['BLIND', 'DRIVER', 'PEDESTRIAN']).optional(),
  preferredLanguage: z.string().max(20).optional(),
  themeMode: z.enum(['light', 'dark', 'high-contrast']).optional(),
  fontScale: z.number().min(0.85).max(1.6).optional(),
  speechRate: z.number().min(0.5).max(2.0).optional(),
  speechVolume: z.number().min(0).max(1).optional(),
  voiceName: z.string().max(120).optional(),
  alertSensitivity: z.enum(['low', 'medium', 'high']).optional(),
  hapticEnabled: z.boolean().optional(),
  accessibleRoutingOnly: z.boolean().optional(),
  avoidStairs: z.boolean().optional(),
  vehicleType: z.enum(['sedan', 'ev', 'motorcycle', 'van']).optional(),
  shareLocationConsent: z.boolean().optional(),
  cameraConsent: z.boolean().optional(),
  notificationsEnabled: z.boolean().optional(),
  dataRetentionDays: z.number().int().min(1).max(365).optional(),
});

app.patch('/api/me/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile settings', details: parsed.error.flatten() });
      return;
    }
    const updated = await updateUserAndProfile(req.dbUser.id, parsed.data);
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Update failed' });
  }
});

app.get('/api/me/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const data = await exportUserData(req.dbUser.id);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Export failed' });
  }
});

app.delete('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    await deleteUserAccount(req.dbUser.id);
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Deletion failed' });
  }
});

// ==========================================
// CONTACTS & SAVED DESTINATIONS
// ==========================================

app.get('/api/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const contacts = await getContacts(req.dbUser.id);
    res.json({ contacts });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load contacts' });
  }
});

const contactSchema = z.object({
  name: z.string().min(1).max(100),
  phone: z.string().min(3).max(40),
  relationship: z.string().min(1).max(60).default('Trusted Contact'),
  isPrimary: z.boolean().default(false),
});

app.post('/api/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid emergency contact data' });
      return;
    }
    const contact = await addContact(req.dbUser.id, parsed.data);
    res.status(201).json({ contact });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to add contact' });
  }
});

app.delete('/api/contacts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    await deleteContact(req.dbUser.id, String(req.params['id']));
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete contact' });
  }
});

app.get('/api/destinations', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const destinations = await getDestinations(req.dbUser.id);
    res.json({ destinations });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load destinations' });
  }
});

const destinationSchema = z.object({
  label: z.string().min(1).max(100),
  address: z.string().min(1).max(240),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  category: z.enum(['HOME', 'WORK', 'HOSPITAL', 'TRANSIT', 'SAVED']).default('SAVED'),
});

app.post('/api/destinations', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = destinationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid destination data' });
      return;
    }
    const destination = await addDestination(req.dbUser.id, parsed.data);
    res.status(201).json({ destination });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save destination' });
  }
});

app.delete('/api/destinations/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    await deleteDestination(req.dbUser.id, String(req.params['id']));
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete destination' });
  }
});

// ==========================================
// HYBRID POSITIONING ENGINE ROUTES
// ==========================================

const estimateSchema = z.object({
  sessionId: z.string().uuid().nullable().optional(),
  gnss: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      accuracyMeters: z.number().positive(),
      speedMps: z.number().optional(),
      headingDeg: z.number().optional(),
      timestampMs: z.number(),
    })
    .nullable()
    .optional(),
  cells: z
    .array(
      z.object({
        mcc: z.number().int(),
        mnc: z.number().int(),
        lac: z.number().int(),
        cellId: z.string(),
        signalDbm: z.number(),
        radioType: z.string().optional(),
      }),
    )
    .optional(),
  beacons: z
    .array(
      z.object({
        uuid: z.string(),
        major: z.number().int(),
        minor: z.number().int(),
        rssi: z.number(),
      }),
    )
    .optional(),
  deadReckoning: z
    .object({
      stepCountDelta: z.number().nonnegative(),
      stepLengthMeters: z.number().positive(),
      headingDeg: z.number(),
      elapsedSeconds: z.number().nonnegative(),
    })
    .nullable()
    .optional(),
  previousEstimate: z.any().nullable().optional(),
});

app.post('/api/positioning/estimate', requireAuth, rateLimit(60_000, 120), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = estimateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid positioning payload', details: parsed.error.flatten() });
      return;
    }

    // Resolve known cell towers & registered BLE beacons from database
    const [knownTowers, knownBeacons] = await Promise.all([getCellTowers(), getBleBeacons()]);

    const enrichedCells = (parsed.data.cells ?? []).map((c) => {
      const match = knownTowers.find(
        (t) => t.mcc === c.mcc && t.mnc === c.mnc && t.lac === c.lac && t.cellId === c.cellId,
      );
      return match
        ? {
            ...c,
            latitude: match.latitude,
            longitude: match.longitude,
            rangeMeters: match.rangeMeters,
          }
        : c;
    });

    const enrichedBeacons = (parsed.data.beacons ?? [])
      .map((b) => {
        const match = knownBeacons.find(
          (kb) =>
            kb.uuid.toLowerCase() === b.uuid.toLowerCase() &&
            kb.major === b.major &&
            kb.minor === b.minor &&
            kb.status === 'ACTIVE',
        );
        if (!match) return null;
        return {
          id: match.id,
          uuid: match.uuid,
          major: match.major,
          minor: match.minor,
          name: match.name,
          rssi: b.rssi,
          txPowerDbm: match.txPowerDbm,
          latitude: match.latitude,
          longitude: match.longitude,
          venueType: match.venueType,
          floor: match.floor,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const estimate = computeHybridPosition({
      gnss: parsed.data.gnss,
      cells: enrichedCells,
      beacons: enrichedBeacons,
      deadReckoning: parsed.data.deadReckoning,
      previousEstimate: parsed.data.previousEstimate,
    });

    if (!estimate) {
      res.status(422).json({
        error: 'No valid positioning measurements available from GNSS, BLE, Cellular, or sensors.',
      });
      return;
    }

    const saved = await recordPositionEstimate({
      userId: req.dbUser.id,
      sessionId: parsed.data.sessionId ?? null,
      source: estimate.source,
      latitude: estimate.latitude,
      longitude: estimate.longitude,
      accuracyMeters: estimate.accuracyMeters,
      confidence: estimate.confidence,
      uncertaintyNote: estimate.uncertaintyNote,
      speedMps: estimate.speedMps,
      headingDeg: estimate.headingDeg,
    });

    res.json({ estimate, record: saved });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Position estimation failed' });
  }
});

app.get('/api/positioning/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const history = await getPositionHistory(req.dbUser.id, 25);
    res.json({ history });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load history' });
  }
});

app.get('/api/positioning/towers', requireAuth, async (_req, res) => {
  try {
    const towers = await getCellTowers();
    res.json({ towers });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load cell towers' });
  }
});

const towerSchema = z.object({
  mcc: z.number().int().min(100).max(999),
  mnc: z.number().int().min(0).max(999),
  lac: z.number().int().min(0),
  cellId: z.string().min(1).max(64),
  radioType: z.enum(['LTE', '5G_NR', 'UMTS', 'GSM']).default('LTE'),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  rangeMeters: z.number().int().min(100).max(35000).default(850),
  signalDbm: z.number().int().min(-130).max(-30).default(-85),
});

app.post(
  '/api/positioning/towers',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER']),
  async (req, res) => {
    try {
      const parsed = towerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid cellular tower payload' });
        return;
      }
      const tower = await registerCellTower(parsed.data);
      res.status(201).json({ tower });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to register tower' });
    }
  },
);

app.get('/api/positioning/beacons', requireAuth, async (_req, res) => {
  try {
    const beacons = await getBleBeacons();
    res.json({ beacons });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load beacons' });
  }
});

const beaconSchema = z.object({
  uuid: z.string().min(8).max(64),
  major: z.number().int().min(0).max(65535),
  minor: z.number().int().min(0).max(65535),
  name: z.string().min(2).max(120),
  venueType: z.enum(['HOSPITAL', 'TRANSIT', 'MALL', 'SCHOOL', 'PUBLIC_BUILDING', 'CROSSING']),
  floor: z.string().min(1).max(30).default('Ground'),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  txPowerDbm: z.number().int().min(-90).max(-20).default(-59),
});

app.post(
  '/api/positioning/beacons',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER']),
  async (req, res) => {
    try {
      const parsed = beaconSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid BLE beacon registration payload' });
        return;
      }
      const beacon = await registerBleBeacon(parsed.data);
      res.status(201).json({ beacon });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to register beacon' });
    }
  },
);

app.patch(
  '/api/positioning/beacons/:id',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER']),
  async (req, res) => {
    try {
      const status = z.enum(['ACTIVE', 'MAINTENANCE', 'OFFLINE']).parse(req.body?.status);
      const beacon = await updateBleBeaconStatus(String(req.params['id']), status);
      res.json({ beacon });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid beacon status' });
    }
  },
);

// ==========================================
// NAVIGATION & OFFLINE MAPS ROUTES
// ==========================================

app.get('/api/maps/search', requireAuth, rateLimit(60_000, 40), async (req, res) => {
  try {
    const q = String(req.query['q'] ?? '').trim();
    if (q.length < 2) {
      res.status(400).json({ error: 'Search query must be at least 2 characters.' });
      return;
    }
    const nearLat = req.query['lat'] ? Number(req.query['lat']) : undefined;
    const nearLng = req.query['lng'] ? Number(req.query['lng']) : undefined;
    const places = await searchOpenStreetMapPlaces(q, nearLat, nearLng);
    res.json({ places });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Geocoding failed' });
  }
});

const routeRequestSchema = z.object({
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  destLabel: z.string().min(1).max(140),
  mode: z.enum(['BLIND', 'DRIVER', 'PEDESTRIAN']),
  accessibleOnly: z.boolean().optional(),
});

app.post('/api/navigation/route', requireAuth, rateLimit(60_000, 45), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = routeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid route parameters' });
      return;
    }
    const route = await calculateOpenStreetMapRoute(parsed.data);
    const session = await createNavigationSession({
      userId: req.dbUser.id,
      mode: parsed.data.mode,
      originLat: parsed.data.originLat,
      originLng: parsed.data.originLng,
      destLat: parsed.data.destLat,
      destLng: parsed.data.destLng,
      destLabel: parsed.data.destLabel,
      isOffline: route.isOfflineFallback,
      distanceMeters: route.totalDistanceMeters,
      durationSeconds: route.totalDurationSeconds,
    });
    res.json({ route, session });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Route calculation failed' });
  }
});

app.get('/api/navigation/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const sessions = await getUserNavigationSessions(req.dbUser.id);
    res.json({ sessions });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load sessions' });
  }
});

app.patch('/api/navigation/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const status = z.enum(['COMPLETED', 'CANCELLED']).parse(req.body?.status);
    const updated = await updateNavigationSessionStatus(
      req.dbUser.id,
      String(req.params['id']),
      status,
    );
    res.json({ session: updated });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid session update' });
  }
});

app.get('/api/maps/regions', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const regions = await getOfflineRegions(req.dbUser.id);
    res.json({ regions });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load regions' });
  }
});

const regionSchema = z.object({
  regionKey: z.string().min(2).max(64),
  name: z.string().min(2).max(120),
  minLat: z.number(),
  minLng: z.number(),
  maxLat: z.number(),
  maxLng: z.number(),
  sizeMb: z.number().positive(),
  roadSegmentsCount: z.number().int().nonnegative(),
  landmarksCount: z.number().int().nonnegative(),
});

app.post('/api/maps/regions', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = regionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid offline region payload' });
      return;
    }
    const region = await upsertOfflineRegion(req.dbUser.id, parsed.data);
    res.status(201).json({ region });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save region' });
  }
});

app.delete('/api/maps/regions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    await deleteOfflineRegion(req.dbUser.id, String(req.params['id']));
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete region' });
  }
});

// ==========================================
// NAVIA VISION AI COMPUTER VISION ROUTES
// ==========================================

const visionCooldownMap = new Map<string, number>();

const visionAnalyzeSchema = z.object({
  imageBase64: z.string().min(30),
  mimeType: z.string().default('image/jpeg'),
  mode: z.enum(['BLIND', 'DRIVER', 'PEDESTRIAN']).default('BLIND'),
  sensitivity: z.enum(['low', 'medium', 'high']).default('medium'),
  sessionId: z.string().uuid().nullable().optional(),
  contextLocation: z.string().max(120).optional(),
});

app.post('/api/vision/analyze', requireAuth, rateLimit(60_000, 30), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = visionAnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid camera frame payload' });
      return;
    }

    const analysis = await analyzeCameraFrame({
      imageBase64: parsed.data.imageBase64,
      mimeType: parsed.data.mimeType,
      mode: parsed.data.mode as NavigationMode,
      contextLocation: parsed.data.contextLocation,
    });

    const alerts = prioritizeVisionDetections(
      analysis.detections,
      parsed.data.mode as NavigationMode,
      parsed.data.sensitivity as AlertSensitivity,
      visionCooldownMap,
      4500,
    );

    if (alerts.length > 0) {
      await logVisionEvents(
        req.dbUser.id,
        alerts.slice(0, 8).map((a) => ({
          sessionId: parsed.data.sessionId ?? null,
          mode: parsed.data.mode,
          objectClass: a.objectClass,
          riskLevel: a.riskLevel,
          confidence: a.confidence,
          relativeDirection: a.relativeDirection,
          estimatedDistanceMeters: a.estimatedDistanceMeters,
          inferenceSource: 'GEMINI_VISION',
          latencyMs: analysis.latencyMs,
        })),
      );
    }

    res.json({
      detections: analysis.detections,
      alerts,
      sceneSummary: analysis.sceneSummary,
      safetyCaveat: analysis.safetyCaveat,
      lightingCondition: analysis.lightingCondition,
      latencyMs: analysis.latencyMs,
    });
  } catch (error) {
    console.error('NAVIA VISION analysis error:', error);
    res.status(502).json({
      error: error instanceof Error ? error.message : 'NAVIA VISION inference failed',
    });
  }
});

app.get('/api/vision/events', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const events = await getVisionHistory(req.dbUser.id);
    res.json({ events });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load vision history' });
  }
});

// ==========================================
// COMMUNITY ROAD INTELLIGENCE & EMERGENCY SOS
// ==========================================

app.get('/api/reports', requireAuth, async (_req, res) => {
  try {
    const reports = await getActiveRoadReports();
    res.json({ reports });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load road reports' });
  }
});

const reportSchema = z.object({
  category: z.enum([
    'POTHOLE',
    'BLOCKED_ROAD',
    'CONSTRUCTION',
    'FLOODED',
    'DANGEROUS_CROSSING',
    'BROKEN_SIDEWALK',
    'ACCIDENT',
    'OBSTACLE',
    'TRAFFIC',
  ]),
  description: z.string().min(4).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  ttlHours: z.number().int().min(1).max(168).optional(),
});

app.post('/api/reports', requireAuth, rateLimit(60_000, 20), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid road report payload' });
      return;
    }
    const result = await createRoadReportWithDuplicateCheck(req.dbUser.id, parsed.data);
    res.status(result.mergedDuplicate ? 200 : 201).json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to submit report' });
  }
});

app.post('/api/reports/:id/vote', requireAuth, rateLimit(60_000, 30), async (req, res) => {
  try {
    const direction = z.enum(['UP', 'DOWN']).parse(req.body?.direction);
    const report = await voteRoadReport(String(req.params['id']), direction);
    if (!report) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }
    res.json({ report });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid vote' });
  }
});

const sosSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().positive(),
  positioningSource: z.string().min(1).max(40),
  note: z.string().max(200).default('Emergency SOS activated'),
});

app.post('/api/emergency/sos', requireAuth, rateLimit(60_000, 10), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = sosSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid emergency SOS payload' });
      return;
    }
    const alert = await logEmergencyAlert({
      userId: req.dbUser.id,
      ...parsed.data,
    });
    const contacts = await getContacts(req.dbUser.id);
    res.status(201).json({
      alert,
      notifiedContactsCount: contacts.filter((c) => c.notifyOnSos).length,
      contacts,
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'SOS dispatch failed' });
  }
});

app.get('/api/emergency/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const alerts = await getEmergencyHistory(req.dbUser.id);
    res.json({ alerts });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load SOS history' });
  }
});

// ==========================================
// FEEDBACK, CRASH REPORTING & FEATURE FLAGS
// ==========================================

app.get('/api/flags', requireAuth, async (_req, res) => {
  try {
    const flags = await getActiveFeatureFlags();
    res.json({ flags });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load flags' });
  }
});

app.get('/api/feedback', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const feedback = await getUserFeedbackList(req.dbUser.id);
    res.json({ feedback });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load feedback' });
  }
});

const feedbackSchema = z.object({
  type: z.enum(['FEEDBACK', 'BUG', 'CRASH']).default('FEEDBACK'),
  category: z.string().min(2).max(50).default('GENERAL'),
  title: z.string().min(3).max(120),
  details: z.string().min(5).max(1500),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  deviceInfo: z.record(z.string(), z.unknown()).default({}),
});

app.post('/api/feedback', requireAuth, rateLimit(60_000, 15), async (req: AuthRequest, res) => {
  try {
    if (!req.dbUser) {
      res.status(403).json({ error: 'Profile not initialized' });
      return;
    }
    const parsed = feedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid feedback payload' });
      return;
    }
    const item = await submitUserFeedback(req.dbUser.id, parsed.data);
    res.status(201).json({ feedback: item });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to submit feedback' });
  }
});

// ==========================================
// RBAC ADMINISTRATION & BETA TESTING ROUTES
// ==========================================

const ADMIN_VIEW_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER', 'SUPPORT_AGENT'] as const;
const ADMIN_EDIT_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER'] as const;

app.get(
  '/api/admin/overview',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (_req, res) => {
    try {
      const [overview, devices] = await Promise.all([
        getAdminOverviewStats(),
        getDeviceCompatibilitySummary(),
      ]);
      res.json({ overview, devices });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Admin overview failed' });
    }
  },
);

app.get(
  '/api/admin/users',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (_req, res) => {
    try {
      const users = await getAdminUsersList();
      res.json({ users });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list users' });
    }
  },
);

const adminUserUpdateSchema = z.object({
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER', 'SUPPORT_AGENT', 'USER']).optional(),
  accountStatus: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING']).optional(),
  testerGroupId: z.string().uuid().nullable().optional(),
  testingParticipation: z.boolean().optional(),
});

app.patch(
  '/api/admin/users/:id',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = adminUserUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user update' });
        return;
      }
      if (parsed.data.role === 'SUPER_ADMIN' && req.dbUser!.role !== 'SUPER_ADMIN') {
        res.status(403).json({ error: 'Only SUPER_ADMIN can assign SUPER_ADMIN role' });
        return;
      }
      const user = await updateAdminUser(req.dbUser!.id, String(req.params['id']), parsed.data);
      res.json({ user });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update user' });
    }
  },
);

app.get(
  '/api/admin/groups',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (_req, res) => {
    try {
      const groups = await getTesterGroups();
      res.json({ groups });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load groups' });
    }
  },
);

app.post(
  '/api/admin/groups',
  requireAuth,
  requireRoles([...ADMIN_EDIT_ROLES]),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          name: z.string().min(2).max(80),
          description: z.string().min(4).max(240),
          targetMode: z.enum(['ALL', 'BLIND', 'DRIVER', 'PEDESTRIAN']).default('ALL'),
        })
        .parse(req.body);
      const group = await createTesterGroup(req.dbUser!.id, parsed);
      res.status(201).json({ group });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create group' });
    }
  },
);

app.patch(
  '/api/admin/flags/:id',
  requireAuth,
  requireRoles([...ADMIN_EDIT_ROLES]),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          enabled: z.boolean(),
          rolloutPercentage: z.number().int().min(0).max(100).optional(),
        })
        .parse(req.body);
      const flag = await toggleFeatureFlag(
        req.dbUser!.id,
        String(req.params['id']),
        parsed.enabled,
        parsed.rolloutPercentage,
      );
      res.json({ flag });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to update flag' });
    }
  },
);

app.patch(
  '/api/admin/reports/:id',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (req: AuthRequest, res) => {
    try {
      const status = z
        .enum(['UNVERIFIED', 'COMMUNITY_CONFIRMED', 'ADMIN_VERIFIED', 'RESOLVED'])
        .parse(req.body?.verificationStatus);
      const report = await moderateRoadReport(req.dbUser!.id, String(req.params['id']), status);
      res.json({ report });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to moderate report' });
    }
  },
);

app.get(
  '/api/admin/feedback',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (_req, res) => {
    try {
      const feedback = await getAdminFeedbackList();
      res.json({ feedback });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load feedback' });
    }
  },
);

app.patch(
  '/api/admin/feedback/:id',
  requireAuth,
  requireRoles([...ADMIN_VIEW_ROLES]),
  async (req: AuthRequest, res) => {
    try {
      const status = z.enum(['OPEN', 'TRIAGED', 'RESOLVED']).parse(req.body?.status);
      const item = await updateFeedbackStatus(req.dbUser!.id, String(req.params['id']), status);
      res.json({ feedback: item });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to update feedback' });
    }
  },
);

app.get(
  '/api/admin/audit-logs',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN']),
  async (_req, res) => {
    try {
      const logs = await getAdminAuditLogs();
      res.json({ logs });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load audit logs' });
    }
  },
);

app.get(
  '/api/admin/export',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN', 'TEST_MANAGER']),
  async (_req, res) => {
    try {
      const [overview, flags, groups, feedback] = await Promise.all([
        getAdminOverviewStats(),
        getActiveFeatureFlags(),
        getTesterGroups(),
        getAdminFeedbackList(),
      ]);
      res.json({
        exportedAt: new Date().toISOString(),
        privacyNote: 'Anonymized aggregated metrics only; personal location histories excluded.',
        overview,
        flags,
        testerGroups: groups,
        feedbackSummary: feedback.map((f) => ({
          id: f.id,
          type: f.type,
          category: f.category,
          severity: f.severity,
          status: f.status,
          createdAt: f.createdAt,
        })),
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Export failed' });
    }
  },
);

app.get(
  '/api/admin/source-bundle',
  requireAuth,
  requireRoles(['SUPER_ADMIN', 'ADMIN']),
  rateLimit(60_000, 10),
  (_req, res) => {
    try {
      const zipBuffer = createProjectZipBuffer(__dirname);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="navia-github-source.zip"');
      res.send(zipBuffer);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to package source bundle',
      });
    }
  },
);

// ==========================================
// SERVER BOOTSTRAP (VITE DEV / PROD STATIC)
// ==========================================

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';
  const port = Number(process.env['PORT'] || 3000);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`NAVIA Universal Navigation Server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NAVIA server:', err);
  process.exit(1);
});
