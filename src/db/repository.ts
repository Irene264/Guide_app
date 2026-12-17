import { and, count, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  bleBeacons,
  cellTowers,
  deviceRecords,
  emergencyAlerts,
  emergencyContacts,
  featureFlags,
  navigationSessions,
  offlineRegions,
  positionEstimates,
  roadReports,
  savedDestinations,
  testerGroups,
  userFeedback,
  userProfiles,
  users,
  visionEvents,
} from './schema.ts';
import { haversineDistanceMeters } from '../shared/positioning-engine.ts';

function dbError(message: string, error: unknown): never {
  console.error(message, error);
  throw new Error(message, { cause: error });
}

export async function writeAuditLog(params: {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      details: params.details ?? {},
      ipAddress: params.ipAddress ?? 'unknown',
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

async function seedReferenceInfrastructureIfEmpty() {
  const existingTowers = await db.select({ c: count() }).from(cellTowers);
  if ((existingTowers[0]?.c ?? 0) === 0) {
    await db
      .insert(cellTowers)
      .values([
        {
          mcc: 234,
          mnc: 15,
          lac: 4012,
          cellId: 'LON-1001',
          radioType: '5G_NR',
          latitude: 51.5074,
          longitude: -0.1278,
          rangeMeters: 550,
          signalDbm: -78,
          source: 'NAVIA_CELL_REF',
        },
        {
          mcc: 234,
          mnc: 15,
          lac: 4012,
          cellId: 'LON-1002',
          radioType: 'LTE',
          latitude: 51.5102,
          longitude: -0.1325,
          rangeMeters: 780,
          signalDbm: -84,
          source: 'NAVIA_CELL_REF',
        },
        {
          mcc: 234,
          mnc: 30,
          lac: 4018,
          cellId: 'LON-2041',
          radioType: 'LTE',
          latitude: 51.5041,
          longitude: -0.1211,
          rangeMeters: 920,
          signalDbm: -89,
          source: 'NAVIA_CELL_REF',
        },
      ])
      .onConflictDoNothing();
  }

  const existingBeacons = await db.select({ c: count() }).from(bleBeacons);
  if ((existingBeacons[0]?.c ?? 0) === 0) {
    await db
      .insert(bleBeacons)
      .values([
        {
          uuid: '74278bda-b644-4520-8f0c-720eaf059935',
          major: 101,
          minor: 1,
          name: 'Central Transit Concourse Gate A',
          venueType: 'TRANSIT',
          floor: 'Ground',
          latitude: 51.5076,
          longitude: -0.1274,
          txPowerDbm: -59,
          status: 'ACTIVE',
        },
        {
          uuid: '74278bda-b644-4520-8f0c-720eaf059935',
          major: 102,
          minor: 4,
          name: 'St Thomas Emergency Entrance',
          venueType: 'HOSPITAL',
          floor: 'Ground',
          latitude: 51.4989,
          longitude: -0.1187,
          txPowerDbm: -58,
          status: 'ACTIVE',
        },
        {
          uuid: '74278bda-b644-4520-8f0c-720eaf059935',
          major: 103,
          minor: 2,
          name: 'Westminster Tactile Crossing Beacon',
          venueType: 'CROSSING',
          floor: 'Street',
          latitude: 51.501,
          longitude: -0.1246,
          txPowerDbm: -59,
          status: 'ACTIVE',
        },
      ])
      .onConflictDoNothing();
  }

  const existingGroups = await db.select({ c: count() }).from(testerGroups);
  if ((existingGroups[0]?.c ?? 0) === 0) {
    await db
      .insert(testerGroups)
      .values([
        {
          name: 'Blind Accessibility Cohort',
          description: 'Screen-reader and voice-first mobility testers',
          targetMode: 'BLIND',
          isActive: true,
        },
        {
          name: 'Urban Driver Field Cohort',
          description: 'Low-distraction audio routing and road-report testers',
          targetMode: 'DRIVER',
          isActive: true,
        },
        {
          name: 'Pedestrian Hybrid Positioning Cohort',
          description: 'BLE/Cellular indoor-outdoor transition testers',
          targetMode: 'PEDESTRIAN',
          isActive: true,
        },
      ])
      .onConflictDoNothing();
  }

  const existingFlags = await db.select({ c: count() }).from(featureFlags);
  if ((existingFlags[0]?.c ?? 0) === 0) {
    await db
      .insert(featureFlags)
      .values([
        {
          key: 'navia_vision_gemini_scene',
          name: 'NAVIA VISION Scene Intelligence',
          description: 'Enables multimodal camera frame hazard and environment analysis.',
          enabled: true,
          rolloutPercentage: 100,
        },
        {
          key: 'hybrid_cell_ble_fallback',
          name: 'Hybrid Cellular + BLE Fallback',
          description: 'Activates cellular tower and registered BLE beacon fusion on GNSS loss.',
          enabled: true,
          rolloutPercentage: 100,
        },
        {
          key: 'dead_reckoning_imu',
          name: 'IMU Dead Reckoning',
          description: 'Temporary step-counter + compass dead reckoning during indoor transitions.',
          enabled: true,
          rolloutPercentage: 100,
        },
        {
          key: 'offline_voice_pack',
          name: 'Offline Voice Synthesis Fallback',
          description: 'Forces Web Speech / native offline TTS when connectivity drops.',
          enabled: true,
          rolloutPercentage: 100,
        },
      ])
      .onConflictDoNothing();
  }
}

export async function bootstrapOrGetUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  primaryMode?: string;
  preferredLanguage?: string;
}) {
  try {
    await seedReferenceInfrastructureIfEmpty();

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, params.uid))
      .limit(1);

    let userRecord = existing[0];

    if (!userRecord) {
      // Check if any SUPER_ADMIN exists; first account initializes platform governance
      const adminCount = await db
        .select({ c: count() })
        .from(users)
        .where(eq(users.role, 'SUPER_ADMIN'));
      const assignedRole = (adminCount[0]?.c ?? 0) === 0 ? 'SUPER_ADMIN' : 'USER';

      const validMode =
        params.primaryMode === 'BLIND' ||
        params.primaryMode === 'DRIVER' ||
        params.primaryMode === 'PEDESTRIAN'
          ? params.primaryMode
          : 'PEDESTRIAN';

      const inserted = await db
        .insert(users)
        .values({
          uid: params.uid,
          email: params.email,
          displayName: params.displayName?.trim() || params.email.split('@')[0] || 'NAVIA User',
          role: assignedRole,
          primaryMode: validMode,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: params.email,
            updatedAt: new Date(),
          },
        })
        .returning();

      userRecord = inserted[0];

      await db
        .insert(userProfiles)
        .values({
          userId: userRecord.id,
          preferredLanguage: params.preferredLanguage || 'en-US',
          themeMode: validMode === 'BLIND' ? 'high-contrast' : 'light',
          hapticEnabled: true,
          accessibleRoutingOnly: validMode === 'BLIND',
          avoidStairs: validMode === 'BLIND',
        })
        .onConflictDoNothing();

      await writeAuditLog({
        actorUserId: userRecord.id,
        action: 'USER_REGISTERED',
        targetType: 'USER',
        targetId: userRecord.id,
        details: { role: assignedRole, primaryMode: validMode },
      });
    }

    const profileRows = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, userRecord.id))
      .limit(1);

    let profile = profileRows[0];
    if (!profile) {
      const created = await db
        .insert(userProfiles)
        .values({ userId: userRecord.id })
        .returning();
      profile = created[0];
    }

    return { user: userRecord, profile };
  } catch (error) {
    dbError('Failed to initialize or retrieve user profile.', error);
  }
}

export async function updateUserAndProfile(
  userId: string,
  payload: {
    displayName?: string;
    phoneNumber?: string | null;
    primaryMode?: string;
    preferredLanguage?: string;
    themeMode?: string;
    fontScale?: number;
    speechRate?: number;
    speechVolume?: number;
    voiceName?: string;
    alertSensitivity?: string;
    hapticEnabled?: boolean;
    accessibleRoutingOnly?: boolean;
    avoidStairs?: boolean;
    vehicleType?: string;
    shareLocationConsent?: boolean;
    cameraConsent?: boolean;
    notificationsEnabled?: boolean;
    dataRetentionDays?: number;
  },
) {
  try {
    if (
      payload.displayName !== undefined ||
      payload.phoneNumber !== undefined ||
      payload.primaryMode !== undefined
    ) {
      await db
        .update(users)
        .set({
          ...(payload.displayName !== undefined ? { displayName: payload.displayName } : {}),
          ...(payload.phoneNumber !== undefined ? { phoneNumber: payload.phoneNumber } : {}),
          ...(payload.primaryMode !== undefined ? { primaryMode: payload.primaryMode } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
    }

    await db
      .update(userProfiles)
      .set({
        ...(payload.preferredLanguage !== undefined
          ? { preferredLanguage: payload.preferredLanguage }
          : {}),
        ...(payload.themeMode !== undefined ? { themeMode: payload.themeMode } : {}),
        ...(payload.fontScale !== undefined ? { fontScale: payload.fontScale } : {}),
        ...(payload.speechRate !== undefined ? { speechRate: payload.speechRate } : {}),
        ...(payload.speechVolume !== undefined ? { speechVolume: payload.speechVolume } : {}),
        ...(payload.voiceName !== undefined ? { voiceName: payload.voiceName } : {}),
        ...(payload.alertSensitivity !== undefined
          ? { alertSensitivity: payload.alertSensitivity }
          : {}),
        ...(payload.hapticEnabled !== undefined ? { hapticEnabled: payload.hapticEnabled } : {}),
        ...(payload.accessibleRoutingOnly !== undefined
          ? { accessibleRoutingOnly: payload.accessibleRoutingOnly }
          : {}),
        ...(payload.avoidStairs !== undefined ? { avoidStairs: payload.avoidStairs } : {}),
        ...(payload.vehicleType !== undefined ? { vehicleType: payload.vehicleType } : {}),
        ...(payload.shareLocationConsent !== undefined
          ? { shareLocationConsent: payload.shareLocationConsent }
          : {}),
        ...(payload.cameraConsent !== undefined ? { cameraConsent: payload.cameraConsent } : {}),
        ...(payload.notificationsEnabled !== undefined
          ? { notificationsEnabled: payload.notificationsEnabled }
          : {}),
        ...(payload.dataRetentionDays !== undefined
          ? { dataRetentionDays: payload.dataRetentionDays }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(userProfiles.userId, userId));

    const updatedUser = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const updatedProfile = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .limit(1);

    return { user: updatedUser[0], profile: updatedProfile[0] };
  } catch (error) {
    dbError('Failed to update user profile preferences.', error);
  }
}

export async function exportUserData(userId: string) {
  try {
    const [u, p, contacts, dests, sessions, regions, feedback] = await Promise.all([
      db.select().from(users).where(eq(users.id, userId)).limit(1),
      db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1),
      db.select().from(emergencyContacts).where(eq(emergencyContacts.userId, userId)),
      db.select().from(savedDestinations).where(eq(savedDestinations.userId, userId)),
      db
        .select()
        .from(navigationSessions)
        .where(eq(navigationSessions.userId, userId))
        .orderBy(desc(navigationSessions.startedAt))
        .limit(50),
      db.select().from(offlineRegions).where(eq(offlineRegions.userId, userId)),
      db.select().from(userFeedback).where(eq(userFeedback.userId, userId)),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      account: u[0] ?? null,
      preferences: p[0] ?? null,
      emergencyContacts: contacts,
      savedDestinations: dests,
      navigationSessions: sessions,
      offlineRegions: regions,
      feedback,
    };
  } catch (error) {
    dbError('Failed to export user data.', error);
  }
}

export async function deleteUserAccount(userId: string) {
  try {
    await writeAuditLog({
      actorUserId: userId,
      action: 'ACCOUNT_DELETED',
      targetType: 'USER',
      targetId: userId,
    });
    await db.delete(users).where(eq(users.id, userId));
  } catch (error) {
    dbError('Failed to delete account.', error);
  }
}

export async function getContacts(userId: string) {
  try {
    return await db
      .select()
      .from(emergencyContacts)
      .where(eq(emergencyContacts.userId, userId))
      .orderBy(desc(emergencyContacts.isPrimary), desc(emergencyContacts.createdAt));
  } catch (error) {
    dbError('Failed to load emergency contacts.', error);
  }
}

export async function addContact(
  userId: string,
  data: { name: string; phone: string; relationship: string; isPrimary: boolean },
) {
  try {
    const inserted = await db
      .insert(emergencyContacts)
      .values({ userId, ...data })
      .returning();
    return inserted[0];
  } catch (error) {
    dbError('Failed to save emergency contact.', error);
  }
}

export async function deleteContact(userId: string, contactId: string) {
  try {
    await db
      .delete(emergencyContacts)
      .where(and(eq(emergencyContacts.id, contactId), eq(emergencyContacts.userId, userId)));
  } catch (error) {
    dbError('Failed to remove emergency contact.', error);
  }
}

export async function getDestinations(userId: string) {
  try {
    return await db
      .select()
      .from(savedDestinations)
      .where(eq(savedDestinations.userId, userId))
      .orderBy(desc(savedDestinations.createdAt));
  } catch (error) {
    dbError('Failed to load saved destinations.', error);
  }
}

export async function addDestination(
  userId: string,
  data: {
    label: string;
    address: string;
    latitude: number;
    longitude: number;
    category: string;
  },
) {
  try {
    const inserted = await db
      .insert(savedDestinations)
      .values({ userId, ...data })
      .returning();
    return inserted[0];
  } catch (error) {
    dbError('Failed to save destination.', error);
  }
}

export async function deleteDestination(userId: string, destId: string) {
  try {
    await db
      .delete(savedDestinations)
      .where(and(eq(savedDestinations.id, destId), eq(savedDestinations.userId, userId)));
  } catch (error) {
    dbError('Failed to delete saved destination.', error);
  }
}

export async function recordPositionEstimate(data: {
  userId: string;
  sessionId?: string | null;
  source: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  confidence: number;
  uncertaintyNote: string;
  speedMps: number;
  headingDeg: number;
}) {
  try {
    const inserted = await db
      .insert(positionEstimates)
      .values({
        userId: data.userId,
        sessionId: data.sessionId ?? null,
        source: data.source,
        latitude: data.latitude,
        longitude: data.longitude,
        accuracyMeters: data.accuracyMeters,
        confidence: data.confidence,
        uncertaintyNote: data.uncertaintyNote,
        speedMps: data.speedMps,
        headingDeg: data.headingDeg,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    dbError('Failed to record position estimate.', error);
  }
}

export async function getPositionHistory(userId: string, limit = 25) {
  try {
    return await db
      .select()
      .from(positionEstimates)
      .where(eq(positionEstimates.userId, userId))
      .orderBy(desc(positionEstimates.recordedAt))
      .limit(limit);
  } catch (error) {
    dbError('Failed to load positioning history.', error);
  }
}

export async function getCellTowers() {
  try {
    return await db.select().from(cellTowers).orderBy(desc(cellTowers.updatedAt)).limit(50);
  } catch (error) {
    dbError('Failed to load cellular tower references.', error);
  }
}

export async function registerCellTower(data: {
  mcc: number;
  mnc: number;
  lac: number;
  cellId: string;
  radioType: string;
  latitude: number;
  longitude: number;
  rangeMeters: number;
  signalDbm: number;
}) {
  try {
    const rows = await db
      .insert(cellTowers)
      .values(data)
      .onConflictDoUpdate({
        target: [cellTowers.mcc, cellTowers.mnc, cellTowers.lac, cellTowers.cellId],
        set: {
          latitude: data.latitude,
          longitude: data.longitude,
          rangeMeters: data.rangeMeters,
          signalDbm: data.signalDbm,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to register cellular tower reference.', error);
  }
}

export async function getBleBeacons() {
  try {
    return await db.select().from(bleBeacons).orderBy(desc(bleBeacons.createdAt)).limit(100);
  } catch (error) {
    dbError('Failed to load BLE beacons.', error);
  }
}

export async function registerBleBeacon(data: {
  uuid: string;
  major: number;
  minor: number;
  name: string;
  venueType: string;
  floor: string;
  latitude: number;
  longitude: number;
  txPowerDbm: number;
}) {
  try {
    const rows = await db
      .insert(bleBeacons)
      .values(data)
      .onConflictDoUpdate({
        target: [bleBeacons.uuid, bleBeacons.major, bleBeacons.minor],
        set: {
          name: data.name,
          venueType: data.venueType,
          floor: data.floor,
          latitude: data.latitude,
          longitude: data.longitude,
          txPowerDbm: data.txPowerDbm,
          lastMaintenanceAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to register BLE beacon.', error);
  }
}

export async function updateBleBeaconStatus(id: string, status: string) {
  try {
    const rows = await db
      .update(bleBeacons)
      .set({ status, lastMaintenanceAt: new Date() })
      .where(eq(bleBeacons.id, id))
      .returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to update BLE beacon status.', error);
  }
}

export async function createNavigationSession(data: {
  userId: string;
  mode: string;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  destLabel: string;
  isOffline: boolean;
  distanceMeters: number;
  durationSeconds: number;
}) {
  try {
    const rows = await db.insert(navigationSessions).values(data).returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to create navigation session.', error);
  }
}

export async function updateNavigationSessionStatus(
  userId: string,
  sessionId: string,
  status: 'COMPLETED' | 'CANCELLED',
) {
  try {
    const rows = await db
      .update(navigationSessions)
      .set({ status, endedAt: new Date() })
      .where(and(eq(navigationSessions.id, sessionId), eq(navigationSessions.userId, userId)))
      .returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to update navigation session.', error);
  }
}

export async function getUserNavigationSessions(userId: string) {
  try {
    return await db
      .select()
      .from(navigationSessions)
      .where(eq(navigationSessions.userId, userId))
      .orderBy(desc(navigationSessions.startedAt))
      .limit(20);
  } catch (error) {
    dbError('Failed to load navigation history.', error);
  }
}

export async function getOfflineRegions(userId: string) {
  try {
    return await db
      .select()
      .from(offlineRegions)
      .where(eq(offlineRegions.userId, userId))
      .orderBy(desc(offlineRegions.downloadedAt));
  } catch (error) {
    dbError('Failed to load offline map regions.', error);
  }
}

export async function upsertOfflineRegion(
  userId: string,
  data: {
    regionKey: string;
    name: string;
    minLat: number;
    minLng: number;
    maxLat: number;
    maxLng: number;
    sizeMb: number;
    roadSegmentsCount: number;
    landmarksCount: number;
  },
) {
  try {
    const rows = await db
      .insert(offlineRegions)
      .values({ userId, ...data })
      .onConflictDoUpdate({
        target: [offlineRegions.userId, offlineRegions.regionKey],
        set: {
          sizeMb: data.sizeMb,
          roadSegmentsCount: data.roadSegmentsCount,
          landmarksCount: data.landmarksCount,
          lastSyncedAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    dbError('Failed to save offline region metadata.', error);
  }
}

export async function deleteOfflineRegion(userId: string, regionId: string) {
  try {
    await db
      .delete(offlineRegions)
      .where(and(eq(offlineRegions.id, regionId), eq(offlineRegions.userId, userId)));
  } catch (error) {
    dbError('Failed to remove offline region.', error);
  }
}

export async function getActiveRoadReports() {
  try {
    return await db
      .select()
      .from(roadReports)
      .where(gt(roadReports.expiresAt, new Date()))
      .orderBy(desc(roadReports.createdAt))
      .limit(100);
  } catch (error) {
    dbError('Failed to load active community road reports.', error);
  }
}

export async function createRoadReportWithDuplicateCheck(
  userId: string,
  data: {
    category: string;
    description: string;
    latitude: number;
    longitude: number;
    ttlHours?: number;
  },
) {
  try {
    // Duplicate proximity guard: if an active report of the same category is within 60m, upvote it instead of duplicating
    const recentSameCat = await db
      .select()
      .from(roadReports)
      .where(
        and(eq(roadReports.category, data.category), gt(roadReports.expiresAt, new Date())),
      );

    for (const existing of recentSameCat) {
      const dist = haversineDistanceMeters(
        existing.latitude,
        existing.longitude,
        data.latitude,
        data.longitude,
      );
      if (dist <= 60) {
        const updated = await db
          .update(roadReports)
          .set({
            upvotes: existing.upvotes + 1,
            verificationStatus:
              existing.upvotes + 1 >= 3 && existing.verificationStatus === 'UNVERIFIED'
                ? 'COMMUNITY_CONFIRMED'
                : existing.verificationStatus,
          })
          .where(eq(roadReports.id, existing.id))
          .returning();
        return { report: updated[0], mergedDuplicate: true };
      }
    }

    const ttlMs = (data.ttlHours ?? 24) * 3600 * 1000;
    const inserted = await db
      .insert(roadReports)
      .values({
        userId,
        category: data.category,
        description: data.description,
        latitude: data.latitude,
        longitude: data.longitude,
        verificationStatus: 'UNVERIFIED',
        expiresAt: new Date(Date.now() + ttlMs),
      })
      .returning();

    return { report: inserted[0], mergedDuplicate: false };
  } catch (error) {
    dbError('Failed to submit community road report.', error);
  }
}

export async function voteRoadReport(reportId: string, direction: 'UP' | 'DOWN') {
  try {
    const existing = await db
      .select()
      .from(roadReports)
      .where(eq(roadReports.id, reportId))
      .limit(1);
    if (!existing[0]) return null;

    const nextUp = direction === 'UP' ? existing[0].upvotes + 1 : existing[0].upvotes;
    const nextDown = direction === 'DOWN' ? existing[0].downvotes + 1 : existing[0].downvotes;
    let nextStatus = existing[0].verificationStatus;
    if (nextUp >= 3 && nextStatus === 'UNVERIFIED') {
      nextStatus = 'COMMUNITY_CONFIRMED';
    } else if (nextDown >= 4) {
      nextStatus = 'RESOLVED';
    }

    const updated = await db
      .update(roadReports)
      .set({
        upvotes: nextUp,
        downvotes: nextDown,
        verificationStatus: nextStatus,
      })
      .where(eq(roadReports.id, reportId))
      .returning();

    return updated[0];
  } catch (error) {
    dbError('Failed to vote on road report.', error);
  }
}

export async function logEmergencyAlert(data: {
  userId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  positioningSource: string;
  note: string;
}) {
  try {
    const rows = await db
      .insert(emergencyAlerts)
      .values({
        ...data,
        status: 'DISPATCHED',
      })
      .returning();
    await writeAuditLog({
      actorUserId: data.userId,
      action: 'EMERGENCY_SOS_TRIGGERED',
      targetType: 'EMERGENCY_ALERT',
      targetId: rows[0].id,
      details: { source: data.positioningSource, accuracyMeters: data.accuracyMeters },
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to record emergency SOS alert.', error);
  }
}

export async function getEmergencyHistory(userId: string) {
  try {
    return await db
      .select()
      .from(emergencyAlerts)
      .where(eq(emergencyAlerts.userId, userId))
      .orderBy(desc(emergencyAlerts.createdAt))
      .limit(15);
  } catch (error) {
    dbError('Failed to fetch emergency alert history.', error);
  }
}

export async function logVisionEvents(
  userId: string,
  events: Array<{
    sessionId?: string | null;
    mode: string;
    objectClass: string;
    riskLevel: string;
    confidence: number;
    relativeDirection: string;
    estimatedDistanceMeters?: number | null;
    inferenceSource: string;
    latencyMs: number;
  }>,
) {
  try {
    if (events.length === 0) return [];
    return await db
      .insert(visionEvents)
      .values(
        events.map((e) => ({
          userId,
          sessionId: e.sessionId ?? null,
          mode: e.mode,
          objectClass: e.objectClass,
          riskLevel: e.riskLevel,
          confidence: e.confidence,
          relativeDirection: e.relativeDirection,
          estimatedDistanceMeters: e.estimatedDistanceMeters ?? null,
          inferenceSource: e.inferenceSource,
          latencyMs: e.latencyMs,
        })),
      )
      .returning();
  } catch (error) {
    dbError('Failed to log vision detection telemetry.', error);
  }
}

export async function getVisionHistory(userId: string) {
  try {
    return await db
      .select()
      .from(visionEvents)
      .where(eq(visionEvents.userId, userId))
      .orderBy(desc(visionEvents.createdAt))
      .limit(30);
  } catch (error) {
    dbError('Failed to load vision event history.', error);
  }
}

export async function submitUserFeedback(
  userId: string,
  data: {
    type: string;
    category: string;
    title: string;
    details: string;
    severity: string;
    deviceInfo: Record<string, unknown>;
  },
) {
  try {
    const rows = await db
      .insert(userFeedback)
      .values({ userId, ...data })
      .returning();

    // Upsert device compatibility record if provided
    if (typeof data.deviceInfo['platform'] === 'string') {
      await db.insert(deviceRecords).values({
        userId,
        platform: String(data.deviceInfo['platform']),
        osVersion: String(data.deviceInfo['osVersion'] ?? 'Web/Unknown'),
        appVersion: String(data.deviceInfo['appVersion'] ?? '1.0.0-beta'),
        hasGnss: Boolean(data.deviceInfo['hasGnss'] ?? true),
        hasBle: Boolean(data.deviceInfo['hasBle'] ?? false),
        hasCamera: Boolean(data.deviceInfo['hasCamera'] ?? true),
        hasAccelerometer: Boolean(data.deviceInfo['hasAccelerometer'] ?? false),
      });
    }

    return rows[0];
  } catch (error) {
    dbError('Failed to submit feedback report.', error);
  }
}

export async function getUserFeedbackList(userId: string) {
  try {
    return await db
      .select()
      .from(userFeedback)
      .where(eq(userFeedback.userId, userId))
      .orderBy(desc(userFeedback.createdAt))
      .limit(20);
  } catch (error) {
    dbError('Failed to load user feedback.', error);
  }
}

export async function getActiveFeatureFlags() {
  try {
    return await db.select().from(featureFlags).orderBy(featureFlags.key);
  } catch (error) {
    dbError('Failed to load feature flags.', error);
  }
}

// ==========================================
// ADMIN & TESTING DASHBOARD QUERIES (RBAC)
// ==========================================

export async function getAdminOverviewStats() {
  try {
    const [
      totalUsersRes,
      activeUsersRes,
      modeBreakdown,
      positioningBreakdown,
      offlineNavRes,
      openReportsRes,
      crashFeedbackRes,
      totalSessionsRes,
      avgVisionLatencyRes,
    ] = await Promise.all([
      db.select({ c: count() }).from(users),
      db.select({ c: count() }).from(users).where(eq(users.accountStatus, 'ACTIVE')),
      db
        .select({ mode: users.primaryMode, count: count() })
        .from(users)
        .groupBy(users.primaryMode),
      db
        .select({
          source: positionEstimates.source,
          count: count(),
          avgAccuracy: sql<number>`ROUND(AVG(${positionEstimates.accuracyMeters})::numeric, 1)`,
        })
        .from(positionEstimates)
        .groupBy(positionEstimates.source),
      db
        .select({ isOffline: navigationSessions.isOffline, count: count() })
        .from(navigationSessions)
        .groupBy(navigationSessions.isOffline),
      db.select({ c: count() }).from(roadReports).where(gt(roadReports.expiresAt, new Date())),
      db
        .select({ type: userFeedback.type, count: count() })
        .from(userFeedback)
        .groupBy(userFeedback.type),
      db.select({ c: count() }).from(navigationSessions),
      db
        .select({
          avgLatency: sql<number>`COALESCE(ROUND(AVG(${visionEvents.latencyMs})::numeric, 0), 0)`,
          totalDetections: count(),
        })
        .from(visionEvents),
    ]);

    return {
      totalUsers: totalUsersRes[0]?.c ?? 0,
      activeUsers: activeUsersRes[0]?.c ?? 0,
      totalNavigationSessions: totalSessionsRes[0]?.c ?? 0,
      activeRoadReports: openReportsRes[0]?.c ?? 0,
      modeBreakdown,
      positioningBreakdown,
      offlineUsageBreakdown: offlineNavRes,
      feedbackBreakdown: crashFeedbackRes,
      visionStats: avgVisionLatencyRes[0] ?? { avgLatency: 0, totalDetections: 0 },
    };
  } catch (error) {
    dbError('Failed to aggregate admin analytics.', error);
  }
}

export async function getAdminUsersList() {
  try {
    return await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        accountStatus: users.accountStatus,
        primaryMode: users.primaryMode,
        testingParticipation: users.testingParticipation,
        testerGroupId: users.testerGroupId,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(100);
  } catch (error) {
    dbError('Failed to load users list.', error);
  }
}

export async function updateAdminUser(
  actorUserId: string,
  targetUserId: string,
  updates: {
    role?: string;
    accountStatus?: string;
    testerGroupId?: string | null;
    testingParticipation?: boolean;
  },
) {
  try {
    const rows = await db
      .update(users)
      .set({
        ...(updates.role !== undefined ? { role: updates.role } : {}),
        ...(updates.accountStatus !== undefined ? { accountStatus: updates.accountStatus } : {}),
        ...(updates.testerGroupId !== undefined ? { testerGroupId: updates.testerGroupId } : {}),
        ...(updates.testingParticipation !== undefined
          ? { testingParticipation: updates.testingParticipation }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetUserId))
      .returning();

    await writeAuditLog({
      actorUserId,
      action: 'ADMIN_USER_UPDATED',
      targetType: 'USER',
      targetId: targetUserId,
      details: updates,
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to update user account.', error);
  }
}

export async function getTesterGroups() {
  try {
    return await db.select().from(testerGroups).orderBy(desc(testerGroups.createdAt));
  } catch (error) {
    dbError('Failed to load tester groups.', error);
  }
}

export async function createTesterGroup(
  actorUserId: string,
  data: { name: string; description: string; targetMode: string },
) {
  try {
    const rows = await db.insert(testerGroups).values(data).returning();
    await writeAuditLog({
      actorUserId,
      action: 'TESTER_GROUP_CREATED',
      targetType: 'TESTER_GROUP',
      targetId: rows[0].id,
      details: data,
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to create tester group.', error);
  }
}

export async function toggleFeatureFlag(
  actorUserId: string,
  flagId: string,
  enabled: boolean,
  rolloutPercentage?: number,
) {
  try {
    const rows = await db
      .update(featureFlags)
      .set({
        enabled,
        ...(rolloutPercentage !== undefined ? { rolloutPercentage } : {}),
        updatedAt: new Date(),
      })
      .where(eq(featureFlags.id, flagId))
      .returning();

    await writeAuditLog({
      actorUserId,
      action: 'FEATURE_FLAG_UPDATED',
      targetType: 'FEATURE_FLAG',
      targetId: flagId,
      details: { enabled, rolloutPercentage },
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to update feature flag.', error);
  }
}

export async function moderateRoadReport(
  actorUserId: string,
  reportId: string,
  verificationStatus: string,
) {
  try {
    const rows = await db
      .update(roadReports)
      .set({ verificationStatus })
      .where(eq(roadReports.id, reportId))
      .returning();
    await writeAuditLog({
      actorUserId,
      action: 'ROAD_REPORT_MODERATED',
      targetType: 'ROAD_REPORT',
      targetId: reportId,
      details: { verificationStatus },
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to moderate road report.', error);
  }
}

export async function getAdminFeedbackList() {
  try {
    return await db
      .select({
        id: userFeedback.id,
        type: userFeedback.type,
        category: userFeedback.category,
        title: userFeedback.title,
        details: userFeedback.details,
        severity: userFeedback.severity,
        status: userFeedback.status,
        deviceInfo: userFeedback.deviceInfo,
        createdAt: userFeedback.createdAt,
      })
      .from(userFeedback)
      .orderBy(desc(userFeedback.createdAt))
      .limit(100);
  } catch (error) {
    dbError('Failed to load admin feedback queue.', error);
  }
}

export async function updateFeedbackStatus(actorUserId: string, feedbackId: string, status: string) {
  try {
    const rows = await db
      .update(userFeedback)
      .set({ status })
      .where(eq(userFeedback.id, feedbackId))
      .returning();
    await writeAuditLog({
      actorUserId,
      action: 'FEEDBACK_STATUS_UPDATED',
      targetType: 'USER_FEEDBACK',
      targetId: feedbackId,
      details: { status },
    });
    return rows[0];
  } catch (error) {
    dbError('Failed to update feedback status.', error);
  }
}

export async function getAdminAuditLogs() {
  try {
    return await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(60);
  } catch (error) {
    dbError('Failed to load audit logs.', error);
  }
}

export async function getDeviceCompatibilitySummary() {
  try {
    return await db.select().from(deviceRecords).orderBy(desc(deviceRecords.lastSeenAt)).limit(50);
  } catch (error) {
    dbError('Failed to load device compatibility records.', error);
  }
}
