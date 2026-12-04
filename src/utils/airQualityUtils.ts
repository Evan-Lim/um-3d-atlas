import type {
  AirQualityGridSample,
  AqiCategory,
  CampusAirQualityReport,
} from '../types/community';
import type { RasterOverlayBundle } from './terrainOverlays';

// 5-point Universiti Malaya campus + perimeter grid for spatial AQI readings
const UM_AQI_SAMPLE_POINTS: readonly { lat: number; lng: number; greenBias: number }[] = [
  { lat: 3.1209, lng: 101.6538, greenBias: -2 }, // UM Center (Tasik Varsiti / Library)
  { lat: 3.1310, lng: 101.6515, greenBias: -4 }, // North UM (Rimba Ilmu & KK10)
  { lat: 3.1112, lng: 101.6528, greenBias: 3 },  // South UM (UMMC / Federal Highway edge)
  { lat: 3.1225, lng: 101.6415, greenBias: 2 },  // West UM (PJ Gate / Jalan Universiti)
  { lat: 3.1205, lng: 101.6635, greenBias: 2 },  // East UM (KL Gate / Pantai Dalam edge)
];

export const OPEN_METEO_UM_AQI_URL =
  `https://air-quality-api.open-meteo.com/v1/air-quality` +
  `?latitude=${UM_AQI_SAMPLE_POINTS.map((p) => p.lat).join(',')}` +
  `&longitude=${UM_AQI_SAMPLE_POINTS.map((p) => p.lng).join(',')}` +
  `&current=us_aqi,european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone&timezone=Asia%2FKuala_Lumpur`;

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
      color: '#16a34a',
      advice: 'Clean campus air — ideal for walking, jogging, and cycling.',
    };
  }
  if (usAqi <= 100) {
    return {
      category: 'moderate',
      label: 'Moderate',
      color: '#ca8a04',
      advice: 'Acceptable air quality; shaded green corridors around Tasik Varsiti feel freshest.',
    };
  }
  if (usAqi <= 150) {
    return {
      category: 'sensitive',
      label: 'Sensitive',
      color: '#ea580c',
      advice: 'Sensitive groups should ease prolonged outdoor exertion near arterial roads.',
    };
  }
  if (usAqi <= 200) {
    return {
      category: 'unhealthy',
      label: 'Unhealthy',
      color: '#dc2626',
      advice: 'Hazy air — prefer covered walkways or campus shuttle buses over long jogs.',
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
  return {
    source: 'estimate',
    fetchedAt: nowMs,
    usAqi: baseAqi,
    europeanAqi: 36,
    pm25: 13.8,
    pm10: 22.4,
    no2: 18.2,
    ozone: 58.0,
    ...cls,
    gridSamples: UM_AQI_SAMPLE_POINTS.map((pt) => ({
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
    us_aqi?: number;
    european_aqi?: number;
    pm2_5?: number;
    pm10?: number;
    nitrogen_dioxide?: number;
    ozone?: number;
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
    const center = list[0]?.current;
    if (!center || !Number.isFinite(center.us_aqi)) {
      return buildFallbackAirQualityReport();
    }

    const usAqi = Math.max(0, Math.round(Number(center.us_aqi ?? 50)));
    const europeanAqi = Math.max(0, Math.round(Number(center.european_aqi ?? 32)));
    const pm25 = Number(Number(center.pm2_5 ?? 12).toFixed(1));
    const pm10 = Number(Number(center.pm10 ?? 20).toFixed(1));
    const no2 = Number(Number(center.nitrogen_dioxide ?? 16).toFixed(1));
    const ozone = Number(Number(center.ozone ?? 52).toFixed(1));
    const cls = classifyUsAqi(usAqi);

    const gridSamples: AirQualityGridSample[] = UM_AQI_SAMPLE_POINTS.map((pt, idx) => {
      const cur = list[idx]?.current ?? center;
      const rawAqi = Number(cur.us_aqi ?? usAqi);
      // Apply subtle green-canopy vs perimeter road micro-variation on top of real Open-Meteo readings
      const adjustedAqi = Math.max(8, Math.round(rawAqi + pt.greenBias));
      return {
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
      ...cls,
      gridSamples,
    };
  } catch {
    return buildFallbackAirQualityReport();
  }
}

function aqiToRgb(aqi: number): [number, number, number] {
  const stops: readonly [number, number, number, number][] = [
    [0, 34, 197, 94],    // Good emerald
    [50, 74, 222, 128],  // Upper Good green
    [75, 234, 179, 8],   // Moderate amber-yellow
    [115, 249, 115, 22], // Sensitive orange
    [165, 239, 68, 68],  // Unhealthy red
    [240, 168, 85, 247], // Very unhealthy violet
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
  return [168, 85, 247];
}

/**
 * Generates an inverse-distance-weighted spatial AQI heatmap overlay across UM
 * so users can visually compare Rimba Ilmu / Tasik Varsiti air against perimeter corridors.
 */
export function buildAirQualityOverlay(
  report: CampusAirQualityReport,
  bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number },
  darkMode: boolean,
): RasterOverlayBundle | null {
  if (typeof document === 'undefined' || report.gridSamples.length === 0) return null;

  const width = 220;
  const height = 200;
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
        const d2 = (lat - s.lat) ** 2 + (lng - s.lng) ** 2 + 1.4e-5;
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
      data[idx + 3] = darkMode ? 96 : 104;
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
