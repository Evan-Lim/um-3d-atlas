import type {
  LiveTransitVehicle,
  TransitData,
  TransitRoute,
  TransitServiceKind,
  UmShuttleServiceStatus,
} from '../types/map';
import { ATLAS_CORRIDOR_BOUNDS } from '../types/community';

/**
 * Free public Malaysia open-data Prasarana GTFS-Realtime Vehicle Positions endpoints
 * (open CORS Access-Control-Allow-Origin: *, zero API key required).
 */
export const PRASARANA_GTFS_RT_URLS = {
  rapidBusKl: 'https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana?category=rapid-bus-kl',
  mrtFeeder: 'https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana?category=rapid-bus-mrtfeeder',
} as const;

export interface RawGtfsVehicle {
  entityId: string;
  tripId: string;
  routeId: string;
  vehicleId: string;
  vehicleLabel: string;
  licensePlate: string;
  lat: number;
  lng: number;
  bearing: number;
  speedMps: number;
  timestampSec: number;
}

interface ProtoReader {
  buf: Uint8Array;
  view: DataView;
  pos: number;
  end: number;
}

function readVarint(r: ProtoReader): number {
  let result = 0;
  let shift = 0;
  while (r.pos < r.end) {
    const byte = r.buf[r.pos++];
    if (shift < 35) {
      result += (byte & 0x7f) * Math.pow(2, shift);
    }
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return result;
}

function skipField(r: ProtoReader, wireType: number): void {
  if (wireType === 0) {
    readVarint(r);
  } else if (wireType === 1) {
    r.pos = Math.min(r.end, r.pos + 8);
  } else if (wireType === 2) {
    const len = readVarint(r);
    r.pos = Math.min(r.end, r.pos + len);
  } else if (wireType === 5) {
    r.pos = Math.min(r.end, r.pos + 4);
  } else {
    r.pos = r.end;
  }
}

const UTF8_DECODER = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

function readString(r: ProtoReader, len: number): string {
  const slice = r.buf.subarray(r.pos, Math.min(r.end, r.pos + len));
  r.pos = Math.min(r.end, r.pos + len);
  if (UTF8_DECODER) return UTF8_DECODER.decode(slice);
  let out = '';
  for (let i = 0; i < slice.length; i += 1) out += String.fromCharCode(slice[i]);
  return out;
}

function parseTripDescriptor(buf: Uint8Array, view: DataView, start: number, end: number): {
  tripId: string;
  routeId: string;
} {
  const r: ProtoReader = { buf, view, pos: start, end };
  let tripId = '';
  let routeId = '';
  while (r.pos < r.end) {
    const tag = readVarint(r);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 2) {
      tripId = readString(r, readVarint(r));
    } else if (field === 5 && wire === 2) {
      routeId = readString(r, readVarint(r));
    } else {
      skipField(r, wire);
    }
  }
  return { tripId, routeId };
}

function parseVehicleDescriptor(buf: Uint8Array, view: DataView, start: number, end: number): {
  id: string;
  label: string;
  licensePlate: string;
} {
  const r: ProtoReader = { buf, view, pos: start, end };
  let id = '';
  let label = '';
  let licensePlate = '';
  while (r.pos < r.end) {
    const tag = readVarint(r);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 2) {
      id = readString(r, readVarint(r));
    } else if (field === 2 && wire === 2) {
      label = readString(r, readVarint(r));
    } else if (field === 3 && wire === 2) {
      licensePlate = readString(r, readVarint(r));
    } else {
      skipField(r, wire);
    }
  }
  return { id, label, licensePlate };
}

function parsePosition(buf: Uint8Array, view: DataView, start: number, end: number): {
  lat: number;
  lng: number;
  bearing: number;
  speedMps: number;
} {
  const r: ProtoReader = { buf, view, pos: start, end };
  let lat = NaN;
  let lng = NaN;
  let bearing = 0;
  let speedMps = 0;
  while (r.pos < r.end) {
    const tag = readVarint(r);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 5 && r.pos + 4 <= r.end) {
      lat = view.getFloat32(r.pos, true);
      r.pos += 4;
    } else if (field === 2 && wire === 5 && r.pos + 4 <= r.end) {
      lng = view.getFloat32(r.pos, true);
      r.pos += 4;
    } else if (field === 3 && wire === 5 && r.pos + 4 <= r.end) {
      bearing = view.getFloat32(r.pos, true);
      r.pos += 4;
    } else if (field === 5 && wire === 5 && r.pos + 4 <= r.end) {
      speedMps = view.getFloat32(r.pos, true);
      r.pos += 4;
    } else {
      skipField(r, wire);
    }
  }
  return { lat, lng, bearing, speedMps };
}

function parseVehiclePosition(
  buf: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  entityId: string,
): RawGtfsVehicle | null {
  const r: ProtoReader = { buf, view, pos: start, end };
  let tripId = '';
  let routeId = '';
  let vehicleId = '';
  let vehicleLabel = '';
  let licensePlate = '';
  let lat = NaN;
  let lng = NaN;
  let bearing = 0;
  let speedMps = 0;
  let timestampSec = 0;

  while (r.pos < r.end) {
    const tag = readVarint(r);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 2) {
      const len = readVarint(r);
      const t = parseTripDescriptor(buf, view, r.pos, Math.min(r.end, r.pos + len));
      tripId = t.tripId;
      routeId = t.routeId;
      r.pos = Math.min(r.end, r.pos + len);
    } else if (field === 2 && wire === 2) {
      const len = readVarint(r);
      const p = parsePosition(buf, view, r.pos, Math.min(r.end, r.pos + len));
      lat = p.lat;
      lng = p.lng;
      bearing = p.bearing;
      speedMps = p.speedMps;
      r.pos = Math.min(r.end, r.pos + len);
    } else if (field === 5 && wire === 0) {
      timestampSec = readVarint(r);
    } else if (field === 8 && wire === 2) {
      const len = readVarint(r);
      const v = parseVehicleDescriptor(buf, view, r.pos, Math.min(r.end, r.pos + len));
      vehicleId = v.id;
      vehicleLabel = v.label;
      licensePlate = v.licensePlate;
      r.pos = Math.min(r.end, r.pos + len);
    } else {
      skipField(r, wire);
    }
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    entityId,
    tripId,
    routeId,
    vehicleId,
    vehicleLabel,
    licensePlate,
    lat,
    lng,
    bearing: Number.isFinite(bearing) ? bearing : 0,
    speedMps: Number.isFinite(speedMps) ? Math.max(0, speedMps) : 0,
    timestampSec,
  };
}

/**
 * Decodes a standard GTFS-Realtime binary FeedMessage (protobuf) directly in the browser.
 */
export function decodeGtfsRtVehicles(buffer: ArrayBuffer): RawGtfsVehicle[] {
  const buf = new Uint8Array(buffer);
  const view = new DataView(buffer, 0, buf.byteLength);
  const root: ProtoReader = { buf, view, pos: 0, end: buf.byteLength };
  const vehicles: RawGtfsVehicle[] = [];

  while (root.pos < root.end) {
    const tag = readVarint(root);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 2 && wire === 2) {
      const len = readVarint(root);
      const entityEnd = Math.min(root.end, root.pos + len);
      const er: ProtoReader = { buf, view, pos: root.pos, end: entityEnd };
      let entityId = '';
      let vehStart = -1;
      let vehEnd = -1;
      while (er.pos < er.end) {
        const etag = readVarint(er);
        const efield = etag >>> 3;
        const ewire = etag & 7;
        if (efield === 1 && ewire === 2) {
          entityId = readString(er, readVarint(er));
        } else if (efield === 4 && ewire === 2) {
          const vlen = readVarint(er);
          vehStart = er.pos;
          vehEnd = Math.min(er.end, er.pos + vlen);
          er.pos = vehEnd;
        } else {
          skipField(er, ewire);
        }
      }
      if (vehStart >= 0 && vehEnd > vehStart) {
        const parsed = parseVehiclePosition(buf, view, vehStart, vehEnd, entityId);
        if (parsed) vehicles.push(parsed);
      }
      root.pos = entityEnd;
    } else {
      skipField(root, wire);
    }
  }

  return vehicles;
}

function getMalaysiaDateParts(now: Date = new Date()): {
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  hour24: number;
  minute: number;
  second: number;
} {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kuala_Lumpur',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(now);
    const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const hour24 = Number(parts.find((p) => p.type === 'hour')?.value ?? '9') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0') % 60;
    const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0') % 60;
    return { dayOfWeek: map[wdStr] ?? 1, hour24, minute, second };
  } catch {
    const d = new Date(now.getTime() + 8 * 3600 * 1000);
    return {
      dayOfWeek: d.getUTCDay(),
      hour24: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    };
  }
}

/**
 * Computes live Universiti Malaya JPPHB shuttle operational status in Malaysia Time (MYT).
 * UM shuttles run Mon–Fri 07:30–18:30 with a Friday Zohor prayer pause from 12:30–14:30.
 */
export function getUmShuttleServiceStatus(now: Date = new Date()): UmShuttleServiceStatus {
  const { dayOfWeek, hour24, minute } = getMalaysiaDateParts(now);
  const mins = hour24 * 60 + minute;

  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return {
      operating: false,
      reason: 'weekend',
      label: 'Weekend · Shuttles off',
      detail: 'UM free shuttles run Mon–Fri 07:30–18:30 (RapidKL T789, T815, LRT & MRT run daily).',
    };
  }
  if (dayOfWeek === 5 && mins >= 12 * 60 + 30 && mins < 14 * 60 + 30) {
    return {
      operating: false,
      reason: 'friday-break',
      label: 'Friday prayer break',
      detail: 'UM shuttles pause 12:30–14:30 MYT on Fridays and resume at 14:30.',
    };
  }
  if (mins < 7 * 60 + 30 || mins >= 18 * 60 + 30) {
    return {
      operating: false,
      reason: 'after-hours',
      label: 'After shuttle hours',
      detail: 'UM shuttles operate Mon–Fri 07:30–18:30 MYT. RapidKL buses & rail run until 23:30+.',
    };
  }
  return {
    operating: true,
    reason: 'operating',
    label: 'Operating now',
    detail: 'Mon–Fri 07:30–18:30 MYT · Schedule-synced positions (official GPS in BusMalaya).',
  };
}

function getRapidKlRailOperating(now: Date = new Date()): { operating: boolean; peak: boolean } {
  const { dayOfWeek, hour24, minute } = getMalaysiaDateParts(now);
  const mins = hour24 * 60 + minute;
  const operating = mins >= 6 * 60 && mins <= 23 * 60 + 55;
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const peak =
    isWeekday && ((mins >= 7 * 60 && mins <= 9 * 60 + 30) || (mins >= 17 * 60 && mins <= 19 * 60 + 30));
  return { operating, peak };
}

function distM(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * 111100 * Math.cos(((a[1] + b[1]) * Math.PI) / 360);
  const dy = (b[1] - a[1]) * 111100;
  return Math.hypot(dx, dy);
}

function bearingDeg(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1e-9) return 0;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

function samplePolylineAtFraction(
  coords: [number, number][],
  fraction: number,
): { coord: [number, number]; bearing: number } {
  if (coords.length === 0) return { coord: [101.6538, 3.1209], bearing: 0 };
  if (coords.length === 1) return { coord: coords[0], bearing: 0 };

  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i += 1) {
    cum.push(cum[i - 1] + distM(coords[i - 1], coords[i]));
  }
  const total = cum[cum.length - 1] || 1;
  const target = Math.max(0, Math.min(1, fraction)) * total;

  let idx = 0;
  while (idx < cum.length - 2 && cum[idx + 1] < target) idx += 1;
  const segLen = Math.max(0.01, cum[idx + 1] - cum[idx]);
  const t = Math.max(0, Math.min(1, (target - cum[idx]) / segLen));
  const a = coords[idx];
  const b = coords[idx + 1];
  return {
    coord: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    bearing: bearingDeg(a, b),
  };
}

function findNearestStop(
  coord: [number, number],
  route: TransitRoute,
  reverse = false,
): { name: string; etaMin: number } {
  const stops = reverse ? route.stops.slice().reverse() : route.stops;
  if (stops.length === 0) return { name: route.name, etaMin: 2 };
  let bestIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < stops.length; i += 1) {
    const d = distM(coord, stops[i].coord);
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    }
  }
  const nextStop = stops[Math.min(stops.length - 1, bestIdx + 1)] ?? stops[bestIdx];
  const speedMpm = route.service_kind === 'rapidkl-rail' ? 680 : 320; // ~40 km/h rail, ~19 km/h urban bus
  const dToNext = distM(coord, nextStop.coord);
  return {
    name: nextStop.name,
    etaMin: Math.max(1, Math.round(dToNext / speedMpm)),
  };
}

function classifyRouteServiceKind(route: TransitRoute): TransitServiceKind {
  if (route.service_kind) return route.service_kind;
  const op = route.operator.toLowerCase();
  if (op.includes('rail') || op.includes('lrt') || op.includes('mrt')) return 'rapidkl-rail';
  if (op.includes('rapidkl')) return 'rapidkl-feeder';
  return 'um-shuttle';
}

function matchGtfsRouteCode(raw: RawGtfsVehicle): 'T789' | 'T815' | null {
  const hay = `${raw.routeId} ${raw.tripId} ${raw.entityId}`.toUpperCase();
  if (/\bT789\b|T7890/.test(hay)) return 'T789';
  if (/\bT815\b|T8150/.test(hay)) return 'T815';
  return null;
}

/**
 * Fetches live RapidKL bus GPS positions from Malaysia's official data.gov.my GTFS-RT API.
 * Never throws: returns an empty array if offline or rate-limited.
 */
export async function fetchLivePrasaranaVehicles(
  transitData: TransitData,
  signal?: AbortSignal,
): Promise<LiveTransitVehicle[]> {
  const routeById = new Map(transitData.routes.map((r) => [r.id, r]));
  const fetched: RawGtfsVehicle[] = [];

  await Promise.all(
    [PRASARANA_GTFS_RT_URLS.rapidBusKl, PRASARANA_GTFS_RT_URLS.mrtFeeder].map(async (url) => {
      try {
        const res = await fetch(url, { signal });
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        const decoded = decodeGtfsRtVehicles(buf);
        fetched.push(...decoded);
      } catch {
        // Offline / transient network errors fall back seamlessly to schedule-live
      }
    }),
  );

  const nowMs = Date.now();
  const out: LiveTransitVehicle[] = [];
  const seen = new Set<string>();

  for (const v of fetched) {
    // Must sit within the broader Klang Valley / UM-KL Sentral corridor
    if (
      v.lat < ATLAS_CORRIDOR_BOUNDS.minLat - 0.015 ||
      v.lat > ATLAS_CORRIDOR_BOUNDS.maxLat + 0.015 ||
      v.lng < ATLAS_CORRIDOR_BOUNDS.minLng - 0.015 ||
      v.lng > ATLAS_CORRIDOR_BOUNDS.maxLng + 0.015
    ) {
      continue;
    }

    const matchedCode = matchGtfsRouteCode(v);
    if (!matchedCode) continue;
    const route = routeById.get(matchedCode);
    if (!route) continue;

    const uid = `gps-${matchedCode}-${v.vehicleId || v.entityId}`;
    if (seen.has(uid)) continue;
    seen.add(uid);

    const nearest = findNearestStop([v.lng, v.lat], route);
    out.push({
      id: uid,
      routeId: route.id,
      routeCode: route.code,
      routeColor: route.color,
      serviceKind: 'rapidkl-feeder',
      vehicleLabel: v.licensePlate || v.vehicleLabel || v.vehicleId || `${route.code} Bus`,
      lng: v.lng,
      lat: v.lat,
      bearing: v.bearing,
      speedKmh: Math.round(v.speedMps * 3.6),
      nextStopName: nearest.name,
      etaMin: nearest.etaMin,
      directionLabel: route.name,
      telemetryMode: 'live-gps',
      updatedAtMs: v.timestampSec > 0 ? v.timestampSec * 1000 : nowMs,
    });
  }

  return out;
}

/**
 * Generates MYT timetable-synced live vehicles for LRT/MRT trains, UM free shuttles,
 * and fallback RapidKL feeders (when no active GPS vehicle was matched for that feeder).
 */
export function buildScheduleSyncedVehicles(
  transitData: TransitData,
  liveGpsVehicles: LiveTransitVehicle[],
  now: Date = new Date(),
): LiveTransitVehicle[] {
  const nowMs = now.getTime();
  const { hour24, minute, second } = getMalaysiaDateParts(now);
  const clockSec = hour24 * 3600 + minute * 60 + second;
  const umStatus = getUmShuttleServiceStatus(now);
  const railStatus = getRapidKlRailOperating(now);

  const lineCoordsById = new Map<string, [number, number][]>();
  for (const f of transitData.geojson.features) {
    const id = String((f.properties as Record<string, unknown> | null)?.id ?? '');
    if (f.geometry.type === 'LineString') {
      lineCoordsById.set(id, f.geometry.coordinates as [number, number][]);
    }
  }

  const liveRouteIds = new Set(liveGpsVehicles.map((v) => v.routeId));
  const result: LiveTransitVehicle[] = [...liveGpsVehicles];

  for (let rIdx = 0; rIdx < transitData.routes.length; rIdx += 1) {
    const route = transitData.routes[rIdx];
    const kind = classifyRouteServiceKind(route);
    const coords = lineCoordsById.get(route.id) ?? route.stops.map((s) => s.coord);
    if (coords.length < 2) continue;

    if (kind === 'rapidkl-feeder' && liveRouteIds.has(route.id)) {
      // Already have genuine live GPS buses for this RapidKL feeder!
      continue;
    }

    if (kind === 'um-shuttle') {
      if (!umStatus.operating) continue;
      // 1 active bus per loop (2 on AB/BA) advancing smoothly along the loop
      const count = route.id === 'UM-AB' || route.id === 'UM-BA' ? 2 : 1;
      const cycleSec = Math.max(600, route.headway_min * 60 * count);
      for (let i = 0; i < count; i += 1) {
        const phase = ((clockSec + rIdx * 173 + i * (cycleSec / count)) % cycleSec) / cycleSec;
        const sample = samplePolylineAtFraction(coords, phase);
        const nearest = findNearestStop(sample.coord, route);
        result.push({
          id: `sched-${route.id}-${i + 1}`,
          routeId: route.id,
          routeCode: route.code,
          routeColor: route.color,
          serviceKind: 'um-shuttle',
          vehicleLabel: `UM Shuttle ${route.code}${count > 1 ? ` #${i + 1}` : ''}`,
          lng: sample.coord[0],
          lat: sample.coord[1],
          bearing: sample.bearing,
          speedKmh: 22,
          nextStopName: nearest.name,
          etaMin: nearest.etaMin,
          directionLabel: route.name,
          telemetryMode: 'schedule-eta',
          updatedAtMs: nowMs,
        });
      }
      continue;
    }

    if (kind === 'rapidkl-feeder') {
      // RapidKL feeders operate 06:00–23:30 MYT daily
      if (!railStatus.operating) continue;
      const cycleSec = Math.max(720, route.headway_min * 60);
      const phase = ((clockSec + rIdx * 211) % cycleSec) / cycleSec;
      const sample = samplePolylineAtFraction(coords, phase);
      const nearest = findNearestStop(sample.coord, route);
      result.push({
        id: `sched-${route.id}-1`,
        routeId: route.id,
        routeCode: route.code,
        routeColor: route.color,
        serviceKind: 'rapidkl-feeder',
        vehicleLabel: `RapidKL ${route.code}`,
        lng: sample.coord[0],
        lat: sample.coord[1],
        bearing: sample.bearing,
        speedKmh: 26,
        nextStopName: nearest.name,
        etaMin: nearest.etaMin,
        directionLabel: route.name,
        telemetryMode: 'schedule-live',
        updatedAtMs: nowMs,
      });
      continue;
    }

    if (kind === 'rapidkl-rail') {
      if (!railStatus.operating) continue;
      // Bidirectional trains (toward KL Sentral + toward PJ / Subang / Kwasa)
      const headwaySec = (railStatus.peak ? 4 : 7) * 60;
      const corridorTripSec = route.id === 'LRT-KJ' ? 660 : 540; // ~11 min KJ, ~9 min KG
      const trainsPerDir = railStatus.peak ? 2 : 1;

      for (const dir of ['outbound', 'inbound'] as const) {
        const dirCoords = dir === 'outbound' ? coords : coords.slice().reverse();
        const dirLabel =
          dir === 'outbound'
            ? route.id === 'LRT-KJ'
              ? 'Toward KL Sentral (Gombak)'
              : 'Toward KL Sentral (Kajang)'
            : route.id === 'LRT-KJ'
              ? 'Toward Asia Jaya (Putra Heights)'
              : 'Toward Phileo Damansara (Kwasa)';

        for (let i = 0; i < trainsPerDir; i += 1) {
          const offset = dir === 'outbound' ? 0 : headwaySec * 0.5;
          const phase =
            ((clockSec + offset + i * headwaySec) % corridorTripSec) / corridorTripSec;
          const sample = samplePolylineAtFraction(dirCoords, phase);
          const nearest = findNearestStop(sample.coord, route, dir === 'inbound');
          result.push({
            id: `rail-${route.id}-${dir}-${i + 1}`,
            routeId: route.id,
            routeCode: route.code,
            routeColor: route.color,
            serviceKind: 'rapidkl-rail',
            vehicleLabel: `${route.code} Train`,
            lng: sample.coord[0],
            lat: sample.coord[1],
            bearing: sample.bearing,
            speedKmh: 48,
            nextStopName: nearest.name,
            etaMin: nearest.etaMin,
            directionLabel: dirLabel,
            telemetryMode: 'schedule-live',
            updatedAtMs: nowMs,
          });
        }
      }
    }
  }

  return result;
}

/**
 * Converts live vehicles into a MapLibre GeoJSON FeatureCollection for smooth canvas rendering.
 */
export function liveVehiclesToGeoJson(
  vehicles: LiveTransitVehicle[],
  highlightedRouteId: string | null,
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: vehicles.map((v) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
      properties: {
        id: v.id,
        routeId: v.routeId,
        routeCode: v.routeCode,
        routeColor: v.routeColor,
        serviceKind: v.serviceKind,
        vehicleLabel: v.vehicleLabel,
        bearing: v.bearing,
        speedKmh: v.speedKmh,
        nextStopName: v.nextStopName,
        etaMin: v.etaMin,
        directionLabel: v.directionLabel,
        telemetryMode: v.telemetryMode,
        isLiveGps: v.telemetryMode === 'live-gps' ? 1 : 0,
        isHighlighted: highlightedRouteId && highlightedRouteId === v.routeId ? 1 : 0,
      },
    })),
  };
}
