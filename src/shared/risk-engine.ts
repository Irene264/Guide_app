import type {
  AlertSensitivity,
  DetectedSceneObject,
  NavigationMode,
  PrioritizedVisionAlert,
  RiskLevel,
} from './navia-types.ts';

const HAZARD_LABELS = new Set([
  'pothole',
  'open drain',
  'open drainage channel',
  'debris',
  'fallen object',
  'road construction',
  'flooded road',
  'barrier',
  'traffic cone',
  'blocked path',
  'stairs',
  'curb drop',
]);

const VEHICLE_LABELS = new Set([
  'car',
  'motorcycle',
  'bicycle',
  'truck',
  'bus',
  'van',
  'emergency vehicle',
  'scooter',
]);

const INFRASTRUCTURE_LABELS = new Set([
  'pedestrian crossing',
  'crosswalk',
  'traffic light',
  'stop sign',
  'traffic sign',
  'sidewalk',
  'footpath',
  'bus stop',
  'door',
  'gate',
]);

export function prioritizeVisionDetections(
  detections: DetectedSceneObject[],
  mode: NavigationMode,
  sensitivity: AlertSensitivity,
  recentAnnouncedTrackingIds: Map<string, number>,
  cooldownMs = 7000,
): PrioritizedVisionAlert[] {
  const minConfidence = sensitivity === 'high' ? 0.35 : sensitivity === 'medium' ? 0.5 : 0.68;
  const now = Date.now();

  const filtered = detections.filter((d) => d.confidence >= minConfidence);

  const alerts: PrioritizedVisionAlert[] = filtered.map((det) => {
    const normLabel = det.label.toLowerCase();
    const isVehicle = det.category === 'VEHICLE' || VEHICLE_LABELS.has(normLabel);
    const isHazard = det.category === 'HAZARD' || HAZARD_LABELS.has(normLabel);
    const isPerson = det.category === 'PERSON' || normLabel.includes('person') || normLabel.includes('pedestrian');
    const isInfra = det.category === 'INFRASTRUCTURE' || INFRASTRUCTURE_LABELS.has(normLabel);

    let riskLevel: RiskLevel = 'LOW';

    if (
      (isVehicle && (det.movementTrend === 'APPROACHING' || det.relativeDirection === 'AHEAD')) ||
      (isHazard && det.relativeDirection === 'AHEAD') ||
      (det.estimatedDistanceMeters !== null && det.estimatedDistanceMeters <= 4 && (isVehicle || isHazard))
    ) {
      riskLevel = 'HIGH';
    } else if (
      isHazard ||
      (isPerson && (det.movementTrend === 'APPROACHING' || det.relativeDirection === 'AHEAD')) ||
      (isInfra && (normLabel.includes('crossing') || normLabel.includes('traffic light'))) ||
      isVehicle
    ) {
      riskLevel = 'MEDIUM';
    }

    // Drivers only want high/medium traffic & pedestrian alerts; avoid low-priority sidewalk chatter
    if (mode === 'DRIVER' && det.category === 'ENVIRONMENT') {
      riskLevel = 'LOW';
    }

    const dirPhrase =
      det.relativeDirection === 'AHEAD'
        ? 'ahead'
        : det.relativeDirection === 'LEFT'
          ? 'on your left'
          : 'on your right';

    const distPhrase =
      det.estimatedDistanceMeters !== null
        ? `, approximately ${det.estimatedDistanceMeters.toFixed(1)} metres away`
        : '';

    const uncertainPrefix = det.confidence < 0.65 ? 'Possible ' : '';
    let announcement = `${uncertainPrefix}${det.label} detected ${dirPhrase}${distPhrase}.`;

    if (det.movementTrend === 'APPROACHING') {
      announcement = `${uncertainPrefix}${det.label} approaching from ${det.relativeDirection === 'AHEAD' ? 'ahead' : `your ${det.relativeDirection.toLowerCase()}`}${distPhrase}.`;
    } else if (normLabel.includes('crossing')) {
      announcement = `${uncertainPrefix}Pedestrian crossing detected ${dirPhrase}. Verify traffic before crossing.`;
    }

    let hapticPattern: PrioritizedVisionAlert['hapticPattern'] = 'NONE';
    if (riskLevel === 'HIGH') {
      hapticPattern = 'URGENT_PULSE';
    } else if (riskLevel === 'MEDIUM') {
      hapticPattern =
        det.relativeDirection === 'LEFT'
          ? 'DIRECTIONAL_LEFT'
          : det.relativeDirection === 'RIGHT'
            ? 'DIRECTIONAL_RIGHT'
            : 'CAUTION_TAP';
    }

    const lastTime = recentAnnouncedTrackingIds.get(det.trackingId) ?? 0;
    const isCooledDown = now - lastTime >= cooldownMs;
    const modeAllowsLow = mode === 'BLIND' && sensitivity === 'high';
    const shouldSpeak =
      isCooledDown && (riskLevel === 'HIGH' || riskLevel === 'MEDIUM' || modeAllowsLow);

    if (shouldSpeak) {
      recentAnnouncedTrackingIds.set(det.trackingId, now);
    }

    return {
      trackingId: det.trackingId,
      objectClass: det.label,
      category: det.category,
      riskLevel,
      confidence: Number(det.confidence.toFixed(2)),
      relativeDirection: det.relativeDirection,
      movementTrend: det.movementTrend,
      estimatedDistanceMeters: det.estimatedDistanceMeters,
      announcement,
      hapticPattern,
      shouldSpeak,
    };
  });

  const weight = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  return alerts.sort((a, b) => weight[b.riskLevel] - weight[a.riskLevel] || b.confidence - a.confidence);
}
