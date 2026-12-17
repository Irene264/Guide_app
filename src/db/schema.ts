import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull().default('NAVIA Traveler'),
    phoneNumber: text('phone_number'),
    phoneVerified: boolean('phone_verified').notNull().default(false),
    role: text('role').notNull().default('USER'), // SUPER_ADMIN | ADMIN | TEST_MANAGER | SUPPORT_AGENT | USER
    accountStatus: text('account_status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | PENDING
    primaryMode: text('primary_mode').notNull().default('PEDESTRIAN'), // BLIND | DRIVER | PEDESTRIAN
    testingParticipation: boolean('testing_participation').notNull().default(true),
    testerGroupId: uuid('tester_group_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_email').on(table.email),
    index('idx_users_role').on(table.role),
  ],
);

export const userProfiles = pgTable('user_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  preferredLanguage: text('preferred_language').notNull().default('en-US'),
  themeMode: text('theme_mode').notNull().default('light'), // light | dark | high-contrast
  fontScale: doublePrecision('font_scale').notNull().default(1.0),
  speechRate: doublePrecision('speech_rate').notNull().default(1.0),
  speechVolume: doublePrecision('speech_volume').notNull().default(1.0),
  voiceName: text('voice_name').notNull().default('default'),
  alertSensitivity: text('alert_sensitivity').notNull().default('medium'), // low | medium | high
  hapticEnabled: boolean('haptic_enabled').notNull().default(true),
  accessibleRoutingOnly: boolean('accessible_routing_only').notNull().default(false),
  avoidStairs: boolean('avoid_stairs').notNull().default(false),
  vehicleType: text('vehicle_type').notNull().default('sedan'), // sedan | ev | motorcycle | van
  shareLocationConsent: boolean('share_location_consent').notNull().default(false),
  cameraConsent: boolean('camera_consent').notNull().default(false),
  notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
  dataRetentionDays: integer('data_retention_days').notNull().default(30),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const emergencyContacts = pgTable(
  'emergency_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    relationship: text('relationship').notNull().default('Trusted Contact'),
    isPrimary: boolean('is_primary').notNull().default(false),
    notifyOnSos: boolean('notify_on_sos').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_emergency_contacts_user').on(table.userId)],
);

export const savedDestinations = pgTable(
  'saved_destinations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(),
    address: text('address').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    category: text('category').notNull().default('SAVED'), // HOME | WORK | HOSPITAL | TRANSIT | SAVED
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_saved_destinations_user').on(table.userId)],
);

export const navigationSessions = pgTable(
  'navigation_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    mode: text('mode').notNull(), // BLIND | DRIVER | PEDESTRIAN
    originLat: doublePrecision('origin_lat').notNull(),
    originLng: doublePrecision('origin_lng').notNull(),
    destLat: doublePrecision('dest_lat').notNull(),
    destLng: doublePrecision('dest_lng').notNull(),
    destLabel: text('dest_label').notNull(),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | COMPLETED | CANCELLED
    isOffline: boolean('is_offline').notNull().default(false),
    distanceMeters: doublePrecision('distance_meters').notNull().default(0),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
  },
  (table) => [
    index('idx_nav_sessions_user').on(table.userId),
    index('idx_nav_sessions_status').on(table.status),
  ],
);

export const positionEstimates = pgTable(
  'position_estimates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sessionId: uuid('session_id').references(() => navigationSessions.id, { onDelete: 'set null' }),
    source: text('source').notNull(), // GNSS | CELLULAR | BLE | WIFI | DEAD_RECKONING | HYBRID
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    accuracyMeters: doublePrecision('accuracy_meters').notNull(),
    confidence: doublePrecision('confidence').notNull(), // 0.0 - 1.0
    uncertaintyNote: text('uncertainty_note').notNull(),
    speedMps: doublePrecision('speed_mps').notNull().default(0),
    headingDeg: doublePrecision('heading_deg').notNull().default(0),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_pos_estimates_user_time').on(table.userId, table.recordedAt),
    index('idx_pos_estimates_source').on(table.source),
  ],
);

export const cellTowers = pgTable(
  'cell_towers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    mcc: integer('mcc').notNull(),
    mnc: integer('mnc').notNull(),
    lac: integer('lac').notNull(),
    cellId: text('cell_id').notNull(),
    radioType: text('radio_type').notNull().default('LTE'), // LTE | 5G_NR | UMTS | GSM
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    rangeMeters: integer('range_meters').notNull().default(850),
    signalDbm: integer('signal_dbm').notNull().default(-85),
    source: text('source').notNull().default('NAVIA_CELL_REF'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idx_cell_tower_unique').on(table.mcc, table.mnc, table.lac, table.cellId),
  ],
);

export const bleBeacons = pgTable(
  'ble_beacons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uuid: text('uuid').notNull(),
    major: integer('major').notNull(),
    minor: integer('minor').notNull(),
    name: text('name').notNull(),
    venueType: text('venue_type').notNull(), // HOSPITAL | TRANSIT | MALL | SCHOOL | PUBLIC_BUILDING | CROSSING
    floor: text('floor').notNull().default('Ground'),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    txPowerDbm: integer('tx_power_dbm').notNull().default(-59),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | MAINTENANCE | OFFLINE
    lastMaintenanceAt: timestamp('last_maintenance_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idx_ble_beacon_ident').on(table.uuid, table.major, table.minor),
    index('idx_ble_beacon_coords').on(table.latitude, table.longitude),
  ],
);

export const offlineRegions = pgTable(
  'offline_regions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    regionKey: text('region_key').notNull(),
    name: text('name').notNull(),
    minLat: doublePrecision('min_lat').notNull(),
    minLng: doublePrecision('min_lng').notNull(),
    maxLat: doublePrecision('max_lat').notNull(),
    maxLng: doublePrecision('max_lng').notNull(),
    sizeMb: doublePrecision('size_mb').notNull(),
    roadSegmentsCount: integer('road_segments_count').notNull(),
    landmarksCount: integer('landmarks_count').notNull(),
    version: text('version').notNull().default('2026.12'),
    downloadedAt: timestamp('downloaded_at').defaultNow().notNull(),
    lastSyncedAt: timestamp('last_synced_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('idx_offline_region_user_key').on(table.userId, table.regionKey)],
);

export const roadReports = pgTable(
  'road_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(), // POTHOLE | BLOCKED_ROAD | CONSTRUCTION | FLOODED | DANGEROUS_CROSSING | BROKEN_SIDEWALK | ACCIDENT | OBSTACLE | TRAFFIC
    description: text('description').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    verificationStatus: text('verification_status').notNull().default('UNVERIFIED'), // UNVERIFIED | COMMUNITY_CONFIRMED | ADMIN_VERIFIED | RESOLVED
    upvotes: integer('upvotes').notNull().default(1),
    downvotes: integer('downvotes').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_road_reports_coords').on(table.latitude, table.longitude),
    index('idx_road_reports_status').on(table.verificationStatus),
  ],
);

export const visionEvents = pgTable(
  'vision_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sessionId: uuid('session_id').references(() => navigationSessions.id, { onDelete: 'set null' }),
    mode: text('mode').notNull(),
    objectClass: text('object_class').notNull(),
    riskLevel: text('risk_level').notNull(), // HIGH | MEDIUM | LOW
    confidence: doublePrecision('confidence').notNull(),
    relativeDirection: text('relative_direction').notNull(), // AHEAD | LEFT | RIGHT
    estimatedDistanceMeters: doublePrecision('estimated_distance_meters'),
    inferenceSource: text('inference_source').notNull(), // GEMINI_VISION | ON_DEVICE_DETECTOR
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_vision_events_user_time').on(table.userId, table.createdAt)],
);

export const emergencyAlerts = pgTable(
  'emergency_alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    accuracyMeters: doublePrecision('accuracy_meters').notNull(),
    positioningSource: text('positioning_source').notNull(),
    status: text('status').notNull().default('DISPATCHED'), // DISPATCHED | QUEUED_OFFLINE | RESOLVED
    note: text('note').notNull().default('Emergency SOS activated'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_emergency_alerts_user').on(table.userId)],
);

export const testerGroups = pgTable('tester_groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').notNull(),
  targetMode: text('target_mode').notNull().default('ALL'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const featureFlags = pgTable('feature_flags', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  rolloutPercentage: integer('rollout_percentage').notNull().default(100),
  targetGroupId: uuid('target_group_id').references(() => testerGroups.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userFeedback = pgTable(
  'user_feedback',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('FEEDBACK'), // FEEDBACK | BUG | CRASH
    category: text('category').notNull().default('GENERAL'),
    title: text('title').notNull(),
    details: text('details').notNull(),
    deviceInfo: jsonb('device_info').$type<Record<string, unknown>>().notNull().default({}),
    severity: text('severity').notNull().default('MEDIUM'), // LOW | MEDIUM | HIGH | CRITICAL
    status: text('status').notNull().default('OPEN'), // OPEN | TRIAGED | RESOLVED
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_user_feedback_status').on(table.status)],
);

export const deviceRecords = pgTable(
  'device_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    platform: text('platform').notNull(),
    osVersion: text('os_version').notNull(),
    appVersion: text('app_version').notNull().default('1.0.0-beta'),
    hasGnss: boolean('has_gnss').notNull().default(true),
    hasBle: boolean('has_ble').notNull().default(true),
    hasCamera: boolean('has_camera').notNull().default(true),
    hasAccelerometer: boolean('has_accelerometer').notNull().default(true),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  },
  (table) => [index('idx_device_records_user').on(table.userId)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address').notNull().default('unknown'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_audit_logs_time').on(table.createdAt)],
);
