import { distMeters } from '../routing/pathfinder';
import type { CommunityPlace } from '../types/community';
import type { ComputedRoute } from '../types/map';

export interface RouteScenicSight {
  id: string;
  name: string;
  categoryLabel: string;
  note: string;
  coord: [number, number];
  distanceFromRouteM: number;
  alongRouteM: number;
  stepIndex: number;
}

interface ScenicCandidate {
  id: string;
  name: string;
  categoryLabel: string;
  note: string;
  coord: [number, number];
}

const CURATED_SCENIC_SIGHTS: readonly ScenicCandidate[] = [
  {
    id: 'scenic_tasik_varsiti',
    name: 'Tasik Varsiti',
    categoryLabel: 'Lakeside Park',
    note: 'Shaded lakeside promenade & water reflection views',
    coord: [101.657405, 3.119236],
  },
  {
    id: 'scenic_varsity_deck',
    name: 'Tasik Varsiti Lakeside Deck',
    categoryLabel: 'Viewpoint',
    note: 'Timber boardwalk overlooking the lake & DTC',
    coord: [101.65685, 3.11955],
  },
  {
    id: 'scenic_rimba_ilmu',
    name: 'Rimba Ilmu Botanic Garden',
    categoryLabel: 'Botanic Trail',
    note: '80-hectare tropical rain-forest conservatory & canopy',
    coord: [101.657283, 3.130983],
  },
  {
    id: 'scenic_dtc_plaza',
    name: 'Dewan Tunku Canselor Plaza',
    categoryLabel: 'Campus Landmark',
    note: 'Historic convocation hall terrace & tree-lined plaza',
    coord: [101.656602, 3.121467],
  },
  {
    id: 'scenic_rumah_universiti',
    name: 'Rumah Universiti Garden',
    categoryLabel: 'Shaded Grove',
    note: 'Quiet hillside garden grove north of Chancellery',
    coord: [101.657188, 3.122382],
  },
  {
    id: 'scenic_asian_art_museum',
    name: 'Museum of Asian Art Courtyard',
    categoryLabel: 'Cultural Spot',
    note: 'Art ceramics sculpture garden near the central ring',
    coord: [101.653154, 3.118223],
  },
  {
    id: 'scenic_um_gallery',
    name: 'Chancellery Tower Plaza',
    categoryLabel: 'Skyline Terrace',
    note: 'Elevated view across Tasik Varsiti and Bangsar South',
    coord: [101.657623, 3.120314],
  },
  {
    id: 'scenic_arena_field',
    name: 'UM Arena & Varsity Pitch',
    categoryLabel: 'Open Green',
    note: 'Expansive turf field & shaded perimeter jogging loop',
    coord: [101.65845, 3.12925],
  },
  {
    id: 'scenic_taman_rimba_ridge',
    name: 'KK8–Rimba Canopy Walkway',
    categoryLabel: 'Forest Ridge',
    note: 'Cool elevated tree corridor beside Rimba Ilmu slope',
    coord: [101.6524, 3.1291],
  },
  {
    id: 'scenic_taman_jaya',
    name: 'Taman Jaya Lake Park',
    categoryLabel: 'Corridor Park',
    note: 'Leafy lakeside park trail along the LRT corridor',
    coord: [101.6486, 3.1055],
  },
];

const SCENIC_PLACE_REGEX =
  /\b(tasik|varsiti|rimba ilmu|botanic|conservatory|garden|park|taman|lake|museum|muzium|gallery|galeri|art|arena|green|arboretum|courtyard|plaza)\b/i;

function computeCentroid(geometry: GeoJSON.Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  let ring: number[][] | null = null;
  if (geometry.type === 'Point') {
    return [geometry.coordinates[0], geometry.coordinates[1]];
  }
  if (geometry.type === 'Polygon' && geometry.coordinates[0]?.length) {
    ring = geometry.coordinates[0];
  } else if (geometry.type === 'MultiPolygon' && geometry.coordinates[0]?.[0]?.length) {
    ring = geometry.coordinates[0][0];
  } else if (geometry.type === 'LineString' && geometry.coordinates.length) {
    ring = geometry.coordinates;
  }
  if (!ring || ring.length === 0) return null;
  let sumX = 0;
  let sumY = 0;
  for (const pt of ring) {
    sumX += pt[0];
    sumY += pt[1];
  }
  return [sumX / ring.length, sumY / ring.length];
}

function projectToPolyline(
  pt: [number, number],
  coords: [number, number][],
  cumDists: number[],
): { distanceM: number; alongM: number } {
  const cosLat = Math.cos((pt[1] * Math.PI) / 180);
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * cosLat;

  let bestDist = Infinity;
  let bestAlong = 0;

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    const ax = (a[0] - pt[0]) * metersPerDegLon;
    const ay = (a[1] - pt[1]) * metersPerDegLat;
    const bx = (b[0] - pt[0]) * metersPerDegLon;
    const by = (b[1] - pt[1]) * metersPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const dist = Math.hypot(px, py);
    if (dist < bestDist) {
      bestDist = dist;
      const segLen = Math.max(0, (cumDists[i + 1] ?? cumDists[i]) - cumDists[i]);
      bestAlong = cumDists[i] + segLen * t;
    }
  }
  return { distanceM: bestDist, alongM: bestAlong };
}

/**
 * Finds notable scenic spots (lakes, gardens, groves, plazas, museums, corridor parks)
 * situated right alongside a computed scenic route and links each sight to the nearest route step.
 */
export function findRouteScenicSights(
  route: ComputedRoute | null,
  communityPlaces: CommunityPlace[] = [],
  parksGeo?: GeoJSON.FeatureCollection,
  waterGeo?: GeoJSON.FeatureCollection,
  maxDistanceM = 145,
): RouteScenicSight[] {
  if (!route || route.coordinates.length < 2 || route.steps.length === 0) return [];

  const coords = route.coordinates;
  const cumDists: number[] = [0];
  for (let i = 1; i < coords.length; i += 1) {
    cumDists.push(cumDists[i - 1] + distMeters(coords[i - 1], coords[i]));
  }

  const candidates: ScenicCandidate[] = [...CURATED_SCENIC_SIGHTS];

  for (const pl of communityPlaces) {
    if (pl.status === 'rejected') continue;
    const hay = `${pl.name} ${pl.description || ''} ${pl.floorNote || ''}`;
    if (!SCENIC_PLACE_REGEX.test(hay)) continue;
    candidates.push({
      id: `pl_${pl.id}`,
      name: pl.name,
      categoryLabel: pl.floorNote || 'Campus Spot',
      note: pl.description || 'Scenic spot along campus green path',
      coord: [pl.lng, pl.lat],
    });
  }

  const addGeoCollection = (fc: GeoJSON.FeatureCollection | undefined, fallbackLabel: string) => {
    if (!fc) return;
    for (let i = 0; i < fc.features.length; i += 1) {
      const f = fc.features[i];
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const rawName = String(props.name || '').trim();
      if (!rawName || rawName.length < 3 || /^park$|^pond$|^water$/i.test(rawName)) continue;
      const center = computeCentroid(f.geometry);
      if (!center) continue;
      candidates.push({
        id: `ctx_${fallbackLabel.toLowerCase()}_${i}`,
        name: rawName,
        categoryLabel: fallbackLabel,
        note: `${fallbackLabel} beside your scenic path`,
        coord: center,
      });
    }
  };

  addGeoCollection(waterGeo, 'Lakeside');
  addGeoCollection(parksGeo, 'Green Park');

  // Deduplicate candidates within 85m (curated sights keep priority)
  const deduped: ScenicCandidate[] = [];
  for (const cand of candidates) {
    const norm = cand.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const duplicate = deduped.some((kept) => {
      const keptNorm = kept.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      return (
        norm === keptNorm ||
        norm.includes(keptNorm) ||
        keptNorm.includes(norm) ||
        distMeters(kept.coord, cand.coord) < 85
      );
    });
    if (!duplicate) deduped.push(cand);
  }

  const matched: RouteScenicSight[] = [];
  for (const cand of deduped) {
    const proj = projectToPolyline(cand.coord, coords, cumDists);
    if (proj.distanceM > maxDistanceM) continue;

    // Bind to nearest route step so it highlights cleanly inline with that step
    let bestStepIdx = 0;
    let bestStepDist = Infinity;
    for (let i = 0; i < route.steps.length; i += 1) {
      const d = distMeters(cand.coord, route.steps[i].coord);
      if (d < bestStepDist) {
        bestStepDist = d;
        bestStepIdx = i;
      }
    }

    matched.push({
      id: cand.id,
      name: cand.name,
      categoryLabel: cand.categoryLabel,
      note: cand.note,
      coord: cand.coord,
      distanceFromRouteM: Math.round(proj.distanceM),
      alongRouteM: Math.round(proj.alongM),
      stepIndex: bestStepIdx,
    });
  }

  matched.sort((a, b) => a.alongRouteM - b.alongRouteM || a.distanceFromRouteM - b.distanceFromRouteM);
  return matched.slice(0, 6);
}
