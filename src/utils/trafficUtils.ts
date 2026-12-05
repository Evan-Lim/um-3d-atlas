export type TrafficLevel = 'free' | 'moderate' | 'heavy' | 'severe';

export interface RoadCongestionSample {
  level: TrafficLevel;
  speedFactor: number; // 1.0 = free flow, 0.25 = bumper-to-bumper jam
  speedKmh: number;
  color: string;
}

export interface CorridorTrafficHotspot {
  name: string;
  coord: [number, number];
  level: TrafficLevel;
  speedKmh: number;
}

export interface CorridorTrafficSummary {
  updatedAt: number;
  source: 'tomtom-live' | 'kl-rush-model';
  peakLabel: string;
  overallLevel: TrafficLevel;
  delayMultiplier: number;
  hotspots: CorridorTrafficHotspot[];
}

export const TRAFFIC_COLORS: Record<TrafficLevel, string> = {
  free: '#16a34a',
  moderate: '#f59e0b',
  heavy: '#ea580c',
  severe: '#dc2626',
};

const DRIVABLE_TAGS = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
]);

// Cache any optional external TomTom live corridor speed ratios (keyed by hotspot name)
const liveRatioOverrides = new Map<string, { ratio: number; fetchedAt: number }>();

const MY_CLOCK_FMT =
  typeof Intl !== 'undefined'
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kuala_Lumpur',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : null;
const MY_DAY_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
let cachedClockMinute = -1;
let cachedClockValue: { dayOfWeek: number; mins: number } = { dayOfWeek: 1, mins: 540 };

function getMalaysiaClock(now: Date = new Date()): { dayOfWeek: number; mins: number } {
  const minuteBucket = Math.floor(now.getTime() / 60000);
  if (minuteBucket === cachedClockMinute) {
    return cachedClockValue;
  }
  try {
    if (MY_CLOCK_FMT) {
      const parts = MY_CLOCK_FMT.formatToParts(now);
      const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '9') % 24;
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0') % 60;
      cachedClockMinute = minuteBucket;
      cachedClockValue = { dayOfWeek: MY_DAY_MAP[wd] ?? 1, mins: h * 60 + m };
      return cachedClockValue;
    }
  } catch {
    // Fallback to fixed UTC+8 calculation
  }
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  cachedClockMinute = minuteBucket;
  cachedClockValue = { dayOfWeek: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
  return cachedClockValue;
}

function hashCoord(lon: number, lat: number): number {
  const s = Math.sin(lon * 1298.98 + lat * 7823.23) * 43758.5453;
  return s - Math.floor(s);
}

function classifyCorridorArtery(
  roadName: string,
  highway: string,
  coord: [number, number],
): { key: string; baseLimitKmh: number; congestionBias: number } {
  const name = roadName.toLowerCase();
  const [lon, lat] = coord;

  if (name.includes('persekutuan') || name.includes('federal') || name.includes('syed putra')) {
    return { key: 'federal', baseLimitKmh: 80, congestionBias: 1.28 };
  }
  if (name.includes('sprint') || name.includes('kerinchi') || name.includes('damansara')) {
    return { key: 'sprint', baseLimitKmh: 70, congestionBias: 1.18 };
  }
  if (name.includes('pantai baru') || name.includes('npe') || name.includes('pantai')) {
    return { key: 'pantai', baseLimitKmh: 65, congestionBias: 1.2 };
  }
  if (name.includes('universiti') || name.includes('harun') || name.includes('semangat')) {
    return { key: 'jalan-uni', baseLimitKmh: 50, congestionBias: 1.15 };
  }
  if (name.includes('bangsar') || name.includes('maarof') || name.includes('travers') || name.includes('sentral')) {
    return { key: 'bangsar-sentral', baseLimitKmh: 50, congestionBias: 1.24 };
  }
  if (name.includes('lingkaran') || name.includes('budi') || name.includes('ilmu')) {
    return { key: 'um-loop', baseLimitKmh: 35, congestionBias: 0.86 };
  }
  // Mid Valley / Gardens Mall ring
  if (lon >= 101.673 && lon <= 101.682 && lat >= 3.114 && lat <= 3.122) {
    return { key: 'mid-valley', baseLimitKmh: 45, congestionBias: 1.26 };
  }
  // KL Sentral / Brickfields grid
  if (lon >= 101.682 && lat >= 3.129 && lat <= 3.139) {
    return { key: 'kl-sentral', baseLimitKmh: 45, congestionBias: 1.25 };
  }

  if (highway.includes('motorway') || highway.includes('trunk')) {
    return { key: 'highway', baseLimitKmh: 75, congestionBias: 1.12 };
  }
  if (highway.includes('primary') || highway.includes('secondary')) {
    return { key: 'arterial', baseLimitKmh: 50, congestionBias: 1.05 };
  }
  return { key: 'local', baseLimitKmh: 35, congestionBias: 0.72 };
}

/**
 * Evaluates live/rush-hour traffic flow on a Klang Valley / UM corridor road segment.
 */
export function evaluateRoadCongestion(
  roadName: string,
  highway: string,
  coord: [number, number],
  now: Date = new Date(),
): RoadCongestionSample {
  const { dayOfWeek, mins } = getMalaysiaClock(now);
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const isFriday = dayOfWeek === 5;
  const { key, baseLimitKmh, congestionBias } = classifyCorridorArtery(roadName, highway, coord);

  // Base temporal rush intensity (0 = empty, 1 = peak KL gridlock)
  let rush = 0.14;
  if (!isWeekend) {
    if (mins >= 435 && mins <= 585) {
      // Morning commute 07:15-09:45 MYT (peak ~08:30)
      const peakDist = Math.abs(mins - 510) / 75;
      rush = 0.88 - peakDist * 0.34;
    } else if (mins >= 730 && mins <= 870) {
      // Lunch & Friday prayer window 12:10-14:30 MYT
      rush = isFriday ? 0.72 : 0.46;
    } else if (mins >= 1005 && mins <= 1185) {
      // Evening KL rush 16:45-19:45 MYT (peak ~18:05)
      const peakDist = Math.abs(mins - 1085) / 90;
      rush = 0.94 - peakDist * 0.32;
    } else if (mins >= 585 && mins < 1005) {
      rush = 0.38;
    } else if (mins >= 1185 && mins <= 1320) {
      rush = 0.34;
    } else {
      rush = 0.1;
    }
  } else {
    // Weekend Mid Valley / Bangsar / KL Sentral mall & leisure traffic (11:30-21:00 MYT)
    if (mins >= 690 && mins <= 1260) {
      rush = key === 'mid-valley' || key === 'bangsar-sentral' || key === 'kl-sentral' ? 0.76 : 0.4;
    } else {
      rush = 0.12;
    }
  }

  // Apply Friday mosque-time surge inside UM campus gates & Lingkaran Budi
  if (isFriday && mins >= 740 && mins <= 865 && key === 'um-loop') {
    rush = Math.max(rush, 0.74);
  }

  // Apply external TomTom live ratio if fetched for this artery
  const override = liveRatioOverrides.get(key);
  let speedFactor: number;
  if (override && Date.now() - override.fetchedAt < 240_000) {
    speedFactor = Math.max(0.22, Math.min(1.0, override.ratio));
  } else {
    const jitter = (hashCoord(coord[0], coord[1]) - 0.5) * 0.12;
    const load = Math.max(0, Math.min(1.05, rush * congestionBias + jitter));
    speedFactor = Math.max(0.24, Math.min(1.0, 1.04 - load * 0.72));
  }

  const speedKmh = Math.max(8, Math.round(baseLimitKmh * speedFactor));
  let level: TrafficLevel = 'free';
  if (speedFactor < 0.36) level = 'severe';
  else if (speedFactor < 0.56) level = 'heavy';
  else if (speedFactor < 0.78) level = 'moderate';

  return {
    level,
    speedFactor: Number(speedFactor.toFixed(2)),
    speedKmh,
    color: TRAFFIC_COLORS[level],
  };
}

/**
 * Fast driving traversal multiplier used by CampusRouter (returns >= 1.0 delay penalty).
 */
export function getDriveEdgeTrafficFactor(
  roadName: string,
  coord: [number, number],
  now: Date = new Date(),
): number {
  const sample = evaluateRoadCongestion(roadName, 'primary', coord, now);
  return 1 / Math.max(0.24, sample.speedFactor);
}

/**
 * Builds color-coded road traffic overlay GeoJSON from corridor drivable roads.
 */
export function buildTrafficOverlayGeoJson(
  roadsGeoJson: GeoJSON.FeatureCollection | null | undefined,
  now: Date = new Date(),
): GeoJSON.FeatureCollection {
  if (!roadsGeoJson?.features?.length) {
    return { type: 'FeatureCollection', features: [] };
  }

  const features: GeoJSON.Feature[] = [];
  for (const ft of roadsGeoJson.features) {
    if (ft.geometry?.type !== 'LineString') continue;
    const p = (ft.properties ?? {}) as Record<string, unknown>;
    if (p.kind !== 'road') continue;
    const hw = String(p.highway ?? '');
    if (hw && !DRIVABLE_TAGS.has(hw) && hw !== 'service') continue;
    // Skip minor unnamed alleys to keep traffic lines crisp and focused on real roads
    if (hw === 'service' && !p.name) continue;

    const coords = ft.geometry.coordinates as [number, number][];
    if (coords.length < 2) continue;
    const mid = coords[Math.floor(coords.length / 2)];
    const name = String(p.name ?? 'Corridor Road');
    const sample = evaluateRoadCongestion(name, hw || 'road', mid, now);

    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {
        name,
        highway: hw || 'road',
        level: sample.level,
        color: sample.color,
        speedKmh: sample.speedKmh,
        speedFactor: sample.speedFactor,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

const CORRIDOR_ANCHORS: { key: string; name: string; highway: string; coord: [number, number] }[] = [
  { key: 'federal', name: 'Federal Highway (UM–Bangsar)', highway: 'motorway', coord: [101.6628, 3.1128] },
  { key: 'sprint', name: 'SPRINT Highway (Phileo–Damansara)', highway: 'motorway', coord: [101.6448, 3.1332] },
  { key: 'jalan-uni', name: 'Jalan Universiti / PPUM', highway: 'primary', coord: [101.6494, 3.1156] },
  { key: 'pantai', name: 'Jalan Pantai Baru / Bangsar South', highway: 'primary', coord: [101.6695, 3.1168] },
  { key: 'mid-valley', name: 'Mid Valley / Syed Putra Link', highway: 'trunk', coord: [101.6778, 3.1182] },
  { key: 'kl-sentral', name: 'Jalan Travers / KL Sentral', highway: 'primary', coord: [101.6852, 3.1342] },
];

/**
 * Returns live KL traffic summary; optionally polls TomTom Traffic Flow API when VITE_TOMTOM_API_KEY is present.
 */
export async function fetchLiveCorridorTrafficSummary(
  now: Date = new Date(),
  signal?: AbortSignal,
): Promise<CorridorTrafficSummary> {
  let source: 'tomtom-live' | 'kl-rush-model' = 'kl-rush-model';
  const apiKey =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_TOMTOM_API_KEY
      : undefined;

  if (apiKey) {
    try {
      const results = await Promise.all(
        CORRIDOR_ANCHORS.slice(0, 4).map(async (anchor) => {
          const url =
            `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/12/json` +
            `?key=${encodeURIComponent(apiKey)}&point=${anchor.coord[1]},${anchor.coord[0]}`;
          const res = await fetch(url, { signal });
          if (!res.ok) return false;
          const payload = (await res.json()) as {
            flowSegmentData?: { currentSpeed?: number; freeFlowSpeed?: number };
          };
          const cur = payload.flowSegmentData?.currentSpeed;
          const ff = payload.flowSegmentData?.freeFlowSpeed;
          if (cur && ff && ff > 0) {
            liveRatioOverrides.set(anchor.key, {
              ratio: cur / ff,
              fetchedAt: Date.now(),
            });
            return true;
          }
          return false;
        }),
      );
      if (results.some(Boolean)) {
        source = 'tomtom-live';
      }
    } catch {
      // Seamless fallback to KL rush-hour model
    }
  }

  const { dayOfWeek, mins } = getMalaysiaClock(now);
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const peakLabel = isWeekend
    ? mins >= 690 && mins <= 1260
      ? 'Weekend Mall & Bangsar Flow'
      : 'Weekend Light Flow'
    : mins >= 435 && mins <= 585
      ? 'Morning KL Peak (07:15–09:45 MYT)'
      : dayOfWeek === 5 && mins >= 730 && mins <= 870
        ? 'Friday Prayer & Midday Flow'
        : mins >= 1005 && mins <= 1185
          ? 'Evening KL Peak (16:45–19:45 MYT)'
          : mins >= 585 && mins < 1005
            ? 'Daytime Urban Flow'
            : 'Off-Peak Free Flow';

  const hotspots: CorridorTrafficHotspot[] = CORRIDOR_ANCHORS.map((a) => {
    const sample = evaluateRoadCongestion(a.name, a.highway, a.coord, now);
    return {
      name: a.name,
      coord: a.coord,
      level: sample.level,
      speedKmh: sample.speedKmh,
    };
  });

  const avgFactor =
    CORRIDOR_ANCHORS.reduce(
      (sum, a) => sum + evaluateRoadCongestion(a.name, a.highway, a.coord, now).speedFactor,
      0,
    ) / CORRIDOR_ANCHORS.length;

  let overallLevel: TrafficLevel = 'free';
  if (avgFactor < 0.36) overallLevel = 'severe';
  else if (avgFactor < 0.56) overallLevel = 'heavy';
  else if (avgFactor < 0.78) overallLevel = 'moderate';

  return {
    updatedAt: now.getTime(),
    source,
    peakLabel,
    overallLevel,
    delayMultiplier: Number((1 / Math.max(0.28, avgFactor)).toFixed(2)),
    hotspots,
  };
}
