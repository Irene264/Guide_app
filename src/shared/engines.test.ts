import assert from 'node:assert/strict';
import test from 'node:test';
import { computeHybridPosition, estimateBleDistanceMeters } from './positioning-engine.ts';
import { prioritizeVisionDetections } from './risk-engine.ts';

test('Hybrid positioning never marks cellular estimate as exact GNSS', () => {
  const result = computeHybridPosition({
    cells: [
      {
        mcc: 234,
        mnc: 15,
        lac: 4012,
        cellId: 'LON-1001',
        signalDbm: -80,
        latitude: 51.5074,
        longitude: -0.1278,
        rangeMeters: 600,
      },
    ],
  });

  assert.ok(result);
  assert.equal(result.source, 'CELLULAR');
  assert.equal(result.isApproximate, true);
  assert.ok(result.accuracyMeters >= 200);
  assert.ok(result.confidence < 0.5);
});

test('Hybrid positioning fuses GNSS and registered BLE beacon when proximate', () => {
  const result = computeHybridPosition({
    gnss: {
      latitude: 51.5076,
      longitude: -0.1275,
      accuracyMeters: 12,
      timestampMs: Date.now(),
    },
    beacons: [
      {
        uuid: '74278bda-b644-4520-8f0c-720eaf059935',
        major: 101,
        minor: 1,
        rssi: -62,
        txPowerDbm: -59,
        latitude: 51.50762,
        longitude: -0.12748,
      },
    ],
  });

  assert.ok(result);
  assert.equal(result.source, 'HYBRID');
  assert.ok(result.accuracyMeters < 12);
  assert.equal(result.jumpDetected, false);
});

test('BLE path-loss distance stays bounded', () => {
  const near = estimateBleDistanceMeters(-58, -59);
  const far = estimateBleDistanceMeters(-95, -59);
  assert.ok(near < far);
  assert.ok(near >= 0.5 && far <= 45);
});

test('Risk engine prioritizes approaching vehicle ahead as HIGH and prevents duplicate speech during cooldown', () => {
  const cooldownMap = new Map<string, number>();
  const detections = [
    {
      trackingId: 'veh-1',
      label: 'Car',
      category: 'VEHICLE' as const,
      confidence: 0.91,
      relativeDirection: 'AHEAD' as const,
      movementTrend: 'APPROACHING' as const,
      estimatedDistanceMeters: null,
      distanceMethod: 'UNAVAILABLE_MONOCULAR' as const,
      bbox: { x: 0.4, y: 0.3, width: 0.2, height: 0.2 },
    },
    {
      trackingId: 'env-1',
      label: 'Bench',
      category: 'ENVIRONMENT' as const,
      confidence: 0.8,
      relativeDirection: 'RIGHT' as const,
      movementTrend: 'STATIONARY' as const,
      estimatedDistanceMeters: null,
      distanceMethod: 'UNAVAILABLE_MONOCULAR' as const,
      bbox: { x: 0.8, y: 0.6, width: 0.1, height: 0.1 },
    },
  ];

  const firstRun = prioritizeVisionDetections(detections, 'BLIND', 'medium', cooldownMap, 5000);
  assert.equal(firstRun[0].riskLevel, 'HIGH');
  assert.equal(firstRun[0].shouldSpeak, true);
  assert.equal(firstRun[1].riskLevel, 'LOW');
  assert.equal(firstRun[1].shouldSpeak, false);

  const secondRunImmediate = prioritizeVisionDetections(
    detections,
    'BLIND',
    'medium',
    cooldownMap,
    5000,
  );
  assert.equal(secondRunImmediate[0].shouldSpeak, false);
});
