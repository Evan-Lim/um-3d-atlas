import type { ElevationGridData } from '../types/map';

export interface RasterOverlayBundle {
  url: string;
  coordinates: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function sampleGridBilinear(grid: ElevationGridData, u: number, v: number): number {
  const c0 = Math.min(grid.cols - 2, Math.max(0, Math.floor(u)));
  const r0 = Math.min(grid.rows - 2, Math.max(0, Math.floor(v)));
  const tx = clamp01(u - c0);
  const ty = clamp01(v - r0);
  const scale = grid.scale || 10;

  const z00 = grid.values[r0 * grid.cols + c0] / scale;
  const z10 = grid.values[r0 * grid.cols + (c0 + 1)] / scale;
  const z01 = grid.values[(r0 + 1) * grid.cols + c0] / scale;
  const z11 = grid.values[(r0 + 1) * grid.cols + (c0 + 1)] / scale;

  const z0 = z00 + (z10 - z00) * tx;
  const z1 = z01 + (z11 - z01) * tx;
  return z0 + (z1 - z0) * ty;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Cartographic hypsometric elevation color stops (t in 0..1)
const ELEVATION_STOPS_LIGHT: readonly [number, number, number, number][] = [
  [0.0, 56, 142, 168],   // ~27m lowland lake basin (teal-blue)
  [0.2, 82, 168, 126],   // ~44m lush campus valley (meadow green)
  [0.45, 166, 200, 114], // ~65m mid-campus terraces (sage-lime)
  [0.7, 232, 184, 96],   // ~86m upper slopes (warm ochre)
  [0.88, 214, 122, 82],  // ~101m Bukit Cinta ridges (terracotta)
  [1.0, 178, 86, 74],    // ~112m summit crest (deep ridge)
];

const ELEVATION_STOPS_DARK: readonly [number, number, number, number][] = [
  [0.0, 36, 116, 152],
  [0.2, 46, 146, 110],
  [0.45, 126, 166, 86],
  [0.7, 204, 156, 74],
  [0.88, 210, 114, 78],
  [1.0, 224, 146, 134],
];

function sampleColorRamp(
  stops: readonly [number, number, number, number][],
  t: number,
): [number, number, number] {
  const ct = clamp01(t);
  for (let i = 1; i < stops.length; i += 1) {
    if (ct <= stops[i][0]) {
      const prev = stops[i - 1];
      const next = stops[i];
      const localT = (ct - prev[0]) / Math.max(1e-6, next[0] - prev[0]);
      return [
        Math.round(lerp(prev[1], next[1], localT)),
        Math.round(lerp(prev[2], next[2], localT)),
        Math.round(lerp(prev[3], next[3], localT)),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

function getOverlayCorners(
  grid: ElevationGridData,
): RasterOverlayBundle['coordinates'] {
  // MapLibre image source corners: top-left, top-right, bottom-right, bottom-left
  return [
    [grid.minLon, grid.maxLat],
    [grid.maxLon, grid.maxLat],
    [grid.maxLon, grid.minLat],
    [grid.minLon, grid.minLat],
  ];
}

function computeHillshadeScalar(
  grid: ElevationGridData,
  u: number,
  v: number,
  cellSizeM: number,
): number {
  const du = 0.5;
  const dv = 0.5;
  const zW = sampleGridBilinear(grid, Math.max(0, u - du), v);
  const zE = sampleGridBilinear(grid, Math.min(grid.cols - 1, u + du), v);
  const zS = sampleGridBilinear(grid, u, Math.max(0, v - dv));
  const zN = sampleGridBilinear(grid, u, Math.min(grid.rows - 1, v + dv));

  const dzdx = (zE - zW) / (2 * du * cellSizeM);
  const dzdy = (zN - zS) / (2 * dv * cellSizeM);

  // NW illumination vector (azimuth 315 deg, altitude 42 deg), exaggerated gently for campus hills
  const exaggeration = 2.4;
  const nx = -dzdx * exaggeration;
  const ny = -dzdy * exaggeration;
  const nz = 1.0;
  const nLen = Math.hypot(nx, ny, nz);

  const lx = -0.525;
  const ly = 0.525;
  const lz = 0.669;
  const dot = (nx * lx + ny * ly + nz * lz) / nLen;
  return clamp01(dot);
}

/**
 * Generates a smooth hypsometric elevation color-relief overlay PNG data URL
 * directly from UM's pre-baked DEM grid (zero external tile dependencies).
 */
export function buildElevationReliefOverlay(
  grid: ElevationGridData,
  darkMode: boolean,
): RasterOverlayBundle | null {
  if (typeof document === 'undefined' || grid.cols < 2 || grid.rows < 2) return null;

  const width = 420;
  const height = 340;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const spanM = Math.max(1, grid.maxM - grid.minM);
  const stops = darkMode ? ELEVATION_STOPS_DARK : ELEVATION_STOPS_LIGHT;
  const cellM =
    (((grid.maxLon - grid.minLon) * 111100) / Math.max(1, grid.cols - 1));

  for (let py = 0; py < height; py += 1) {
    // Canvas y=0 is top (maxLat -> row = rows - 1)
    const v = (1 - py / (height - 1)) * (grid.rows - 1);
    for (let px = 0; px < width; px += 1) {
      const u = (px / (width - 1)) * (grid.cols - 1);
      const z = sampleGridBilinear(grid, u, v);
      const t = (z - grid.minM) / spanM;
      const [r, g, b] = sampleColorRamp(stops, t);

      // Gentle hillshade relief modulation for immediate 3D landform clarity
      const shade = computeHillshadeScalar(grid, u, v, cellM);
      const lum = 0.82 + shade * 0.30;

      const idx = (py * width + px) * 4;
      data[idx] = Math.min(255, Math.round(r * lum));
      data[idx + 1] = Math.min(255, Math.round(g * lum));
      data[idx + 2] = Math.min(255, Math.round(b * lum));
      data[idx + 3] = darkMode ? 128 : 134;
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    url: canvas.toDataURL('image/png'),
    coordinates: getOverlayCorners(grid),
  };
}

function computeSlopeAndShade(
  grid: ElevationGridData,
  u: number,
  v: number,
  cellSizeM: number,
): { shade: number; slopePct: number; dzdx: number; dzdy: number } {
  const du = 0.5;
  const dv = 0.5;
  const zW = sampleGridBilinear(grid, Math.max(0, u - du), v);
  const zE = sampleGridBilinear(grid, Math.min(grid.cols - 1, u + du), v);
  const zS = sampleGridBilinear(grid, u, Math.max(0, v - dv));
  const zN = sampleGridBilinear(grid, u, Math.min(grid.rows - 1, v + dv));

  const dzdx = (zE - zW) / (2 * du * cellSizeM);
  const dzdy = (zN - zS) / (2 * dv * cellSizeM);
  const slopePct = Math.hypot(dzdx, dzdy) * 100;

  const exaggeration = 2.4;
  const nx = -dzdx * exaggeration;
  const ny = -dzdy * exaggeration;
  const nz = 1.0;
  const nLen = Math.hypot(nx, ny, nz);

  const lx = -0.525;
  const ly = 0.525;
  const lz = 0.669;
  const dot = (nx * lx + ny * ly + nz * lz) / nLen;
  return { shade: clamp01(dot), slopePct, dzdx, dzdy };
}

export interface TerrainSlopeSample {
  elevationM: number;
  slopePct: number;
  gradeTier: 'flat' | 'moderate' | 'steep';
  gradeLabel: string;
  gradeColor: string;
  walkNote: string;
}

/**
 * Samples bilinear elevation and walkability slope grade (%) at any coordinate on the UM DEM.
 */
export function sampleTerrainSlopeAtCoord(
  coord: [number, number],
  grid: ElevationGridData | null,
): TerrainSlopeSample | null {
  if (!grid || grid.cols < 2 || grid.rows < 2) return null;
  const [lon, lat] = coord;
  if (lon < grid.minLon || lon > grid.maxLon || lat < grid.minLat || lat > grid.maxLat) {
    return null;
  }
  const u = ((lon - grid.minLon) / (grid.maxLon - grid.minLon)) * (grid.cols - 1);
  const v = ((lat - grid.minLat) / (grid.maxLat - grid.minLat)) * (grid.rows - 1);
  const cellM = ((grid.maxLon - grid.minLon) * 111100) / Math.max(1, grid.cols - 1);

  const elevationM = Number(sampleGridBilinear(grid, u, v).toFixed(1));
  const { slopePct } = computeSlopeAndShade(grid, u, v, cellM);
  const roundedSlope = Number(slopePct.toFixed(1));

  if (roundedSlope >= 8) {
    return {
      elevationM,
      slopePct: roundedSlope,
      gradeTier: 'steep',
      gradeLabel: 'Steep Climb',
      gradeColor: '#d93025',
      walkNote: 'Noticeable campus hill — consider UM shuttle or step-free bypass',
    };
  }
  if (roundedSlope >= 4) {
    return {
      elevationM,
      slopePct: roundedSlope,
      gradeTier: 'moderate',
      gradeLabel: 'Moderate Grade',
      gradeColor: '#e37400',
      walkNote: 'Gentle campus incline — comfortable walk, brisk climb on bike',
    };
  }
  return {
    elevationM,
    slopePct: roundedSlope,
    gradeTier: 'flat',
    gradeLabel: 'Flat / Accessible',
    gradeColor: '#1e8e3e',
    walkNote: 'Level terrain — easy for walking, cycling, and wheelchairs',
  };
}

/**
 * Key named Universiti Malaya topographic landmarks (peaks, ridges & valley basins)
 * displayed as crisp cartographic elevation pins when Topography mode is enabled.
 */
export function buildTopographyPeaksGeoJson(
  grid: ElevationGridData | null,
): GeoJSON.FeatureCollection {
  const landmarks: readonly {
    id: string;
    name: string;
    kind: 'peak' | 'valley';
    coord: [number, number];
  }[] = [
    { id: 'topo-bukit-cinta', name: 'Bukit Cinta Crest', kind: 'peak', coord: [101.6558, 3.1288] },
    { id: 'topo-rimba-ridge', name: 'Rimba Ilmu Ridge', kind: 'peak', coord: [101.6562, 3.1322] },
    { id: 'topo-kk12-hill', name: 'KK12 Hillside', kind: 'peak', coord: [101.6604, 3.1248] },
    { id: 'topo-api-crest', name: 'API Upper Terrace', kind: 'peak', coord: [101.6584, 3.1314] },
    { id: 'topo-fsktm-rise', name: 'FSKTM / KK8 Slope', kind: 'peak', coord: [101.6502, 3.1292] },
    { id: 'topo-tasik-basin', name: 'Tasik Varsiti Basin', kind: 'valley', coord: [101.6556, 3.1219] },
    { id: 'topo-ummc-low', name: 'Pantai Valley Low', kind: 'valley', coord: [101.6542, 3.1128] },
    { id: 'topo-damansara-crest', name: 'Damansara Heights Ridge', kind: 'peak', coord: [101.6612, 3.1482] },
    { id: 'topo-bangsar-ridge', name: 'Bangsar Ridge', kind: 'peak', coord: [101.6728, 3.1328] },
    { id: 'topo-bukit-pantai', name: 'Bukit Pantai Slope', kind: 'peak', coord: [101.6678, 3.1225] },
    { id: 'topo-klang-valley', name: 'Klang River Valley', kind: 'valley', coord: [101.6752, 3.1165] },
    { id: 'topo-kl-sentral-basin', name: 'KL Sentral Basin', kind: 'valley', coord: [101.6860, 3.1340] },
  ];

  return {
    type: 'FeatureCollection',
    features: landmarks.map((lm) => {
      const sample = sampleTerrainSlopeAtCoord(lm.coord, grid);
      const elevStr = sample ? `${Math.round(sample.elevationM)}m` : '';
      const marker = lm.kind === 'peak' ? '▲' : '▼';
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: lm.coord },
        properties: {
          id: lm.id,
          name: lm.name,
          kind: lm.kind,
          elevationM: sample?.elevationM ?? 0,
          label: elevStr ? `${marker} ${lm.name} · ${elevStr}` : `${marker} ${lm.name}`,
        },
      };
    }),
  };
}

/**
 * Generates an actionable topographic relief + walkability slope-grade overlay:
 * flat/accessible terrain (<4% subtle emerald), moderate hills (4–8% warm amber),
 * and steep climbs (>8% coral-red) blended cleanly with directional hillshade.
 */
export function buildTopographyHillshadeOverlay(
  grid: ElevationGridData,
  darkMode: boolean,
): RasterOverlayBundle | null {
  if (typeof document === 'undefined' || grid.cols < 2 || grid.rows < 2) return null;

  const width = 420;
  const height = 340;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const cellM =
    (((grid.maxLon - grid.minLon) * 111100) / Math.max(1, grid.cols - 1));

  for (let py = 0; py < height; py += 1) {
    const v = (1 - py / (height - 1)) * (grid.rows - 1);
    for (let px = 0; px < width; px += 1) {
      const u = (px / (width - 1)) * (grid.cols - 1);
      const { shade, slopePct } = computeSlopeAndShade(grid, u, v, cellM);
      const idx = (py * width + px) * 4;

      // Blend walkability slope-grade color with subtle directional hillshade
      const lum = 0.8 + shade * 0.34;
      let r: number;
      let g: number;
      let b: number;
      let alpha: number;

      if (slopePct >= 8.0) {
        // Steep climb (>8%): coral-red
        const t = clamp01((slopePct - 8.0) / 8.0);
        r = Math.round(lerp(234, 217, t) * lum);
        g = Math.round(lerp(88, 48, t) * lum);
        b = Math.round(lerp(62, 37, t) * lum);
        alpha = darkMode ? Math.round(lerp(116, 152, t)) : Math.round(lerp(114, 150, t));
      } else if (slopePct >= 4.0) {
        // Moderate incline (4–8%): warm amber
        const t = clamp01((slopePct - 4.0) / 4.0);
        r = Math.round(lerp(244, 235, t) * lum);
        g = Math.round(lerp(196, 134, t) * lum);
        b = Math.round(lerp(72, 38, t) * lum);
        alpha = darkMode ? Math.round(lerp(74, 114, t)) : Math.round(lerp(72, 112, t));
      } else {
        // Gentle / flat (<4%): soft green-teal walkability tint + subtle hillshade
        const t = clamp01(slopePct / 4.0);
        r = Math.round(lerp(34, 116, t) * lum);
        g = Math.round(lerp(168, 198, t) * lum);
        b = Math.round(lerp(112, 112, t) * lum);
        alpha = darkMode ? Math.round(lerp(42, 68, t)) : Math.round(lerp(40, 66, t));
      }

      data[idx] = Math.min(255, r);
      data[idx + 1] = Math.min(255, g);
      data[idx + 2] = Math.min(255, b);
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    url: canvas.toDataURL('image/png'),
    coordinates: getOverlayCorners(grid),
  };
}

// Marching-squares lookup table for 4 cell edges:
// 0 = bottom (c0,r0)-(c1,r0), 1 = right (c1,r0)-(c1,r1), 2 = top (c1,r1)-(c0,r1), 3 = left (c0,r1)-(c0,r0)
const MS_TABLE: Record<number, [number, number][]> = {
  1: [[3, 0]],
  2: [[0, 1]],
  3: [[3, 1]],
  4: [[1, 2]],
  5: [[3, 2], [0, 1]],
  6: [[0, 2]],
  7: [[3, 2]],
  8: [[2, 3]],
  9: [[0, 2]],
  10: [[0, 3], [1, 2]],
  11: [[1, 2]],
  12: [[1, 3]],
  13: [[0, 1]],
  14: [[3, 0]],
};

function pointKey(pt: [number, number]): string {
  return `${Math.round(pt[0] * 1e6)},${Math.round(pt[1] * 1e6)}`;
}

/**
 * Chains raw marching-squares segments into smooth continuous polylines so
 * MapLibre line labels render cleanly along elevation contours.
 */
function stitchSegments(segments: [[number, number], [number, number]][]): [number, number][][] {
  const adjacency = new Map<string, number[]>();
  const used = new Uint8Array(segments.length);

  const addEnd = (key: string, segIdx: number) => {
    const arr = adjacency.get(key);
    if (arr) arr.push(segIdx);
    else adjacency.set(key, [segIdx]);
  };

  for (let i = 0; i < segments.length; i += 1) {
    addEnd(pointKey(segments[i][0]), i);
    addEnd(pointKey(segments[i][1]), i);
  }

  const lines: [number, number][][] = [];

  for (let i = 0; i < segments.length; i += 1) {
    if (used[i]) continue;
    used[i] = 1;
    const chain: [number, number][] = [segments[i][0], segments[i][1]];

    // Extend forward
    while (true) {
      const tailKey = pointKey(chain[chain.length - 1]);
      const candidates = adjacency.get(tailKey);
      let nextIdx = -1;
      if (candidates) {
        for (const c of candidates) {
          if (!used[c]) {
            nextIdx = c;
            break;
          }
        }
      }
      if (nextIdx < 0) break;
      used[nextIdx] = 1;
      const [a, b] = segments[nextIdx];
      chain.push(pointKey(a) === tailKey ? b : a);
    }

    // Extend backward
    while (true) {
      const headKey = pointKey(chain[0]);
      const candidates = adjacency.get(headKey);
      let prevIdx = -1;
      if (candidates) {
        for (const c of candidates) {
          if (!used[c]) {
            prevIdx = c;
            break;
          }
        }
      }
      if (prevIdx < 0) break;
      used[prevIdx] = 1;
      const [a, b] = segments[prevIdx];
      chain.unshift(pointKey(a) === headKey ? b : a);
    }

    if (chain.length >= 2) {
      lines.push(chain);
    }
  }

  return lines;
}

/**
 * Generates real topographic contour lines (5m minor, 10m labeled major index contours)
 * directly from UM's pre-baked elevation DEM via marching squares.
 */
export function generateTopographicContours(
  grid: ElevationGridData,
  minorIntervalM = 5,
  majorIntervalM = 10,
): GeoJSON.FeatureCollection {
  if (!grid || grid.cols < 2 || grid.rows < 2) {
    return { type: 'FeatureCollection', features: [] };
  }

  const scale = grid.scale || 10;
  const cols = grid.cols;
  const rows = grid.rows;
  const dLon = (grid.maxLon - grid.minLon) / (cols - 1);
  const dLat = (grid.maxLat - grid.minLat) / (rows - 1);

  const startLevel = Math.ceil(grid.minM / minorIntervalM) * minorIntervalM;
  const endLevel = Math.floor(grid.maxM / minorIntervalM) * minorIntervalM;

  const features: GeoJSON.Feature[] = [];

  for (let level = startLevel; level <= endLevel; level += minorIntervalM) {
    const segments: [[number, number], [number, number]][] = [];

    for (let r = 0; r < rows - 1; r += 1) {
      const lat0 = grid.minLat + r * dLat;
      const lat1 = grid.minLat + (r + 1) * dLat;
      for (let c = 0; c < cols - 1; c += 1) {
        const z0 = grid.values[r * cols + c] / scale;         // bottom-left
        const z1 = grid.values[r * cols + (c + 1)] / scale;   // bottom-right
        const z2 = grid.values[(r + 1) * cols + (c + 1)] / scale; // top-right
        const z3 = grid.values[(r + 1) * cols + c] / scale;   // top-left

        let mask = 0;
        if (z0 >= level) mask |= 1;
        if (z1 >= level) mask |= 2;
        if (z2 >= level) mask |= 4;
        if (z3 >= level) mask |= 8;

        const pairs = MS_TABLE[mask];
        if (!pairs) continue;

        const lon0 = grid.minLon + c * dLon;
        const lon1 = grid.minLon + (c + 1) * dLon;

        const edgePoint = (edge: number): [number, number] => {
          if (edge === 0) {
            const t = clamp01((level - z0) / (z1 - z0 || 1e-6));
            return [lon0 + (lon1 - lon0) * t, lat0];
          }
          if (edge === 1) {
            const t = clamp01((level - z1) / (z2 - z1 || 1e-6));
            return [lon1, lat0 + (lat1 - lat0) * t];
          }
          if (edge === 2) {
            const t = clamp01((level - z3) / (z2 - z3 || 1e-6));
            return [lon0 + (lon1 - lon0) * t, lat1];
          }
          const t = clamp01((level - z0) / (z3 - z0 || 1e-6));
          return [lon0, lat0 + (lat1 - lat0) * t];
        };

        for (const [eA, eB] of pairs) {
          segments.push([edgePoint(eA), edgePoint(eB)]);
        }
      }
    }

    const stitched = stitchSegments(segments);
    const isMajor = level % majorIntervalM === 0;
    for (const coords of stitched) {
      features.push({
        type: 'Feature',
        properties: {
          elevationM: level,
          isMajor,
          label: `${level}m`,
        },
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
      });
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
