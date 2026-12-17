export type NavigationMode = 'BLIND' | 'DRIVER' | 'PEDESTRIAN';
export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'TEST_MANAGER' | 'SUPPORT_AGENT' | 'USER';
export type ThemeMode = 'light' | 'dark' | 'high-contrast';
export type AlertSensitivity = 'low' | 'medium' | 'high';
export type PositioningSource =
  | 'GNSS'
  | 'CELLULAR'
  | 'BLE'
  | 'WIFI'
  | 'DEAD_RECKONING'
  | 'HYBRID';

export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type RelativeDirection = 'LEFT' | 'AHEAD' | 'RIGHT';

export interface GnssSample {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number;
  headingDeg?: number;
  timestampMs: number;
}

export interface CellMeasurement {
  mcc: number;
  mnc: number;
  lac: number;
  cellId: string;
  signalDbm: number;
  radioType?: string;
  latitude?: number;
  longitude?: number;
  rangeMeters?: number;
}

export interface BleBeaconReading {
  id?: string;
  uuid: string;
  major: number;
  minor: number;
  name?: string;
  rssi: number;
  txPowerDbm: number;
  latitude: number;
  longitude: number;
  venueType?: string;
  floor?: string;
}

export interface WifiApReading {
  bssidHash: string;
  rssi: number;
  latitude: number;
  longitude: number;
}

export interface DeadReckoningDelta {
  stepCountDelta: number;
  stepLengthMeters: number;
  headingDeg: number;
  elapsedSeconds: number;
}

export interface HybridPositionResult {
  latitude: number;
  longitude: number;
  source: PositioningSource;
  accuracyMeters: number;
  confidence: number; // 0..1
  uncertaintyNote: string;
  isApproximate: boolean;
  jumpDetected: boolean;
  speedMps: number;
  headingDeg: number;
  contributingSources: PositioningSource[];
  timestampIso: string;
}

export interface DetectedSceneObject {
  trackingId: string;
  label: string;
  category: 'PERSON' | 'VEHICLE' | 'INFRASTRUCTURE' | 'HAZARD' | 'ENVIRONMENT';
  confidence: number;
  relativeDirection: RelativeDirection;
  movementTrend: 'APPROACHING' | 'MOVING_AWAY' | 'CROSSING' | 'STATIONARY' | 'UNKNOWN';
  estimatedDistanceMeters: number | null;
  distanceMethod: 'UNAVAILABLE_MONOCULAR' | 'DEPTH_SENSOR' | 'CALIBRATED_REFERENCE';
  bbox: {
    x: number; // normalized 0..1
    y: number; // normalized 0..1
    width: number;
    height: number;
  };
}

export interface PrioritizedVisionAlert {
  trackingId: string;
  objectClass: string;
  category: DetectedSceneObject['category'];
  riskLevel: RiskLevel;
  confidence: number;
  relativeDirection: RelativeDirection;
  movementTrend: DetectedSceneObject['movementTrend'];
  estimatedDistanceMeters: number | null;
  announcement: string;
  hapticPattern: 'URGENT_PULSE' | 'DIRECTIONAL_LEFT' | 'DIRECTIONAL_RIGHT' | 'CAUTION_TAP' | 'NONE';
  shouldSpeak: boolean;
}

export interface RouteStep {
  instruction: string;
  streetName: string;
  distanceMeters: number;
  durationSeconds: number;
  maneuverType: string;
  coordinates: [number, number]; // [lat, lng]
  landmarkHint?: string;
  crossingWarning?: string;
}

export interface ComputedRoute {
  mode: NavigationMode;
  isOfflineFallback: boolean;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  coordinates: [number, number][];
  steps: RouteStep[];
  warnings: string[];
  attribution: string;
}
