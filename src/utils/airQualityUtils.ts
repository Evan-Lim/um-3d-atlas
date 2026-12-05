import type {
  AirQualityGridSample,
  AqiCategory,
  AqiHourlyPoint,
  CampusAirQualityReport,
} from '../types/community';
import type { RasterOverlayBundle } from './terrainOverlays';

// 9-point expanded corridor grid spanning UM → PJ / Phileo → Bangsar / Mid Valley → KL Sentral
const UM_AQI_SAMPLE_POINTS: readonly {
  name: string;
  lat: number;
  lng: number;
  greenBias: number;
}[] = [
  { name: 'UM Central', lat: 3.1209, lng: 101.6538, greenBias: -2 },
  { name: 'Rimba Ilmu', lat: 3.1312, lng: 101.6552, greenBias: -6 },
  { name: 'UMMC / Fed. Hwy', lat: 3.1112, lng: 101.6528, greenBias: 6 },
  { name: 'PJ Gate / Sec 17', lat: 3.1225, lng: 101.6402, greenBias: 3 },
  { name: 'Phileo Damansara', lat: 3.1292, lng: 101.6429, greenBias: 4 },
  { name: 'Bangsar South', lat: 3.1145, lng: 101.6655, greenBias: 5 },
  { name: 'Mid Valley', lat: 3.1186, lng: 101.6745, greenBias: 6 },
  { name: 'Damansara Hts', lat: 3.1445, lng: 101.6628, greenBias: -1 },
  { name: 'KL Sentral', lat: 3.1342, lng: 101.6862, greenBias: 7 },
];

export const OPEN_METEO_UM_AQI_URL =
  `https://air-quality-api.open-meteo.com/v1/air-quality` +
  `?latitude=${UM_AQI_SAMPLE_POINTS.map((p) => p.lat).join(',')}` +
  `&longitude=${UM_AQI_SAMPLE_POINTS.map((p) => p.lng).join(',')}` +
  `&current=us_aqi,european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide` +
  `&hourly=us_aqi&forecast_days=2&timezone=Asia%2FKuala_Lumpur`;

export function classifyUsAqi(usAqi: number): {
  category: AqiCategory;
  label: string;
  color: string;
  advice: string;
} {
  if (usAqi <= 50) {
    return {
      category: 'good',
      label: 'Good',
      color: '#1e8e3e',
      advice: 'Clean campus air — ideal for walking, jogging, and cycling.',
    };
  }
  if (usAqi <= 100) {
    return {
      category: 'moderate',
      label: 'Moderate',
      color: '#ca8a04',
      advice: 'Acceptable air quality; shaded green corridors around Rimba Ilmu & Tasik Varsiti feel freshest.',
    };
  }
  if (usAqi <= 150) {
    return {
      category: 'sensitive',
      label: 'Sensitive',
      color: '#e37400',
      advice: 'Sensitive groups should ease prolonged outdoor exertion near Federal Highway & arterial roads.',
    };
  }
  if (usAqi <= 200) {
    return {
      category: 'unhealthy',
      label: 'Unhealthy',
      color: '#d93025',
      advice: 'Hazy air — prefer covered walkways or UM shuttles over long jogs.',
    };
  }
  if (usAqi <= 300) {
    return {
      category: 'very-unhealthy',
      label: 'Very Unhealthy',
      color: '#9333ea',
      advice: 'Avoid vigorous outdoor exercise and wear a protective mask outdoors.',
    };
  }
  return {
    category: 'hazardous',
    label: 'Hazardous',
    color: '#7f1d1d',
    advice: 'Stay indoors where possible and limit all outdoor campus travel.',
  };
}

export function buildFallbackAirQualityReport(nowMs = Date.now()): CampusAirQualityReport {
  const baseAqi = 54;
  const cls = classifyUsAqi(baseAqi);
  const hourlyAqi: AqiHourlyPoint[] = [
    { hourLabel: 'Now', usAqi: baseAqi },
    { hourLabel: '+1h', usAqi: baseAqi - 2 },
    { hourLabel: '+2h', usAqi: baseAqi - 4 },
    { hourLabel: '+3h', usAqi: baseAqi - 5 },
    { hourLabel: '+4h', usAqi: baseAqi - 6 },
    { hourLabel: '+5h', usAqi: baseAqi - 4 },
  ];
  return {
    source: 'estimate',
    fetchedAt: nowMs,
    usAqi: baseAqi,
    europeanAqi: 36,
    pm25: 13.8,
    pm10: 22.4,
    no2: 18.2,
    ozone: 58.0,
    co: 320,
    so2: 5.4,
    trendLabel: 'Improving',
    trendDelta: -4,
    hourlyAqi,
    ...cls,
    gridSamples: UM_AQI_SAMPLE_POINTS.map((pt) => ({
      name: pt.name,
      lat: pt.lat,
      lng: pt.lng,
      usAqi: Math.max(18, baseAqi + pt.greenBias),
      pm25: Number(Math.max(4, 13.8 + pt.greenBias * 0.5).toFixed(1)),
      pm10: Number(Math.max(8, 22.4 + pt.greenBias * 0.9).toFixed(1)),
    })),
  };
}

interface OpenMeteoAqiResponseItem {
  current?: {
    time?: string;
    us_aqi?: number;
    european_aqi?: number;
    pm2_5?: number;
    pm10?: number;
    nitrogen_dioxide?: number;
    ozone?: number;
    carbon_monoxide?: number;
    sulphur_dioxide?: number;
  };
  hourly?: {
    time?: string[];
    us_aqi?: (number | null)[];
  };
}

export async function fetchCampusAirQuality(
  signal?: AbortSignal,
): Promise<CampusAirQualityReport> {
  try {
    const res = await fetch(OPEN_METEO_UM_AQI_URL, { signal });
    if (!res.ok) throw new Error(`AQI HTTP ${res.status}`);
    const payload = (await res.json()) as
      | OpenMeteoAqiResponseItem
      | OpenMeteoAqiResponseItem[];
    const list = Array.isArray(payload) ? payload : [payload];
    const primary = list[0];
    const center = primary?.current;
    if (!center || !Number.isFinite(center.us_aqi)) {
      return buildFallbackAirQualityReport();
    }

    const usAqi = Math.max(0, Math.round(Number(center.us_aqi ?? 50)));
    const europeanAqi = Math.max(0, Math.round(Number(center.european_aqi ?? 32)));
    const pm25 = Number(Number(center.pm2_5 ?? 12).toFixed(1));
    const pm10 = Number(Number(center.pm10 ?? 20).toFixed(1));
    const no2 = Number(Number(center.nitrogen_dioxide ?? 16).toFixed(1));
    const ozone = Number(Number(center.ozone ?? 52).toFixed(1));
    const co = Number(Math.round(Number(center.carbon_monoxide ?? 290)));
    const so2 = Number(Number(center.sulphur_dioxide ?? 5).toFixed(1));
    const cls = classifyUsAqi(usAqi);

    // Extract next-6-hour AQI forecast trend from hourly array
    const times = primary?.hourly?.time ?? [];
    const hVals = primary?.hourly?.us_aqi ?? [];
    let startIdx = 0;
    if (center.time && times.length > 0) {
      const prefix = center.time.slice(0, 13);
      const found = times.findIndex((t) => t.startsWith(prefix));
      if (found >= 0) startIdx = found;
    }

    const hourlyAqi: AqiHourlyPoint[] = [];
    for (let offset = 0; offset < 6; offset += 1) {
      const idx = startIdx + offset;
      if (idx >= times.length) break;
      const rawVal = hVals[idx];
      const val = typeof rawVal === 'number' && Number.isFinite(rawVal) ? Math.round(rawVal) : usAqi;
      const hh = times[idx]?.slice(11, 16) ?? `+${offset}h`;
      hourlyAqi.push({
        hourLabel: offset === 0 ? 'Now' : hh,
        usAqi: val,
      });
    }

    const futureAqi = hourlyAqi.length >= 4 ? hourlyAqi[hourlyAqi.length - 1].usAqi : usAqi;
    const trendDelta = Math.round(futureAqi - usAqi);
    const trendLabel: 'Improving' | 'Steady' | 'Rising' =
      trendDelta <= -5 ? 'Improving' : trendDelta >= 5 ? 'Rising' : 'Steady';

    const gridSamples: AirQualityGridSample[] = UM_AQI_SAMPLE_POINTS.map((pt, idx) => {
      const cur = list[idx]?.current ?? center;
      const rawAqi = Number(cur.us_aqi ?? usAqi);
      const adjustedAqi = Math.max(8, Math.round(rawAqi + pt.greenBias));
      return {
        name: pt.name,
        lat: pt.lat,
        lng: pt.lng,
        usAqi: adjustedAqi,
        pm25: Number(Math.max(2, Number(cur.pm2_5 ?? pm25) + pt.greenBias * 0.45).toFixed(1)),
        pm10: Number(Math.max(4, Number(cur.pm10 ?? pm10) + pt.greenBias * 0.7).toFixed(1)),
      };
    });

    return {
      source: 'live',
      fetchedAt: Date.now(),
      usAqi,
      europeanAqi,
      pm25,
      pm10,
      no2,
      ozone,
      co,
      so2,
      trendLabel,
      trendDelta,
      hourlyAqi,
      ...cls,
      gridSamples,
    };
  } catch {
    return buildFallbackAirQualityReport();
  }
}

function aqiToRgb(aqi: number): [number, number, number] {
  const stops: readonly [number, number, number, number][] = [
    [0, 30, 142, 62],    // Good emerald
    [50, 74, 222, 128],  // Upper Good green
    [78, 234, 179, 8],   // Moderate amber-yellow
    [115, 249, 115, 22], // Sensitive orange
    [165, 217, 48, 37],  // Unhealthy red
    [240, 147, 51, 234], // Very unhealthy violet
  ];
  const clamped = Math.max(0, Math.min(240, aqi));
  for (let i = 1; i < stops.length; i += 1) {
    if (clamped <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const t = (clamped - a[0]) / Math.max(1, b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t),
        Math.round(a[3] + (b[3] - a[3]) * t),
      ];
    }
  }
  return [147, 51, 234];
}

/**
 * Samples interpolated US AQI, PM2.5, and PM10 at any coordinate across the corridor.
 */
export function sampleAirQualityAtCoord(
  coord: [number, number],
  report: CampusAirQualityReport,
): {
  usAqi: number;
  pm25: number;
  pm10: number;
  label: string;
  color: string;
  advice: string;
  nearestStation: string;
} {
  const [lng, lat] = coord;
  const samples = report.gridSamples;
  if (samples.length === 0) {
    return {
      usAqi: report.usAqi,
      pm25: report.pm25,
      pm10: report.pm10,
      label: report.label,
      color: report.color,
      advice: report.advice,
      nearestStation: 'UM Central',
    };
  }

  let wSum = 0;
  let aqiSum = 0;
  let pm25Sum = 0;
  let pm10Sum = 0;
  let nearestName = samples[0].name ?? 'UM Central';
  let bestD2 = Infinity;

  for (const s of samples) {
    const d2 = (lat - s.lat) ** 2 + (lng - s.lng) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      nearestName = s.name ?? nearestName;
    }
    const w = 1 / (d2 + 1.8e-5);
    wSum += w;
    aqiSum += s.usAqi * w;
    pm25Sum += s.pm25 * w;
    pm10Sum += s.pm10 * w;
  }

  const localAqi = Math.round(aqiSum / wSum);
  const cls = classifyUsAqi(localAqi);
  return {
    usAqi: localAqi,
    pm25: Number((pm25Sum / wSum).toFixed(1)),
    pm10: Number((pm10Sum / wSum).toFixed(1)),
    label: cls.label,
    color: cls.color,
    advice: cls.advice,
    nearestStation: nearestName,
  };
}

/**
 * Builds GeoJSON point features for floating corridor AQI station badges when the AQI map is active.
 */
export function buildAirQualityStationsGeoJson(
  report: CampusAirQualityReport,
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: report.gridSamples.map((s, idx) => {
      const cls = classifyUsAqi(s.usAqi);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
        properties: {
          id: `aqi-pt-${idx}`,
          name: s.name ?? `Zone ${idx + 1}`,
          usAqi: s.usAqi,
          pm25: s.pm25,
          color: cls.color,
          badgeText: `${s.usAqi} · ${s.name ?? 'UM'}`,
        },
      };
    }),
  };
}

/**
 * Generates an inverse-distance-weighted spatial AQI heatmap overlay across the
 * full UM → Bangsar → Mid Valley → KL Sentral corridor.
 */
export function buildAirQualityOverlay(
  report: CampusAirQualityReport,
  bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number },
  darkMode: boolean,
): RasterOverlayBundle | null {
  if (typeof document === 'undefined' || report.gridSamples.length === 0) return null;

  const width = 260;
  const height = 220;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const samples = report.gridSamples;

  for (let py = 0; py < height; py += 1) {
    const lat = bounds.maxLat - (py / (height - 1)) * (bounds.maxLat - bounds.minLat);
    for (let px = 0; px < width; px += 1) {
      const lng = bounds.minLon + (px / (width - 1)) * (bounds.maxLon - bounds.minLon);

      let wSum = 0;
      let aqiSum = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const s = samples[i];
        const d2 = (lat - s.lat) ** 2 + (lng - s.lng) ** 2 + 2.2e-5;
        const w = 1 / d2;
        wSum += w;
        aqiSum += s.usAqi * w;
      }

      const localAqi = aqiSum / wSum;
      const [r, g, b] = aqiToRgb(localAqi);
      const idx = (py * width + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = darkMode ? 96 : 102;
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    url: canvas.toDataURL('image/png'),
    coordinates: [
      [bounds.minLon, bounds.maxLat],
      [bounds.maxLon, bounds.maxLat],
      [bounds.maxLon, bounds.minLat],
      [bounds.minLon, bounds.minLat],
    ],
  };
}
