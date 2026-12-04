import {
  UM_BOUNDS,
  type CommunityPlaceCategory,
  type ParsedGoogleMapsPlace,
} from '../types/community';

export function isWithinUmCampusBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= UM_BOUNDS.minLat &&
    lat <= UM_BOUNDS.maxLat &&
    lng >= UM_BOUNDS.minLng &&
    lng <= UM_BOUNDS.maxLng
  );
}

/**
 * Zero-cost Google Maps deep link opening a place or coordinate directly in Google Maps.
 */
export function buildGoogleMapsPlaceUrl(coord: [number, number], label?: string): string {
  const [lng, lat] = coord;
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  const query = label?.trim()
    ? `${label.trim()} Universiti Malaya (${latStr},${lngStr})`
    : `${latStr},${lngStr}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * Zero-cost Google Street View panorama link at the target campus coordinate.
 */
export function buildGoogleStreetViewUrl(coord: [number, number]): string {
  const [lng, lat] = coord;
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Zero-cost Google Maps Directions deep link for external comparison or off-campus transit.
 */
export function buildGoogleMapsDirectionsUrl(
  origin: [number, number] | null,
  destination: [number, number],
  mode: 'walk' | 'bike' | 'bus' | 'drive' = 'walk',
): string {
  const modeMap: Record<'walk' | 'bike' | 'bus' | 'drive', string> = {
    walk: 'walking',
    bike: 'bicycling',
    bus: 'transit',
    drive: 'driving',
  };
  const params = new URLSearchParams({
    api: '1',
    destination: `${destination[1].toFixed(6)},${destination[0].toFixed(6)}`,
    travelmode: modeMap[mode],
  });
  if (origin) {
    params.set('origin', `${origin[1].toFixed(6)},${origin[0].toFixed(6)}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function sanitizeExternalHttpsUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, 360);
  } catch {
    return '';
  }
}

export function inferPlaceCategory(text: string): CommunityPlaceCategory {
  const lower = text.toLowerCase();
  if (/(cafe|café|coffee|kafe|kafeteria|canteen|food|restaurant|kopitiam|bakery|tea|zus|starbucks|he&she|richiamo|mart|kk mart|7-eleven|bistro|nasi|makan|dining)/i.test(lower)) {
    return 'food';
  }
  if (/(surau|mosque|masjid|musolla|prayer)/i.test(lower)) {
    return 'surau';
  }
  if (/(print|photostat|copy|bookshop|bookstore|atm|bank|pos|clinic|klinik|pharmacy|laundry|dobi|barber|salon|stationary|stationery)/i.test(lower)) {
    return 'services';
  }
  if (/(library|perpustakaan|study|reading|lounge|learning hub|cube)/i.test(lower)) {
    return 'study';
  }
  if (/(parking|car park|parkir|gate|pintu|dropoff|drop-off)/i.test(lower)) {
    return 'parking';
  }
  if (/(dewan|auditorium|hall|lab|makmal|bilik|room|studio|office|pejabat|dk\d|bk\d|bt\d|tutorial)/i.test(lower)) {
    return 'room';
  }
  if (/(gym|sport|court|pool|stadium|field|padang|track|student|kps|perdanasiswa|kolej|hostel|clinic)/i.test(lower)) {
    return 'facility';
  }
  return 'other';
}

function decodeUrlPlaceName(segment: string): string {
  try {
    return decodeURIComponent(segment.replace(/\+/g, ' '))
      .replace(/,?\s*Universiti Malaya.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
  } catch {
    return segment.replace(/\+/g, ' ').trim().slice(0, 100);
  }
}

export interface GoogleMapsParseResult {
  place: ParsedGoogleMapsPlace | null;
  error?: string;
  isShortLink?: boolean;
}

/**
 * Parses a Google Maps URL (full place URL, @lat,lng, !3d...!4d..., q=lat,lng)
 * or raw "lat, lng" coordinate input into a structured UM campus pin candidate.
 */
export function parseGoogleMapsInput(rawInput: string): GoogleMapsParseResult {
  const input = rawInput.trim();
  if (!input) {
    return { place: null, error: 'Paste a Google Maps link or latitude, longitude coordinates.' };
  }

  // Detect shortened redirect links which browsers cannot resolve cross-origin on static sites
  if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(input)) {
    return {
      place: null,
      isShortLink: true,
      error:
        'Short links (maps.app.goo.gl) redirect cross-origin. Open the link once and copy the full URL from the address bar, or long-press the pin in Google Maps to copy coordinates.',
    };
  }

  let lat: number | null = null;
  let lng: number | null = null;
  let name = '';
  let sourceUrl = '';

  // 1. Try URL parsing first
  if (/^https?:\/\//i.test(input)) {
    sourceUrl = sanitizeExternalHttpsUrl(input);
    // Prefer exact pin coordinates (!3dLAT!4dLNG) over viewport center (@LAT,LNG)
    const bangMatch = input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    const atMatch = input.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    const queryCoordMatch = input.match(/[?&](?:q|query|ll|center|viewpoint)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i);

    if (bangMatch) {
      lat = Number(bangMatch[1]);
      lng = Number(bangMatch[2]);
    } else if (queryCoordMatch) {
      lat = Number(queryCoordMatch[1]);
      lng = Number(queryCoordMatch[2]);
    } else if (atMatch) {
      lat = Number(atMatch[1]);
      lng = Number(atMatch[2]);
    }

    const placePathMatch = input.match(/\/maps\/place\/([^/?#]+)/i);
    if (placePathMatch?.[1]) {
      const candidate = decodeUrlPlaceName(placePathMatch[1]);
      if (candidate && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(candidate)) {
        name = candidate;
      }
    } else {
      try {
        const u = new URL(input);
        const qParam = u.searchParams.get('q') || u.searchParams.get('query') || '';
        if (qParam && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(qParam.trim())) {
          name = qParam
            .replace(/\(-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\)/g, '')
            .replace(/Universiti Malaya/gi, '')
            .trim()
            .slice(0, 100);
        }
      } catch {
        // Ignore URL parse error
      }
    }
  } else {
    // 2. Raw coordinates or "Name, lat, lng" / "Name | lat, lng"
    const coordMatch = input.match(/(-?\d{1,3}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/);
    if (coordMatch) {
      lat = Number(coordMatch[1]);
      lng = Number(coordMatch[2]);
      const prefix = input.slice(0, coordMatch.index).trim().replace(/[,|\-–:]+$/, '').trim();
      if (prefix.length >= 2) {
        name = prefix.slice(0, 100);
      }
    }
  }

  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      place: null,
      error: 'Could not find coordinates. Paste a full Google Maps URL containing @lat,lng or coordinates like 3.1209, 101.6538.',
    };
  }

  // Auto-correct accidentally swapped (lng, lat) if it lands squarely inside UM when swapped
  if (!isWithinUmCampusBounds(lat, lng) && isWithinUmCampusBounds(lng, lat)) {
    const tmp = lat;
    lat = lng;
    lng = tmp;
  }

  const inUmBounds = isWithinUmCampusBounds(lat, lng);
  return {
    place: {
      name,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      sourceUrl,
      categoryHint: name ? inferPlaceCategory(name) : undefined,
      inUmBounds,
    },
    error: inUmBounds
      ? undefined
      : 'Coordinates fall outside Universiti Malaya campus bounds (3.1035–3.1425, 101.6295–101.6730).',
  };
}

/**
 * Parses multi-line text containing Google Maps URLs, "Name, lat, lng", or CSV rows.
 */
export function parseBulkPlacesText(rawText: string): {
  places: ParsedGoogleMapsPlace[];
  skipped: { line: number; reason: string }[];
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const places: ParsedGoogleMapsPlace[] = [];
  const skipped: { line: number; reason: string }[] = [];

  lines.forEach((line, idx) => {
    // Skip obvious CSV header rows
    if (idx === 0 && /name|title/i.test(line) && /lat/i.test(line) && /l(?:ng|on)/i.test(line)) {
      return;
    }
    const parsed = parseGoogleMapsInput(line);
    if (parsed.place && parsed.place.inUmBounds) {
      places.push({
        ...parsed.place,
        name: parsed.place.name || `UM Pin ${places.length + 1}`,
      });
    } else {
      skipped.push({
        line: idx + 1,
        reason: parsed.error || 'Invalid line',
      });
    }
  });

  return { places, skipped };
}

/**
 * Parses exported Google My Maps KML or GeoJSON files into UM place candidates.
 */
export function parseStructuredPlacesFile(
  filename: string,
  content: string,
): { places: ParsedGoogleMapsPlace[]; skipped: number } {
  const lower = filename.toLowerCase();
  const places: ParsedGoogleMapsPlace[] = [];
  let skipped = 0;

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    try {
      const json = JSON.parse(content) as {
        features?: Array<{
          properties?: Record<string, unknown>;
          geometry?: { type?: string; coordinates?: unknown };
        }>;
      };
      for (const ft of json.features ?? []) {
        if (ft.geometry?.type !== 'Point' || !Array.isArray(ft.geometry.coordinates)) {
          skipped += 1;
          continue;
        }
        const [lng, lat] = ft.geometry.coordinates as [number, number];
        const props = ft.properties ?? {};
        const name = String(props.name || props.title || props.Name || '').trim().slice(0, 100);
        const note = String(props.description || props.Description || '').trim().slice(0, 500);
        const url = sanitizeExternalHttpsUrl(String(props.sourceUrl || props.url || props.google_maps_url || ''));
        if (!name || !isWithinUmCampusBounds(lat, lng)) {
          skipped += 1;
          continue;
        }
        places.push({
          name,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          sourceUrl: url,
          categoryHint: inferPlaceCategory(`${name} ${note}`),
          inUmBounds: true,
          note,
        });
      }
      return { places, skipped };
    } catch {
      return { places: [], skipped: 1 };
    }
  }

  if (lower.endsWith('.kml')) {
    const placemarkRegex = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
    let match: RegExpExecArray | null;
    while ((match = placemarkRegex.exec(content)) !== null) {
      const block = match[1];
      const nameMatch = block.match(/<name[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/name>/i);
      const descMatch = block.match(/<description[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);
      const coordMatch = block.match(/<coordinates[^>]*>\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
      if (!coordMatch) {
        skipped += 1;
        continue;
      }
      const lng = Number(coordMatch[1]);
      const lat = Number(coordMatch[2]);
      const name = (nameMatch?.[1] || '').replace(/<[^>]+>/g, '').trim().slice(0, 100);
      const note = (descMatch?.[1] || '').replace(/<[^>]+>/g, '').trim().slice(0, 500);
      if (!name || !isWithinUmCampusBounds(lat, lng)) {
        skipped += 1;
        continue;
      }
      places.push({
        name,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        sourceUrl: '',
        categoryHint: inferPlaceCategory(`${name} ${note}`),
        inUmBounds: true,
        note,
      });
    }
    return { places, skipped };
  }

  // Default: CSV / plain multi-line links
  const bulk = parseBulkPlacesText(content);
  return { places: bulk.places, skipped: bulk.skipped.length };
}
