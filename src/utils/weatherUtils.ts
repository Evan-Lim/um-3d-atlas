import type {
  CampusWeatherReport,
  ElevationGridData,
  HeatLevel,
  RainLevel,
  WeatherCorridorSample,
  WeatherForecastSlot,
} from '../types/map';
import type { WeatherMapSubMode } from '../types/community';
import type { RasterOverlayBundle } from './terrainOverlays';
import { sampleElevation } from './elevationUtils';

const UM_WEATHER_CORRIDOR_POINTS: readonly {
  name: string;
  lat: number;
  lng: number;
  greenCoolingC: number;
  rainBias: number;
}[] = [
  { name: 'UM Central', lat: 3.1209, lng: 101.6538, greenCoolingC: -0.7, rainBias: 0 },
  { name: 'Rimba Ilmu North', lat: 3.1312, lng: 101.6545, greenCoolingC: -1.6, rainBias: 4 },
  { name: 'UMMC / Federal Hwy', lat: 3.1112, lng: 101.6532, greenCoolingC: 0.9, rainBias: -2 },
  { name: 'PJ Sec 17 / Phileo', lat: 3.1275, lng: 101.6405, greenCoolingC: 0.4, rainBias: 2 },
  { name: 'Mid Valley / Bangsar', lat: 3.1215, lng: 101.6745, greenCoolingC: 1.0, rainBias: 0 },
  { name: 'KL Sentral', lat: 3.1342, lng: 101.6862, greenCoolingC: 1.2, rainBias: -1 },
];

export const OPEN_METEO_UM_URL =
  `https://api.open-meteo.com/v1/forecast` +
  `?latitude=${UM_WEATHER_CORRIDOR_POINTS.map((p) => p.lat).join(',')}` +
  `&longitude=${UM_WEATHER_CORRIDOR_POINTS.map((p) => p.lng).join(',')}` +
  '&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,is_day,precipitation,rain,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
  '&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,precipitation,uv_index,weather_code' +
  '&forecast_days=2&timezone=Asia%2FKuala_Lumpur';

export interface KlClock {
  hour24: number;
  minute: number;
  label: string;
}

export function compassDirectionLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function getKualaLumpurClock(now: Date = new Date()): KlClock {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kuala_Lumpur',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
    const minuteRaw = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const hour24 = Number.isFinite(hourRaw) ? hourRaw % 24 : 12;
    const minute = Number.isFinite(minuteRaw) ? minuteRaw % 60 : 0;
    return {
      hour24,
      minute,
      label: `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')} MYT`,
    };
  } catch {
    const utcMs = now.getTime() + 8 * 3600 * 1000;
    const d = new Date(utcMs);
    const hour24 = d.getUTCHours();
    const minute = d.getUTCMinutes();
    return {
      hour24,
      minute,
      label: `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')} MYT`,
    };
  }
}

export function describeWmoCode(code: number, isDay: boolean): string {
  if (code === 0) return isDay ? 'Clear sky' : 'Clear night';
  if (code === 1) return isDay ? 'Mainly clear' : 'Mostly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Hazy / misty';
  if (code >= 51 && code <= 57) return 'Light drizzle';
  if (code >= 61 && code <= 65) return code >= 65 ? 'Heavy rain' : 'Rain';
  if (code >= 80 && code <= 82) return code === 82 ? 'Heavy showers' : 'Rain showers';
  if (code >= 95) return 'Thunderstorm';
  return isDay ? 'Tropical humid' : 'Warm night';
}

export function isRainWmoCode(code: number): boolean {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
}

export function computeEffectiveHeatIndexC(input: {
  apparentTempC: number;
  uvIndex: number;
  cloudCoverPct: number;
  hour24: number;
  precipitationMm: number;
}): number {
  let effective = input.apparentTempC;
  const isPeakSunWindow = input.hour24 >= 11 && input.hour24 <= 16;
  const isMidMorningOrLateAfternoon =
    (input.hour24 >= 9 && input.hour24 < 11) || (input.hour24 > 16 && input.hour24 <= 18);

  const sunExposure = Math.max(0, 1 - input.cloudCoverPct / 100);
  if (isPeakSunWindow && input.uvIndex >= 5) {
    effective += Math.min(2.2, (input.uvIndex / 10) * 2.0 * (0.45 + 0.55 * sunExposure));
  } else if (isMidMorningOrLateAfternoon && input.uvIndex >= 4) {
    effective += Math.min(1.0, (input.uvIndex / 10) * 0.9 * sunExposure);
  }

  if (input.precipitationMm >= 0.4) {
    effective -= 0.8;
  }

  return Number(effective.toFixed(1));
}

export function classifyHeatLevel(effectiveHeatC: number): {
  level: HeatLevel;
  label: string;
  advice: string;
} {
  if (effectiveHeatC < 27) {
    return {
      level: 'cool',
      label: 'Cool',
      advice: 'Comfortable outdoor walking and cycling',
    };
  }
  if (effectiveHeatC < 31) {
    return {
      level: 'warm',
      label: 'Warm',
      advice: 'Pleasant tropical warmth across campus',
    };
  }
  if (effectiveHeatC < 35) {
    return {
      level: 'hot',
      label: 'Hot',
      advice: 'Seek shade on exposed stretches and stay hydrated',
    };
  }
  if (effectiveHeatC < 38) {
    return {
      level: 'very-hot',
      label: 'Very Hot',
      advice: 'Prefer covered walkways and pace steep climbs',
    };
  }
  return {
    level: 'extreme',
    label: 'Extreme Heat',
    advice: 'Avoid prolonged sun; use covered paths or campus shuttle',
  };
}

export function predictPrecipitation(input: {
  precipitationMm: number;
  weatherCode: number;
  hourlyPopWindow: number[];
  humidityPct: number;
  cloudCoverPct: number;
  hour24: number;
}): {
  chancePct: number;
  level: RainLevel;
  label: string;
  advice: string;
} {
  const validPops = input.hourlyPopWindow.filter((n) => Number.isFinite(n));
  const peakPop = validPops.length > 0 ? Math.max(...validPops) : 0;

  if (input.precipitationMm >= 0.2 || isRainWmoCode(input.weatherCode)) {
    const pct = Math.min(100, Math.max(85, Math.round(peakPop)));
    return {
      chancePct: pct,
      level: 'raining',
      label: 'Raining now',
      advice: 'Use covered walkways or UM shuttle',
    };
  }

  const isAfternoonConvective = input.hour24 >= 14 && input.hour24 <= 19;
  const humidityFactor = Math.max(0, (input.humidityPct - 62) / 38);
  const cloudFactor = Math.max(0, input.cloudCoverPct / 100);
  const timeBias = isAfternoonConvective ? 24 : input.hour24 >= 12 && input.hour24 <= 21 ? 10 : 4;
  const localAtmosphericSignal = Math.min(90, humidityFactor * 36 + cloudFactor * 28 + timeBias);

  const blended =
    validPops.length > 0 ? peakPop * 0.78 + localAtmosphericSignal * 0.22 : localAtmosphericSignal;
  const chancePct = Math.max(0, Math.min(98, Math.round(blended / 5) * 5));

  if (chancePct >= 65) {
    return {
      chancePct,
      level: 'likely',
      label: 'Likely rain',
      advice: 'Carry an umbrella · covered routes advised',
    };
  }
  if (chancePct >= 35) {
    return {
      chancePct,
      level: 'possible',
      label: 'Possible showers',
      advice: 'Keep an umbrella handy for sudden tropical showers',
    };
  }
  if (chancePct >= 15) {
    return {
      chancePct,
      level: 'low',
      label: 'Low rain chance',
      advice: 'Mostly dry with brief passing clouds',
    };
  }
  return {
    chancePct,
    level: 'dry',
    label: 'Dry',
    advice: 'Low precipitation risk',
  };
}

function buildRouteAdvisory(
  heat: { level: HeatLevel; label: string; advice: string },
  rain: { level: RainLevel; label: string; chancePct: number; advice: string },
  isDay: boolean,
  cloudCoverPct: number,
): string {
  const isSunny = isDay && cloudCoverPct < 75;
  if (rain.level === 'raining') {
    return 'Raining on campus — prefer covered walkways or UM shuttle';
  }
  if (rain.level === 'likely') {
    return `${rain.chancePct}% rain likely soon — bring an umbrella & use covered paths`;
  }
  if (heat.level === 'extreme' || heat.level === 'very-hot') {
    return rain.level === 'possible'
      ? `${heat.label} with ${rain.chancePct}% shower chance — use shaded walkways`
      : `${heat.label} outdoors — prefer covered walkways & pace steep hills`;
  }
  if (rain.level === 'possible') {
    return `${heat.label} · ${rain.chancePct}% shower chance — umbrella recommended`;
  }
  if (heat.level === 'hot') {
    return isSunny
      ? 'Hot sun on exposed paths — hydrate and take shaded shortcuts'
      : 'Hot & humid outdoors — stay hydrated and pace uphill stretches';
  }
  return `${heat.label} & dry — good conditions for walking or cycling`;
}

export interface RawOpenMeteoPayload {
  current?: {
    time?: string;
    temperature_2m?: number;
    relative_humidity_2m?: number;
    apparent_temperature?: number;
    dew_point_2m?: number;
    is_day?: number;
    precipitation?: number;
    rain?: number;
    weather_code?: number;
    cloud_cover?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    relative_humidity_2m?: number[];
    precipitation_probability?: number[];
    precipitation?: number[];
    uv_index?: number[];
    weather_code?: number[];
  };
}

export function parseOpenMeteoForecast(
  rawInput: RawOpenMeteoPayload | RawOpenMeteoPayload[],
  now: Date = new Date(),
): CampusWeatherReport | null {
  const list = Array.isArray(rawInput) ? rawInput : [rawInput];
  const raw = list[0];
  const cur = raw?.current;
  if (!cur || typeof cur.temperature_2m !== 'number') return null;

  const clock = getKualaLumpurClock(now);
  const tempC = Number(cur.temperature_2m.toFixed(1));
  const apparentC = Number((cur.apparent_temperature ?? cur.temperature_2m).toFixed(1));
  const dewPointC = Number((cur.dew_point_2m ?? tempC - 4.2).toFixed(1));
  const humidityPct = Math.round(cur.relative_humidity_2m ?? 75);
  const cloudCoverPct = Math.round(cur.cloud_cover ?? 50);
  const windKmh = Math.round(cur.wind_speed_10m ?? 6);
  const windGustsKmh = Math.round(cur.wind_gusts_10m ?? Math.max(windKmh + 4, 10));
  const windDirectionDeg = Math.round(cur.wind_direction_10m ?? 215);
  const windDirectionLabel = compassDirectionLabel(windDirectionDeg);
  const precipitationMm = Number(Math.max(cur.precipitation ?? 0, cur.rain ?? 0).toFixed(1));
  const weatherCode = Number(cur.weather_code ?? 2);
  const isDay =
    cur.is_day !== undefined ? cur.is_day === 1 : clock.hour24 >= 7 && clock.hour24 < 19;

  const hourly = raw.hourly;
  const times = hourly?.time ?? [];
  let currentHourIdx = 0;
  if (cur.time && times.length > 0) {
    const curHourPrefix = cur.time.slice(0, 13);
    const found = times.findIndex((t) => t.startsWith(curHourPrefix));
    if (found >= 0) currentHourIdx = found;
  }

  const uvNow = Number((hourly?.uv_index?.[currentHourIdx] ?? (isDay ? 5 : 0)).toFixed(1));
  const popWindow: number[] = [];
  for (let offset = 0; offset <= 2; offset += 1) {
    const pop = hourly?.precipitation_probability?.[currentHourIdx + offset];
    if (typeof pop === 'number' && Number.isFinite(pop)) popWindow.push(pop);
  }

  const effectiveHeatC = computeEffectiveHeatIndexC({
    apparentTempC: apparentC,
    uvIndex: uvNow,
    cloudCoverPct,
    hour24: clock.hour24,
    precipitationMm,
  });
  const heat = classifyHeatLevel(effectiveHeatC);
  const rain = predictPrecipitation({
    precipitationMm,
    weatherCode,
    hourlyPopWindow: popWindow,
    humidityPct,
    cloudCoverPct,
    hour24: clock.hour24,
  });

  // 8-hour scrollable outlook (Now + next 7 hours)
  const hourlyOutlook: WeatherForecastSlot[] = [];
  for (let offset = 0; offset < 8; offset += 1) {
    const idx = currentHourIdx + offset;
    if (idx >= times.length) break;
    const iso = times[idx];
    const hh = Number(iso.slice(11, 13));
    const slotHour24 = Number.isFinite(hh) ? hh : (clock.hour24 + offset) % 24;
    const slotTemp = Number((hourly?.temperature_2m?.[idx] ?? tempC).toFixed(1));
    const slotFeels = Number((hourly?.apparent_temperature?.[idx] ?? slotTemp).toFixed(1));
    const slotUv = Number((hourly?.uv_index?.[idx] ?? 0).toFixed(1));
    const slotPop = Math.round(hourly?.precipitation_probability?.[idx] ?? rain.chancePct);
    const slotPrecip = Number((hourly?.precipitation?.[idx] ?? 0).toFixed(1));
    const slotCode = Number(hourly?.weather_code?.[idx] ?? weatherCode);
    const slotEffHeat = computeEffectiveHeatIndexC({
      apparentTempC: slotFeels,
      uvIndex: slotUv,
      cloudCoverPct,
      hour24: slotHour24,
      precipitationMm: slotPrecip,
    });
    const slotHeat = classifyHeatLevel(slotEffHeat);
    const slotRain = predictPrecipitation({
      precipitationMm: slotPrecip,
      weatherCode: slotCode,
      hourlyPopWindow: [slotPop],
      humidityPct,
      cloudCoverPct,
      hour24: slotHour24,
    });

    hourlyOutlook.push({
      hourLabel: offset === 0 ? 'Now' : `${String(slotHour24).padStart(2, '0')}:00`,
      hour24: slotHour24,
      tempC: slotTemp,
      feelsLikeC: slotFeels,
      rainChancePct: slotRain.chancePct,
      precipitationMm: slotPrecip,
      uvIndex: slotUv,
      heatLevel: slotHeat.level,
      heatLabel: slotHeat.label,
      rainLevel: slotRain.level,
    });
  }

  const corridorSamples: WeatherCorridorSample[] = UM_WEATHER_CORRIDOR_POINTS.map((pt, i) => {
    const ptCur = list[i]?.current ?? cur;
    const ptTemp = Number((ptCur.temperature_2m ?? tempC).toFixed(1));
    const ptFeels = Number(
      ((ptCur.apparent_temperature ?? apparentC) + pt.greenCoolingC).toFixed(1),
    );
    const ptPrecip = Number(Math.max(ptCur.precipitation ?? 0, ptCur.rain ?? 0).toFixed(1));
    const ptCloud = Math.round(ptCur.cloud_cover ?? cloudCoverPct);
    return {
      name: pt.name,
      lat: pt.lat,
      lng: pt.lng,
      tempC: ptTemp,
      feelsLikeC: ptFeels,
      rainChancePct: Math.max(0, Math.min(100, rain.chancePct + pt.rainBias)),
      precipitationMm: ptPrecip,
      cloudCoverPct: ptCloud,
      greenCoolingC: pt.greenCoolingC,
    };
  });

  return {
    source: 'live',
    fetchedAt: now.getTime(),
    localTimeLabel: clock.label,
    localHour24: clock.hour24,
    isDay,
    conditionLabel: describeWmoCode(weatherCode, isDay),
    temperatureC: tempC,
    feelsLikeC: apparentC,
    dewPointC,
    humidityPct,
    cloudCoverPct,
    windKmh,
    windGustsKmh,
    windDirectionDeg,
    windDirectionLabel,
    uvIndex: uvNow,
    precipitationMm,
    heatLevel: heat.level,
    heatLabel: heat.label,
    heatAdvice: heat.advice,
    rainChancePct: rain.chancePct,
    rainLevel: rain.level,
    rainLabel: rain.label,
    rainAdvice: rain.advice,
    routeAdvisory: buildRouteAdvisory(heat, rain, isDay, cloudCoverPct),
    hourlyOutlook,
    corridorSamples,
  };
}

export function buildDiurnalFallbackWeather(now: Date = new Date()): CampusWeatherReport {
  const clock = getKualaLumpurClock(now);
  const h = clock.hour24;
  const isDay = h >= 7 && h < 19;

  const sampleHour = (hour: number) => {
    const hh = ((hour % 24) + 24) % 24;
    const temp = Number((28.8 + 4.0 * Math.sin(((hh - 8.5) / 24) * Math.PI * 2)).toFixed(1));
    const humidity = Math.round(78 - 14 * Math.sin(((hh - 8.5) / 24) * Math.PI * 2));
    const feelsLike = Number((temp + Math.max(1.2, (humidity - 55) * 0.11)).toFixed(1));
    const uv =
      hh >= 8 && hh <= 18 ? Number((Math.sin(((hh - 7) / 12) * Math.PI) * 10).toFixed(1)) : 0;
    const clouds = hh >= 14 && hh <= 19 ? 72 : hh >= 11 && hh < 14 ? 48 : 38;
    const rainPop =
      hh >= 14 && hh <= 18 ? 55 : hh === 13 || hh === 19 ? 35 : hh >= 20 || hh <= 5 ? 20 : 15;
    return { hh, temp, humidity, feelsLike, uv, clouds, rainPop };
  };

  const cur = sampleHour(h);
  const effectiveHeat = computeEffectiveHeatIndexC({
    apparentTempC: cur.feelsLike,
    uvIndex: cur.uv,
    cloudCoverPct: cur.clouds,
    hour24: h,
    precipitationMm: 0,
  });
  const heat = classifyHeatLevel(effectiveHeat);
  const rain = predictPrecipitation({
    precipitationMm: 0,
    weatherCode: cur.clouds >= 65 ? 3 : 2,
    hourlyPopWindow: [cur.rainPop, sampleHour(h + 1).rainPop, sampleHour(h + 2).rainPop],
    humidityPct: cur.humidity,
    cloudCoverPct: cur.clouds,
    hour24: h,
  });

  const hourlyOutlook: WeatherForecastSlot[] = [0, 1, 2, 3, 4, 5, 6, 7].map((offset) => {
    const s = sampleHour(h + offset);
    const sEff = computeEffectiveHeatIndexC({
      apparentTempC: s.feelsLike,
      uvIndex: s.uv,
      cloudCoverPct: s.clouds,
      hour24: s.hh,
      precipitationMm: 0,
    });
    const sHeat = classifyHeatLevel(sEff);
    const sRain = predictPrecipitation({
      precipitationMm: 0,
      weatherCode: s.clouds >= 65 ? 3 : 2,
      hourlyPopWindow: [s.rainPop],
      humidityPct: s.humidity,
      cloudCoverPct: s.clouds,
      hour24: s.hh,
    });
    return {
      hourLabel: offset === 0 ? 'Now' : `${String(s.hh).padStart(2, '0')}:00`,
      hour24: s.hh,
      tempC: s.temp,
      feelsLikeC: s.feelsLike,
      rainChancePct: sRain.chancePct,
      precipitationMm: 0,
      uvIndex: s.uv,
      heatLevel: sHeat.level,
      heatLabel: sHeat.label,
      rainLevel: sRain.level,
    };
  });

  const corridorSamples: WeatherCorridorSample[] = UM_WEATHER_CORRIDOR_POINTS.map((pt) => ({
    name: pt.name,
    lat: pt.lat,
    lng: pt.lng,
    tempC: Number((cur.temp + pt.greenCoolingC * 0.5).toFixed(1)),
    feelsLikeC: Number((cur.feelsLike + pt.greenCoolingC).toFixed(1)),
    rainChancePct: Math.max(0, Math.min(100, rain.chancePct + pt.rainBias)),
    precipitationMm: 0,
    cloudCoverPct: cur.clouds,
    greenCoolingC: pt.greenCoolingC,
  }));

  return {
    source: 'estimate',
    fetchedAt: now.getTime(),
    localTimeLabel: clock.label,
    localHour24: h,
    isDay,
    conditionLabel:
      h >= 14 && h <= 18
        ? 'Afternoon clouds (KL est.)'
        : isDay
          ? 'Partly cloudy (KL est.)'
          : 'Humid evening (KL est.)',
    temperatureC: cur.temp,
    feelsLikeC: cur.feelsLike,
    dewPointC: Number((cur.temp - 4.4).toFixed(1)),
    humidityPct: cur.humidity,
    cloudCoverPct: cur.clouds,
    windKmh: 7,
    windGustsKmh: 13,
    windDirectionDeg: 225,
    windDirectionLabel: 'SW',
    uvIndex: cur.uv,
    precipitationMm: 0,
    heatLevel: heat.level,
    heatLabel: heat.label,
    heatAdvice: heat.advice,
    rainChancePct: rain.chancePct,
    rainLevel: rain.level,
    rainLabel: rain.label,
    rainAdvice: rain.advice,
    routeAdvisory: buildRouteAdvisory(heat, rain, isDay, cur.clouds),
    hourlyOutlook,
    corridorSamples,
  };
}

export async function fetchCampusWeather(signal?: AbortSignal): Promise<CampusWeatherReport> {
  try {
    const res = await fetch(OPEN_METEO_UM_URL, { signal });
    if (!res.ok) throw new Error(`Weather HTTP ${res.status}`);
    const json = (await res.json()) as RawOpenMeteoPayload | RawOpenMeteoPayload[];
    const parsed = parseOpenMeteoForecast(json, new Date());
    if (parsed) return parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
  }
  return buildDiurnalFallbackWeather(new Date());
}

function heatToRgb(feelsC: number): [number, number, number] {
  const stops: readonly [number, number, number, number][] = [
    [25, 14, 165, 233],  // Cool breeze sky blue
    [29, 34, 197, 94],   // Shaded comfortable green
    [32, 234, 179, 8],   // Warm tropical yellow
    [35, 249, 115, 22],  // Hot orange
    [38.5, 220, 38, 38], // Very hot / extreme red
  ];
  const clamped = Math.max(25, Math.min(38.5, feelsC));
  for (let i = 1; i < stops.length; i += 1) {
    if (clamped <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const t = (clamped - a[0]) / Math.max(0.1, b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t),
        Math.round(a[3] + (b[3] - a[3]) * t),
      ];
    }
  }
  return [220, 38, 38];
}

function rainToRgb(intensity: number): [number, number, number, number] {
  // intensity in 0..1 combining rain chance %, precipitation mm, and cloud moisture
  const c = Math.max(0, Math.min(1, intensity));
  if (c < 0.22) return [125, 211, 252, Math.round(28 + c * 90)]; // light sky haze
  if (c < 0.48) return [56, 189, 248, Math.round(52 + (c - 0.22) * 140)]; // passing clouds / mist
  if (c < 0.72) return [26, 115, 232, Math.round(88 + (c - 0.48) * 140)]; // rain shower band
  return [79, 70, 229, Math.round(122 + (c - 0.72) * 120)]; // heavy convective cell
}

/**
 * Samples local microclimate Weather (feels-like heat, shade relief, and rain probability)
 * at any coordinate across the UM → KL Sentral corridor.
 */
export function sampleWeatherAtCoord(
  coord: [number, number],
  weather: CampusWeatherReport,
  elevationGrid: ElevationGridData | null,
): {
  feelsLikeC: number;
  rainChancePct: number;
  shadeNote: string;
  heatLabel: string;
  heatColor: string;
} {
  const [lng, lat] = coord;
  const samples = weather.corridorSamples ?? [];
  let feels = weather.feelsLikeC;
  let rainPct = weather.rainChancePct;

  if (samples.length > 0) {
    let wSum = 0;
    let fSum = 0;
    let rSum = 0;
    for (const s of samples) {
      const d2 = (lat - s.lat) ** 2 + (lng - s.lng) ** 2 + 2.8e-5;
      const w = 1 / d2;
      wSum += w;
      fSum += s.feelsLikeC * w;
      rSum += s.rainChancePct * w;
    }
    feels = fSum / wSum;
    rainPct = rSum / wSum;
  }

  // Elevation lapse + green-canopy microclimate around Rimba Ilmu & Tasik Varsiti
  const elev = elevationGrid ? sampleElevation(coord, elevationGrid) : null;
  if (elev !== null) {
    feels -= Math.max(0, (elev - 38) * 0.015);
  }
  const distRimba = Math.hypot((lat - 3.1306) * 111, (lng - 101.6562) * 111);
  const distLake = Math.hypot((lat - 3.1219) * 111, (lng - 101.6556) * 111);
  if (distRimba < 0.55) feels -= (1 - distRimba / 0.55) * 1.4;
  if (distLake < 0.25) feels -= (1 - distLake / 0.25) * 0.9;

  const roundedFeels = Number(feels.toFixed(1));
  const cls = classifyHeatLevel(roundedFeels);
  const heatColor =
    cls.level === 'extreme' || cls.level === 'very-hot'
      ? '#d93025'
      : cls.level === 'hot'
        ? '#e37400'
        : cls.level === 'warm'
          ? '#ca8a04'
          : '#1e8e3e';

  const shadeNote =
    distRimba < 0.55
      ? 'Dense rainforest canopy cools this area by ~1.5°C'
      : distLake < 0.3
        ? 'Tasik Varsiti lakeside breeze eases heat stress'
        : roundedFeels >= 34
          ? 'Exposed urban corridor — prefer covered walkways'
          : 'Moderate campus exposure with partial tree shade';

  return {
    feelsLikeC: roundedFeels,
    rainChancePct: Math.max(0, Math.min(100, Math.round(rainPct))),
    shadeNote,
    heatLabel: cls.label,
    heatColor,
  };
}

/**
 * Generates a high-resolution Weather Map raster overlay across the expanded corridor
 * supporting both Rain & Clouds and Heat & Shade microclimate views.
 */
export function buildWeatherOverlay(
  weather: CampusWeatherReport,
  elevationGrid: ElevationGridData | null,
  subMode: WeatherMapSubMode,
  bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number },
  darkMode: boolean,
): RasterOverlayBundle | null {
  if (typeof document === 'undefined') return null;

  const width = 260;
  const height = 220;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const samples = weather.corridorSamples ?? [];
  const windRad = (((weather.windDirectionDeg ?? 220) + 90) * Math.PI) / 180;
  const wx = Math.cos(windRad);
  const wy = Math.sin(windRad);

  for (let py = 0; py < height; py += 1) {
    const lat = bounds.maxLat - (py / (height - 1)) * (bounds.maxLat - bounds.minLat);
    for (let px = 0; px < width; px += 1) {
      const lng = bounds.minLon + (px / (width - 1)) * (bounds.maxLon - bounds.minLon);

      let wSum = 0;
      let feelsSum = 0;
      let rainSum = 0;
      let precipSum = 0;
      let cloudSum = 0;

      if (samples.length > 0) {
        for (let i = 0; i < samples.length; i += 1) {
          const s = samples[i];
          const d2 = (lat - s.lat) ** 2 + (lng - s.lng) ** 2 + 2.8e-5;
          const w = 1 / d2;
          wSum += w;
          feelsSum += s.feelsLikeC * w;
          rainSum += s.rainChancePct * w;
          precipSum += s.precipitationMm * w;
          cloudSum += s.cloudCoverPct * w;
        }
      }

      const baseFeels = wSum > 0 ? feelsSum / wSum : weather.feelsLikeC;
      const baseRainPct = wSum > 0 ? rainSum / wSum : weather.rainChancePct;
      const basePrecip = wSum > 0 ? precipSum / wSum : weather.precipitationMm;
      const baseCloud = wSum > 0 ? cloudSum / wSum : weather.cloudCoverPct;

      const idx = (py * width + px) * 4;

      if (subMode === 'heat-shade') {
        let localFeels = baseFeels;
        if (elevationGrid) {
          const elev = sampleElevation([lng, lat], elevationGrid);
          if (elev !== null) localFeels -= Math.max(0, (elev - 38) * 0.018);
        }
        // Rimba Ilmu & Tasik Varsiti cool canopy islands
        const dRimba = Math.hypot((lat - 3.1306) * 111, (lng - 101.6562) * 111);
        const dLake = Math.hypot((lat - 3.1219) * 111, (lng - 101.6556) * 111);
        if (dRimba < 0.65) localFeels -= (1 - dRimba / 0.65) * 1.9;
        if (dLake < 0.32) localFeels -= (1 - dLake / 0.32) * 1.1;

        const [r, g, b] = heatToRgb(localFeels);
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = darkMode ? 102 : 108;
      } else {
        // Rain & Clouds mode: organic convective bands aligned with live KL wind direction
        const proj = (lng - 101.654) * 130 * wx + (lat - 3.122) * 130 * wy;
        const cross = -(lng - 101.654) * 110 * wy + (lat - 3.122) * 110 * wx;
        const wave =
          0.5 +
          0.28 * Math.sin(proj * 1.45 + Math.cos(cross * 1.1)) +
          0.22 * Math.cos(cross * 1.8 - proj * 0.65);

        const precipBoost = Math.min(0.42, basePrecip * 0.25);
        const baseSignal = (baseRainPct / 100) * 0.62 + (baseCloud / 100) * 0.24 + precipBoost;
        const intensity = Math.max(0.05, Math.min(1, baseSignal * (0.72 + wave * 0.45)));
        const [r, g, b, a] = rainToRgb(intensity);
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = darkMode ? Math.min(148, a + 10) : a;
      }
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
