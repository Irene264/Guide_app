export interface OfflineLandmark {
  id: string;
  name: string;
  category: 'HOSPITAL' | 'BUS_STOP' | 'SCHOOL' | 'CROSSING' | 'FUEL' | 'EV_CHARGER' | 'PUBLIC_FACILITY';
  latitude: number;
  longitude: number;
  streetName: string;
  accessibilityNote?: string;
}

export interface OfflineRegionPack {
  regionKey: string;
  name: string;
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
  sizeMb: number;
  roadSegmentsCount: number;
  landmarks: OfflineLandmark[];
  cachedAtIso: string;
}

export interface QueuedOfflineReport {
  id: string;
  category: string;
  description: string;
  latitude: number;
  longitude: number;
  createdAtIso: string;
}

const DB_NAME = 'navia_offline_db';
const DB_VERSION = 1;
const STORE_REGIONS = 'regions';
const STORE_QUEUE = 'sync_queue';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_REGIONS)) {
        db.createObjectStore(STORE_REGIONS, { keyPath: 'regionKey' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineRegionPack(pack: OfflineRegionPack): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_REGIONS, 'readwrite');
    tx.objectStore(STORE_REGIONS).put(pack);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOfflineRegionPacks(): Promise<OfflineRegionPack[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_REGIONS, 'readonly');
    const req = tx.objectStore(STORE_REGIONS).getAll();
    req.onsuccess = () => resolve((req.result as OfflineRegionPack[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function removeOfflineRegionPack(regionKey: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_REGIONS, 'readwrite');
    tx.objectStore(STORE_REGIONS).delete(regionKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function queueOfflineReport(report: QueuedOfflineReport): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(report);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueuedOfflineReports(): Promise<QueuedOfflineReport[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => resolve((req.result as QueuedOfflineReport[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function clearQueuedOfflineReport(id: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const AVAILABLE_OFFLINE_PACK_CATALOG: OfflineRegionPack[] = [
  {
    regionKey: 'london-central-osm',
    name: 'Central London & Westminster (OSM)',
    minLat: 51.485,
    minLng: -0.175,
    maxLat: 51.528,
    maxLng: -0.075,
    sizeMb: 24.6,
    roadSegmentsCount: 18420,
    cachedAtIso: new Date().toISOString(),
    landmarks: [
      {
        id: 'lon-hosp-1',
        name: "St Thomas' Hospital A&E",
        category: 'HOSPITAL',
        latitude: 51.4989,
        longitude: -0.1187,
        streetName: 'Westminster Bridge Rd',
        accessibilityNote: 'Step-free emergency entrance & BLE beacon installed',
      },
      {
        id: 'lon-bus-1',
        name: 'Westminster Station Stop A',
        category: 'BUS_STOP',
        latitude: 51.5012,
        longitude: -0.1251,
        streetName: 'Bridge St',
        accessibilityNote: 'Tactile paving & audible bus arrival unit',
      },
      {
        id: 'lon-cross-1',
        name: 'Parliament Sq Pelican Crossing',
        category: 'CROSSING',
        latitude: 51.5005,
        longitude: -0.1268,
        streetName: 'Parliament Sq',
        accessibilityNote: 'Audible signal & rotating tactile cone',
      },
      {
        id: 'lon-ev-1',
        name: 'Victoria Embankment Rapid Charger',
        category: 'EV_CHARGER',
        latitude: 51.5064,
        longitude: -0.1219,
        streetName: 'Victoria Embankment',
      },
      {
        id: 'lon-sch-1',
        name: 'Westminster City School Crossing',
        category: 'SCHOOL',
        latitude: 51.4979,
        longitude: -0.1354,
        streetName: 'Palace St',
      },
    ],
  },
  {
    regionKey: 'kigali-central-osm',
    name: 'Kigali Central & Nyarugenge (OSM)',
    minLat: -1.975,
    minLng: 30.04,
    maxLat: -1.925,
    maxLng: 30.12,
    sizeMb: 14.2,
    roadSegmentsCount: 9640,
    cachedAtIso: new Date().toISOString(),
    landmarks: [
      {
        id: 'kgl-hosp-1',
        name: 'CHUK University Teaching Hospital',
        category: 'HOSPITAL',
        latitude: -1.9554,
        longitude: 30.0605,
        streetName: 'KN 4 Ave',
        accessibilityNote: 'Accessible main gate ramp',
      },
      {
        id: 'kgl-bus-1',
        name: 'Downtown Kigali Bus Terminal',
        category: 'BUS_STOP',
        latitude: -1.9441,
        longitude: 30.0619,
        streetName: 'KN 2 St',
      },
      {
        id: 'kgl-cross-1',
        name: 'Car Free Zone Tactile Crossing',
        category: 'CROSSING',
        latitude: -1.9476,
        longitude: 30.0596,
        streetName: 'KN 4 Ave',
        accessibilityNote: 'Pedestrian-only zone',
      },
      {
        id: 'kgl-fuel-1',
        name: 'City Center Fuel & Service Hub',
        category: 'FUEL',
        latitude: -1.9498,
        longitude: 30.0581,
        streetName: 'KN 3 Rd',
      },
    ],
  },
  {
    regionKey: 'frankfurt-main-osm',
    name: 'Frankfurt am Main Metro (OSM)',
    minLat: 50.09,
    minLng: 8.64,
    maxLat: 50.14,
    maxLng: 8.72,
    sizeMb: 21.8,
    roadSegmentsCount: 15280,
    cachedAtIso: new Date().toISOString(),
    landmarks: [
      {
        id: 'fra-hosp-1',
        name: 'Universitätsklinikum Frankfurt',
        category: 'HOSPITAL',
        latitude: 50.0983,
        longitude: 8.6633,
        streetName: 'Theodor-Stern-Kai',
      },
      {
        id: 'fra-bus-1',
        name: 'Hauptbahnhof Transit Forecourt',
        category: 'BUS_STOP',
        latitude: 50.1072,
        longitude: 8.6638,
        streetName: 'Am Hauptbahnhof',
        accessibilityNote: 'Tactile guidance strips to platform',
      },
      {
        id: 'fra-ev-1',
        name: 'Zeil City EV Hub',
        category: 'EV_CHARGER',
        latitude: 50.1144,
        longitude: 8.6819,
        streetName: 'Zeil',
      },
    ],
  },
];
