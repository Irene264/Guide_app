import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { ComputedRoute, HybridPositionResult } from '../shared/navia-types.ts';
import type { OfflineLandmark } from '../lib/offline-store.ts';

export interface MapRoadReportPin {
  id: string;
  category: string;
  description: string;
  latitude: number;
  longitude: number;
  verificationStatus: string;
}

export interface MapBeaconPin {
  id: string;
  name: string;
  venueType: string;
  latitude: number;
  longitude: number;
  status: string;
}

interface OsmMapCanvasProps {
  position: HybridPositionResult | null;
  route: ComputedRoute | null;
  destination: { label: string; latitude: number; longitude: number } | null;
  reports: MapRoadReportPin[];
  beacons: MapBeaconPin[];
  offlineLandmarks: OfflineLandmark[];
  isOfflineMode: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  heightClass?: string;
}

export const OsmMapCanvas: React.FC<OsmMapCanvasProps> = ({
  position,
  route,
  destination,
  reports,
  beacons,
  offlineLandmarks,
  isOfflineMode,
  onMapClick,
  heightClass = 'h-[420px] lg:h-[520px]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialLat = position?.latitude ?? 51.5074;
    const initialLng = position?.longitude ?? -0.1278;

    const map = L.map(containerRef.current, {
      center: [initialLat, initialLng],
      zoom: 15,
      zoomControl: true,
    });

    const osmTiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });

    if (!isOfflineMode) {
      osmTiles.addTo(map);
    }

    const overlayGroup = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClick?.(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    tileLayerRef.current = osmTiles;
    overlayGroupRef.current = overlayGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  // Toggle OSM tile layer on offline state
  useEffect(() => {
    const map = mapRef.current;
    const tile = tileLayerRef.current;
    if (!map || !tile) return;

    if (isOfflineMode) {
      if (map.hasLayer(tile)) {
        map.removeLayer(tile);
      }
    } else if (!map.hasLayer(tile)) {
      tile.addTo(map);
    }
  }, [isOfflineMode]);

  // Sync position, accuracy circle, route, beacons, reports, landmarks
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (position) {
      // Accuracy / uncertainty circle
      const circleColor = position.isApproximate ? '#d97706' : '#1d4ed8';
      L.circle([position.latitude, position.longitude], {
        radius: Math.max(5, position.accuracyMeters),
        color: circleColor,
        fillColor: circleColor,
        fillOpacity: 0.14,
        weight: 1.5,
      })
        .bindPopup(
          `<strong>Estimated Position (${position.source})</strong><br/>Accuracy radius: ±${position.accuracyMeters}m<br/>Confidence: ${Math.round(position.confidence * 100)}%`,
        )
        .addTo(group);

      L.circleMarker([position.latitude, position.longitude], {
        radius: 8,
        color: '#ffffff',
        weight: 2.5,
        fillColor: circleColor,
        fillOpacity: 1,
      })
        .bindPopup(`Current position (${position.source})`)
        .addTo(group);
    }

    if (route && route.coordinates.length > 1) {
      const polyline = L.polyline(route.coordinates, {
        color: route.isOfflineFallback ? '#d97706' : '#1d4ed8',
        weight: 5,
        dashArray: route.isOfflineFallback ? '8, 6' : undefined,
        opacity: 0.9,
      }).addTo(group);

      map.fitBounds(polyline.getBounds(), { padding: [36, 36], maxZoom: 16 });
    } else if (position) {
      map.panTo([position.latitude, position.longitude]);
    }

    if (destination) {
      L.circleMarker([destination.latitude, destination.longitude], {
        radius: 9,
        color: '#ffffff',
        weight: 2,
        fillColor: '#16a34a',
        fillOpacity: 1,
      })
        .bindPopup(`<strong>Destination:</strong> ${destination.label}`)
        .addTo(group);
    }

    for (const r of reports) {
      const isVerified = r.verificationStatus !== 'UNVERIFIED';
      L.circleMarker([r.latitude, r.longitude], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: isVerified ? '#dc2626' : '#f59e0b',
        fillOpacity: 0.95,
      })
        .bindPopup(
          `<strong>${r.category.replace(/_/g, ' ')}</strong> (${r.verificationStatus})<br/>${r.description}`,
        )
        .addTo(group);
    }

    for (const b of beacons) {
      L.circleMarker([b.latitude, b.longitude], {
        radius: 6,
        color: '#1e293b',
        weight: 1.5,
        fillColor: b.status === 'ACTIVE' ? '#0ea5e9' : '#94a3b8',
        fillOpacity: 0.9,
      })
        .bindPopup(`<strong>BLE Beacon:</strong> ${b.name} (${b.venueType})`)
        .addTo(group);
    }

    for (const lm of offlineLandmarks) {
      L.circleMarker([lm.latitude, lm.longitude], {
        radius: 5,
        color: '#0f172a',
        weight: 1.5,
        fillColor: '#8b5cf6',
        fillOpacity: 0.85,
      })
        .bindPopup(`<strong>${lm.name}</strong> (${lm.category})<br/>${lm.streetName}`)
        .addTo(group);
    }
  }, [position, route, destination, reports, beacons, offlineLandmarks]);

  return (
    <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
      <div
        ref={containerRef}
        className={`w-full ${heightClass}`}
        aria-label="Interactive navigation map"
      />
      {isOfflineMode && (
        <div className="absolute top-3 left-3 z-[400] px-3 py-1.5 rounded-lg bg-slate-900/90 text-white text-xs font-medium border border-slate-700">
          Offline Map Vector Layer Active — Showing cached corridor &amp; landmarks
        </div>
      )}
    </div>
  );
};
