import type {
  BleBeaconReading,
  CellMeasurement,
  DeadReckoningDelta,
  GnssSample,
  HybridPositionResult,
  PositioningSource,
  WifiApReading,
} from './navia-types.ts';

const EARTH_RADIUS_M = 6371000;

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateBleDistanceMeters(rssi: number, txPowerDbm = -59, pathLossExponent = 2.4): number {
  const clampedRssi = Math.max(-105, Math.min(-25, rssi));
  const ratio = (txPowerDbm - clampedRssi) / (10 * pathLossExponent);
  const dist = Math.pow(10, ratio);
  return Math.max(0.5, Math.min(45, Number(dist.toFixed(1))));
}

export function projectDeadReckoning(
  anchorLat: number,
  anchorLng: number,
  delta: DeadReckoningDelta,
): { latitude: number; longitude: number; traveledMeters: number } {
  const traveledMeters = Math.max(0, delta.stepCountDelta * delta.stepLengthMeters);
  const radHeading = (delta.headingDeg * Math.PI) / 180;
  const dNorth = traveledMeters * Math.cos(radHeading);
  const dEast = traveledMeters * Math.sin(radHeading);

  const newLat = anchorLat + (dNorth / EARTH_RADIUS_M) * (180 / Math.PI);
  const newLng =
    anchorLng +
    (dEast / (EARTH_RADIUS_M * Math.cos((anchorLat * Math.PI) / 180))) * (180 / Math.PI);

  return {
    latitude: newLat,
    longitude: newLng,
    traveledMeters,
  };
}

export interface HybridFusionInput {
  gnss?: GnssSample | null;
  cells?: CellMeasurement[];
  beacons?: BleBeaconReading[];
  wifiAps?: WifiApReading[];
  deadReckoning?: DeadReckoningDelta | null;
  previousEstimate?: HybridPositionResult | null;
  maxReasonableSpeedMps?: number;
}

/**
 * Evaluates all available positioning sources and strictly guards against
 * presenting approximate estimates (cellular/dead reckoning) as exact GNSS.
 */
export function computeHybridPosition(input: HybridFusionInput): HybridPositionResult | null {
  const nowIso = new Date().toISOString();
  const candidates: Array<{
    source: PositioningSource;
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    confidence: number;
    speedMps: number;
    headingDeg: number;
    note: string;
  }> = [];

  // 1. GNSS evaluation
  if (input.gnss && Number.isFinite(input.gnss.latitude) && Number.isFinite(input.gnss.longitude)) {
    const acc = Math.max(3, input.gnss.accuracyMeters || 15);
    const freshnessSec = Math.max(0, (Date.now() - input.gnss.timestampMs) / 1000);
    if (freshnessSec <= 45) {
      const conf = Math.max(0.25, Math.min(0.96, 1 - acc / 120 - freshnessSec / 180));
      candidates.push({
        source: 'GNSS',
        latitude: input.gnss.latitude,
        longitude: input.gnss.longitude,
        accuracyMeters: Number(acc.toFixed(1)),
        confidence: Number(conf.toFixed(2)),
        speedMps: input.gnss.speedMps ?? 0,
        headingDeg: input.gnss.headingDeg ?? 0,
        note:
          acc <= 15
            ? 'Satellite GNSS lock within normal outdoor tolerance.'
            : 'Weak GNSS reception; accuracy radius is degraded.',
      });
    }
  }

  // 2. Registered BLE Beacon evaluation (indoor / transit / hospital landmarks)
  const validBeacons = (input.beacons ?? []).filter(
    (b) => Number.isFinite(b.latitude) && Number.isFinite(b.longitude) && b.rssi > -100,
  );
  if (validBeacons.length > 0) {
    let sumWeight = 0;
    let weightedLat = 0;
    let weightedLng = 0;
    let minEstDist = Infinity;

    for (const beacon of validBeacons) {
      const d = estimateBleDistanceMeters(beacon.rssi, beacon.txPowerDbm);
      minEstDist = Math.min(minEstDist, d);
      const weight = 1 / Math.max(0.5, d * d);
      sumWeight += weight;
      weightedLat += beacon.latitude * weight;
      weightedLng += beacon.longitude * weight;
    }

    const bleAccuracy = Math.max(2.5, Number((minEstDist + 2.5).toFixed(1)));
    const bleConfidence = Math.max(0.4, Math.min(0.88, 0.9 - minEstDist * 0.025));
    candidates.push({
      source: 'BLE',
      latitude: weightedLat / sumWeight,
      longitude: weightedLng / sumWeight,
      accuracyMeters: bleAccuracy,
      confidence: Number(bleConfidence.toFixed(2)),
      speedMps: 0,
      headingDeg: input.deadReckoning?.headingDeg ?? 0,
      note: `Estimated from ${validBeacons.length} registered BLE beacon(s). Proximity is approximate.`,
    });
  }

  // 3. Authorized Wi-Fi Access Point reference weighting
  const validWifi = (input.wifiAps ?? []).filter(
    (ap) => Number.isFinite(ap.latitude) && Number.isFinite(ap.longitude) && ap.rssi > -95,
  );
  if (validWifi.length > 0) {
    let sumWeight = 0;
    let wLat = 0;
    let wLng = 0;
    for (const ap of validWifi) {
      const weight = Math.pow(10, (ap.rssi + 95) / 20);
      sumWeight += weight;
      wLat += ap.latitude * weight;
      wLng += ap.longitude * weight;
    }
    candidates.push({
      source: 'WIFI',
      latitude: wLat / sumWeight,
      longitude: wLng / sumWeight,
      accuracyMeters: validWifi.length >= 3 ? 28 : 55,
      confidence: validWifi.length >= 3 ? 0.65 : 0.45,
      speedMps: 0,
      headingDeg: input.deadReckoning?.headingDeg ?? 0,
      note: `Estimated from ${validWifi.length} known Wi-Fi access point reference(s).`,
    });
  }

  // 4. Cellular Tower Reference Positioning (approximate only!)
  const validCells = (input.cells ?? []).filter(
    (c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude),
  );
  if (validCells.length > 0) {
    let sumWeight = 0;
    let cLat = 0;
    let cLng = 0;
    let minRange = Infinity;

    for (const cell of validCells) {
      const range = Math.max(180, cell.rangeMeters ?? 850);
      minRange = Math.min(minRange, range);
      const signalFactor = Math.max(0.1, (cell.signalDbm + 125) / 60);
      const weight = signalFactor / (range / 500);
      sumWeight += weight;
      cLat += (cell.latitude as number) * weight;
      cLng += (cell.longitude as number) * weight;
    }

    const cellAccuracy = Math.max(200, Math.round(minRange * (validCells.length > 1 ? 0.72 : 1.0)));
    const cellConfidence = validCells.length >= 3 ? 0.42 : validCells.length === 2 ? 0.32 : 0.22;

    candidates.push({
      source: 'CELLULAR',
      latitude: cLat / sumWeight,
      longitude: cLng / sumWeight,
      accuracyMeters: cellAccuracy,
      confidence: cellConfidence,
      speedMps: 0,
      headingDeg: input.deadReckoning?.headingDeg ?? 0,
      note: `Approximate cellular area estimate (${validCells.length} tower(s)). Cannot determine exact street or sidewalk.`,
    });
  }

  // 5. Dead reckoning fallback if previous estimate exists and external sources unavailable or degraded
  if (input.previousEstimate && input.deadReckoning && input.deadReckoning.stepCountDelta > 0) {
    const projected = projectDeadReckoning(
      input.previousEstimate.latitude,
      input.previousEstimate.longitude,
      input.deadReckoning,
    );
    const driftPenalty = Math.max(6, projected.traveledMeters * 0.22);
    const drAccuracy = Number((input.previousEstimate.accuracyMeters + driftPenalty).toFixed(1));
    const drConfidence = Math.max(0.12, Number((input.previousEstimate.confidence * 0.82).toFixed(2)));
    const drSpeed =
      input.deadReckoning.elapsedSeconds > 0
        ? Number((projected.traveledMeters / input.deadReckoning.elapsedSeconds).toFixed(2))
        : 0;

    candidates.push({
      source: 'DEAD_RECKONING',
      latitude: projected.latitude,
      longitude: projected.longitude,
      accuracyMeters: drAccuracy,
      confidence: drConfidence,
      speedMps: drSpeed,
      headingDeg: input.deadReckoning.headingDeg,
      note: 'Temporary motion-sensor dead reckoning estimate; cumulative drift increases until GNSS or BLE re-acquires.',
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  // Select best primary source or fuse compatible high-accuracy sources
  candidates.sort((a, b) => a.accuracyMeters - b.accuracyMeters);
  const best = candidates[0];
  const contributingSources = candidates.map((c) => c.source);

  let finalLat = best.latitude;
  let finalLng = best.longitude;
  let finalAcc = best.accuracyMeters;
  let finalConf = best.confidence;
  let finalSource: PositioningSource = best.source;
  let note = best.note;

  // Fuse GNSS + BLE/Wi-Fi if both are within reasonable proximity (< 60m)
  const secondary = candidates[1];
  if (
    secondary &&
    best.accuracyMeters <= 35 &&
    secondary.accuracyMeters <= 40 &&
    haversineDistanceMeters(best.latitude, best.longitude, secondary.latitude, secondary.longitude) <= 60
  ) {
    const w1 = 1 / (best.accuracyMeters * best.accuracyMeters);
    const w2 = 1 / (secondary.accuracyMeters * secondary.accuracyMeters);
    finalLat = (best.latitude * w1 + secondary.latitude * w2) / (w1 + w2);
    finalLng = (best.longitude * w1 + secondary.longitude * w2) / (w1 + w2);
    finalAcc = Number((1 / Math.sqrt(w1 + w2)).toFixed(1));
    finalConf = Number(Math.min(0.97, (best.confidence + secondary.confidence * 0.15)).toFixed(2));
    finalSource = 'HYBRID';
    note = `Fused ${best.source} and ${secondary.source} measurements (${finalAcc}m estimated radius).`;
  }

  // Location Jump Detection
  let jumpDetected = false;
  if (input.previousEstimate) {
    const dtSec = Math.max(
      1,
      (Date.now() - new Date(input.previousEstimate.timestampIso).getTime()) / 1000,
    );
    const jumpDist = haversineDistanceMeters(
      input.previousEstimate.latitude,
      input.previousEstimate.longitude,
      finalLat,
      finalLng,
    );
    const impliedSpeed = jumpDist / dtSec;
    const maxSpeed = input.maxReasonableSpeedMps ?? 45; // ~162 km/h
    if (impliedSpeed > maxSpeed && jumpDist > best.accuracyMeters + input.previousEstimate.accuracyMeters) {
      jumpDetected = true;
      finalConf = Number(Math.max(0.15, finalConf * 0.5).toFixed(2));
      note = `Location jump detected (${Math.round(jumpDist)}m in ${Math.round(dtSec)}s). Treating estimate with low confidence.`;
    }
  }

  return {
    latitude: finalLat,
    longitude: finalLng,
    source: finalSource,
    accuracyMeters: finalAcc,
    confidence: finalConf,
    uncertaintyNote: note,
    isApproximate: finalAcc > 25 || finalSource === 'CELLULAR' || finalSource === 'DEAD_RECKONING',
    jumpDetected,
    speedMps: best.speedMps,
    headingDeg: best.headingDeg,
    contributingSources,
    timestampIso: nowIso,
  };
}
