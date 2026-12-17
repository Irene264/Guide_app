import type { ComputedRoute, NavigationMode, RouteStep } from '../shared/navia-types.ts';
import { haversineDistanceMeters } from '../shared/positioning-engine.ts';

export interface GeocodedPlace {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string;
}

export async function searchOpenStreetMapPlaces(
  query: string,
  nearLat?: number,
  nearLng?: number,
): Promise<GeocodedPlace[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '6');
  url.searchParams.set('addressdetails', '1');
  if (nearLat !== undefined && nearLng !== undefined) {
    url.searchParams.set(
      'viewbox',
      `${nearLng - 0.35},${nearLat + 0.35},${nearLng + 0.35},${nearLat - 0.35}`,
    );
  }

  const response = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'NAVIA-Mobility-Platform/1.0 (accessibility-navigation)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    throw new Error(`OpenStreetMap Nominatim search returned status ${response.status}`);
  }

  const results = (await response.json()) as Array<{
    display_name: string;
    name?: string;
    lat: string;
    lon: string;
    type?: string;
    category?: string;
  }>;

  return results.map((item) => ({
    label: item.name || item.display_name.split(',')[0] || query,
    address: item.display_name,
    latitude: Number(item.lat),
    longitude: Number(item.lon),
    category: (item.type || item.category || 'PLACE').toUpperCase(),
  }));
}

export async function calculateOpenStreetMapRoute(params: {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  destLabel: string;
  mode: NavigationMode;
  accessibleOnly?: boolean;
}): Promise<ComputedRoute> {
  const profile = params.mode === 'DRIVER' ? 'driving' : 'foot';
  const osrmUrl = `https://router.project-osrm.org/route/v1/${profile}/${params.originLng},${params.originLat};${params.destLng},${params.destLat}?overview=full&geometries=geojson&steps=true`;

  try {
    const response = await fetch(osrmUrl, {
      headers: {
        'User-Agent': 'NAVIA-Mobility-Platform/1.0',
      },
      signal: AbortSignal.timeout(5500),
    });

    if (!response.ok) {
      throw new Error(`OSRM routing returned ${response.status}`);
    }

    const data = (await response.json()) as {
      code: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: [number, number][] };
        legs: Array<{
          steps: Array<{
            distance: number;
            duration: number;
            name: string;
            maneuver: {
              type: string;
              modifier?: string;
              location: [number, number];
            };
          }>;
        }>;
      }>;
    };

    const route = data.routes?.[0];
    if (!route) {
      throw new Error('No route found from OpenStreetMap router');
    }

    const coordinates: [number, number][] = route.geometry.coordinates.map(([lng, lat]) => [
      lat,
      lng,
    ]);

    const steps: RouteStep[] = [];
    for (const leg of route.legs) {
      for (const s of leg.steps) {
        const street = s.name?.trim() || 'unnamed path';
        const modifier = s.maneuver.modifier ? ` ${s.maneuver.modifier}` : '';
        const typeLabel = s.maneuver.type.replace(/_/g, ' ');
        const dist = Math.round(s.distance);
        let instruction = `Continue on ${street} for ${dist} metres`;
        if (s.maneuver.type === 'depart') {
          instruction = `Head${modifier} onto ${street} for ${dist} metres.`;
        } else if (s.maneuver.type === 'arrive') {
          instruction = `Arrive at ${params.destLabel}.`;
        } else if (s.maneuver.type === 'turn') {
          instruction = `Turn${modifier} onto ${street} and continue ${dist} metres.`;
        } else if (dist > 0) {
          instruction = `${typeLabel}${modifier} onto ${street} for ${dist} metres.`;
        }

        const stepObj: RouteStep = {
          instruction,
          streetName: street,
          distanceMeters: dist,
          durationSeconds: Math.round(s.duration),
          maneuverType: `${s.maneuver.type}${modifier}`,
          coordinates: [s.maneuver.location[1], s.maneuver.location[0]],
        };

        if (params.mode !== 'DRIVER' && (s.maneuver.type === 'turn' || s.maneuver.type === 'fork')) {
          stepObj.crossingWarning =
            'Intersection ahead. Check traffic visually or listen carefully before crossing.';
        }
        steps.push(stepObj);
      }
    }

    const warnings: string[] = [];
    if (params.accessibleOnly && params.mode !== 'DRIVER') {
      warnings.push(
        'Accessible preference enabled: verify curb ramps and sidewalk conditions along route.',
      );
    }
    if (params.mode === 'BLIND') {
      warnings.push(
        'Audio guidance assists orientation only; always use primary mobility aids (white cane or guide dog).',
      );
    }

    return {
      mode: params.mode,
      isOfflineFallback: false,
      totalDistanceMeters: Math.round(route.distance),
      totalDurationSeconds: Math.round(route.duration),
      coordinates,
      steps,
      warnings,
      attribution: 'Routing via OpenStreetMap / OSRM',
    };
  } catch {
    // Deterministic offline / fallback path estimation when external router is unreachable
    const straightMeters = Math.round(
      haversineDistanceMeters(params.originLat, params.originLng, params.destLat, params.destLng),
    );
    const speedMps = params.mode === 'DRIVER' ? 11.5 : 1.25;
    const estDuration = Math.max(30, Math.round((straightMeters * 1.22) / speedMps));

    const midLat = (params.originLat + params.destLat) / 2;
    const midLng = (params.originLng + params.destLng) / 2;

    return {
      mode: params.mode,
      isOfflineFallback: true,
      totalDistanceMeters: Math.round(straightMeters * 1.22),
      totalDurationSeconds: estDuration,
      coordinates: [
        [params.originLat, params.originLng],
        [midLat, midLng],
        [params.destLat, params.destLng],
      ],
      steps: [
        {
          instruction: `Offline direct vector heading toward ${params.destLabel} (${Math.round(straightMeters)}m straight-line).`,
          streetName: 'Offline Regional Corridor',
          distanceMeters: Math.round(straightMeters * 1.22),
          durationSeconds: estDuration,
          maneuverType: 'depart',
          coordinates: [params.originLat, params.originLng],
          crossingWarning: 'Offline fallback active: follow local road geometry and crossings.',
        },
        {
          instruction: `Destination area for ${params.destLabel}.`,
          streetName: params.destLabel,
          distanceMeters: 0,
          durationSeconds: 0,
          maneuverType: 'arrive',
          coordinates: [params.destLat, params.destLng],
        },
      ],
      warnings: [
        'Online OpenStreetMap router unreachable; using offline cached corridor vector estimate.',
      ],
      attribution: 'Offline Cached Corridor Estimate',
    };
  }
}
