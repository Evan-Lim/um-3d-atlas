import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPlaceUrl,
  buildGoogleStreetViewUrl,
  isWithinUmCampusBounds,
  parseBulkPlacesText,
  parseGoogleMapsInput,
  parseStructuredPlacesFile,
} from './googleMapsBridge.ts';
import {
  buildTopographyPeaksGeoJson,
  generateTopographicContours,
  sampleTerrainSlopeAtCoord,
} from './terrainOverlays.ts';
import {
  buildAirQualityStationsGeoJson,
  buildFallbackAirQualityReport,
  classifyUsAqi,
  sampleAirQualityAtCoord,
} from './airQualityUtils.ts';
import {
  buildDiurnalFallbackWeather,
  sampleWeatherAtCoord,
} from './weatherUtils.ts';
import {
  decodeGtfsRtVehicles,
  getUmShuttleServiceStatus,
} from './liveTransitTracker.ts';
import {
  classifyCommunityPlaceMarker,
  getReportMarkerIconId,
  UM_OVERVIEW_LANDMARK_PINS,
} from './mapMarkerClassifier.ts';
import { findRouteScenicSights } from './scenicHighlights.ts';
import {
  buildExportableTurns,
  formatRouteTurnsText,
  selectTurnsForPngCard,
} from './routeImageExport.ts';
import { CampusRouter } from '../routing/pathfinder.ts';
import { ATLAS_CORRIDOR_BOUNDS, REPORT_CATEGORIES, type CommunityPlace } from '../types/community.ts';
import type { ComputedRoute, ElevationGridData, GraphData, SearchItem, TransitData } from '../types/map.ts';

function runTest(name: string, fn: () => void): void {
  fn();
  console.log(`PASS: ${name}`);
}

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');

runTest('parses full Google Maps place URLs preferring exact !3d!4d pin coordinates', () => {
  const url =
    'https://www.google.com/maps/place/He+%26+She+Coffee+UM/@3.120100,101.653000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d3.121450!4d101.654320!16s';
  const res = parseGoogleMapsInput(url);
  assert.ok(res.place);
  assert.equal(res.place.inUmBounds, true);
  assert.equal(res.place.name, 'He & She Coffee UM');
  assert.equal(res.place.lat, 3.12145);
  assert.equal(res.place.lng, 101.65432);
  assert.equal(res.place.categoryHint, 'food');
});

runTest('parses raw coordinates, auto-fixes swapped lng/lat, rejects short links & out-of-UM pins', () => {
  const raw = parseGoogleMapsInput('Tasik Varsiti Deck, 3.1209, 101.6538');
  assert.ok(raw.place);
  assert.equal(raw.place.name, 'Tasik Varsiti Deck');
  assert.equal(raw.place.inUmBounds, true);

  const swapped = parseGoogleMapsInput('101.6538, 3.1209');
  assert.ok(swapped.place);
  assert.equal(swapped.place.inUmBounds, true);
  assert.equal(swapped.place.lat, 3.1209);
  assert.equal(swapped.place.lng, 101.6538);

  const shortLink = parseGoogleMapsInput('https://maps.app.goo.gl/xyz123');
  assert.equal(shortLink.place, null);
  assert.equal(shortLink.isShortLink, true);

  const outside = parseGoogleMapsInput('KLCC, 3.1579, 101.7116');
  assert.ok(outside.place);
  assert.equal(outside.place.inUmBounds, false);
  assert.ok(outside.error);
});

runTest('parses bulk multi-line text, KML, GeoJSON, and CSV files for UM places', () => {
  const bulk = parseBulkPlacesText(
    [
      'name,lat,lng',
      'KK Mart KPS, 3.1208, 101.6552',
      'https://www.google.com/maps/place/UM+Central+Library/@3.1215,101.6532,18z',
      'Outside KL Tower, 3.1528, 101.7038',
    ].join('\n'),
  );
  assert.equal(bulk.places.length, 2);
  assert.equal(bulk.skipped.length, 1);

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml><Document>
    <Placemark><name>Surau FSKTM</name><description>Ground floor prayer room</description><Point><coordinates>101.6508,3.1282,0</coordinates></Point></Placemark>
    <Placemark><name>Far Away</name><Point><coordinates>101.7116,3.1579,0</coordinates></Point></Placemark>
  </Document></kml>`;
  const kmlRes = parseStructuredPlacesFile('um_saved.kml', kml);
  assert.equal(kmlRes.places.length, 1);
  assert.equal(kmlRes.places[0].name, 'Surau FSKTM');
  assert.equal(kmlRes.places[0].categoryHint, 'surau');
  assert.equal(kmlRes.skipped, 1);

  const geojson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Library Print Shop', description: 'Photostat & binding' },
        geometry: { type: 'Point', coordinates: [101.6534, 3.1214] },
      },
    ],
  });
  const gjRes = parseStructuredPlacesFile('um_places.geojson', geojson);
  assert.equal(gjRes.places.length, 1);
  assert.equal(gjRes.places[0].categoryHint, 'services');
});

runTest('builds zero-cost Google Maps place, Street View, and Directions deep links', () => {
  const placeUrl = buildGoogleMapsPlaceUrl([101.6538, 3.1209], 'UM Library');
  assert.ok(placeUrl.startsWith('https://www.google.com/maps/search/?api=1&query='));
  assert.ok(placeUrl.includes('UM%20Library'));

  const svUrl = buildGoogleStreetViewUrl([101.6538, 3.1209]);
  assert.equal(
    svUrl,
    'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=3.120900,101.653800',
  );

  const dirUrl = buildGoogleMapsDirectionsUrl([101.6508, 3.1282], [101.6538, 3.1209], 'walk');
  assert.ok(dirUrl.includes('travelmode=walking'));
  assert.ok(dirUrl.includes('origin=3.128200%2C101.650800'));
  assert.ok(dirUrl.includes('destination=3.120900%2C101.653800'));
});

runTest('enforces distinct default durations, unlimited option, and custom bounds across all 4 report categories', () => {
  assert.equal(REPORT_CATEGORIES.shuttle_crowd.defaultDurationHours, 1);
  assert.equal(REPORT_CATEGORIES.facility_status.defaultDurationHours, 6);
  assert.equal(REPORT_CATEGORIES.path_access.defaultDurationHours, 72);
  assert.equal(REPORT_CATEGORIES.map_correction.defaultDurationHours, 720);
  for (const meta of Object.values(REPORT_CATEGORIES)) {
    assert.ok(meta.durationOptions.length >= 4);
    assert.ok(meta.maxDurationHours >= meta.defaultDurationHours);
    assert.equal(meta.allowUntilResolved, true);
    assert.ok(
      meta.durationOptions.some((opt) => opt.hours === 0 && opt.label === 'Unlimited'),
      `${meta.id} must offer an Unlimited duration option`,
    );
  }
});

runTest('generates 5m minor and 10m labeled major topographic contours from real UM DEM', () => {
  const grid = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_elevation.json'), 'utf-8'),
  ) as ElevationGridData;
  const contours = generateTopographicContours(grid, 5, 10);
  assert.ok(contours.features.length > 50, 'should generate dozens of stitched contour polylines');
  const major = contours.features.filter((f) => Boolean(f.properties?.isMajor));
  const minor = contours.features.filter((f) => !f.properties?.isMajor);
  assert.ok(major.length > 10, 'should contain 10m major index contours');
  assert.ok(minor.length > 10, 'should contain 5m minor contours');
  assert.match(String(major[0].properties?.label), /^\d+m$/);
});

runTest('classifies US AQI categories and constructs valid 9-point UM-KL Sentral corridor fallback AQI report', () => {
  assert.equal(classifyUsAqi(32).category, 'good');
  assert.equal(classifyUsAqi(72).category, 'moderate');
  assert.equal(classifyUsAqi(128).category, 'sensitive');
  assert.equal(classifyUsAqi(175).category, 'unhealthy');

  const fallback = buildFallbackAirQualityReport();
  assert.equal(fallback.gridSamples.length, 9);
  assert.ok(
    fallback.gridSamples.every(
      (s) =>
        s.lat >= ATLAS_CORRIDOR_BOUNDS.minLat &&
        s.lat <= ATLAS_CORRIDOR_BOUNDS.maxLat &&
        s.lng >= ATLAS_CORRIDOR_BOUNDS.minLng &&
        s.lng <= ATLAS_CORRIDOR_BOUNDS.maxLng,
    ),
  );
  const stationsGeo = buildAirQualityStationsGeoJson(fallback);
  assert.equal(stationsGeo.features.length, 9);
  const rimbaSample = sampleAirQualityAtCoord([101.6552, 3.1312], fallback);
  const sentralSample = sampleAirQualityAtCoord([101.6862, 3.1342], fallback);
  assert.ok(rimbaSample.usAqi < sentralSample.usAqi, 'Rimba Ilmu canopy should read cleaner than KL Sentral arterial');
});

runTest('computes scenic meandering route vs direct route on real UM graph and green context', () => {
  const graph = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_graph.json'), 'utf-8'),
  ) as GraphData;
  const ctxBundle = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_context.geojson'), 'utf-8'),
  ) as {
    parks: GeoJSON.FeatureCollection;
    water: GeoJSON.FeatureCollection;
  };
  const jogging = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_jogging.geojson'), 'utf-8'),
  ) as GeoJSON.FeatureCollection;

  const router = new CampusRouter(graph, undefined, {
    parks: ctxBundle.parks,
    water: ctxBundle.water,
    jogging,
  });

  const origin: SearchItem = {
    id: 'origin-fsktm',
    kind: 'faculty',
    title: 'FSKTM',
    subtitle: 'Faculty',
    keywords: 'fsktm',
    center: [101.6506, 3.1282],
    entrance_node: -1,
  };
  const dest: SearchItem = {
    id: 'dest-dtc',
    kind: 'faculty',
    title: 'Dewan Tunku Canselor',
    subtitle: 'Hall',
    keywords: 'dtc',
    center: [101.6556, 3.1213],
    entrance_node: -1,
  };

  const direct = router.computeRoute(origin, dest, 'walk', { scenic: false });
  const scenic = router.computeRoute(origin, dest, 'walk', { scenic: true });
  assert.ok(direct, 'direct route must exist');
  assert.ok(scenic, 'scenic route must exist');
  assert.equal(direct.scenicUsed, false);
  assert.equal(scenic.scenicUsed, true);
  assert.ok(typeof scenic.greenPathPct === 'number' && scenic.greenPathPct >= 0);
  assert.ok(
    scenic.totalDistanceM <= direct.totalDistanceM * 1.48,
    'scenic route should stay within reasonable meandering detour ratio',
  );
});

runTest('validates bundled verified UM everyday places catalog', () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_places_catalog.json'), 'utf-8'),
  ) as Array<{ id: string; name: string; lat: number; lng: number; status: string }>;
  assert.ok(catalog.length >= 100, 'catalog should include 100+ verified UM places');
  for (const item of catalog) {
    assert.ok(item.id && item.name);
    assert.equal(item.status, 'verified');
    assert.equal(
      isWithinUmCampusBounds(item.lat, item.lng),
      true,
      `catalog place ${item.name} must be inside UM bounds`,
    );
  }
});

runTest('classifies zoom-gated category markers, park icons, unverified rings, and overview landmarks', () => {
  const lake = classifyCommunityPlaceMarker({
    name: 'Tasik Varsiti',
    category: 'facility',
    description: 'Lakeside park',
    status: 'verified',
  });
  assert.equal(lake.visualCategory, 'park');
  assert.equal(lake.importanceTier, 1);
  assert.equal(lake.iconId, 'dot-park');

  const cafe = classifyCommunityPlaceMarker({
    name: 'He & She Coffee UM',
    category: 'food',
    description: 'Campus cafe',
    status: 'verified',
  });
  assert.equal(cafe.visualCategory, 'food');
  assert.equal(cafe.importanceTier, 2);
  assert.equal(cafe.iconId, 'dot-food');

  const unverifiedRoom = classifyCommunityPlaceMarker({
    name: 'Hidden Lab B2',
    category: 'room',
    description: 'Basement lab',
    status: 'unverified',
  });
  assert.equal(unverifiedRoom.importanceTier, 3);
  assert.equal(unverifiedRoom.iconId, 'dot-room-unverified');

  assert.equal(getReportMarkerIconId('shuttle_crowd'), 'report-shuttle');
  assert.equal(getReportMarkerIconId('facility_status'), 'report-facility');
  assert.equal(getReportMarkerIconId('path_access'), 'report-path');
  assert.equal(getReportMarkerIconId('map_correction'), 'report-correction');

  assert.ok(UM_OVERVIEW_LANDMARK_PINS.length >= 5);
  for (const pin of UM_OVERVIEW_LANDMARK_PINS) {
    assert.equal(isWithinUmCampusBounds(pin.lat, pin.lng), true, `${pin.name} must be inside UM`);
  }
});

runTest('decodes minimal GTFS-RT Protobuf VehiclePosition feed and validates UM MYT shuttle rules', () => {
  // Hand-crafted FeedMessage -> FeedEntity(id="e1", vehicle=VehiclePosition(trip.route_id="T789", pos(3.1209, 101.6538), vehicle.label="WXY1234"))
  const encodeStrField = (fieldNum: number, str: string): number[] => {
    const bytes = Array.from(new TextEncoder().encode(str));
    return [(fieldNum << 3) | 2, bytes.length, ...bytes];
  };
  const encodeFloatField = (fieldNum: number, val: number): number[] => {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, val, true);
    return [(fieldNum << 3) | 5, ...new Uint8Array(buf)];
  };
  const wrapMsg = (fieldNum: number, payload: number[]): number[] => [
    (fieldNum << 3) | 2,
    payload.length,
    ...payload,
  ];

  const tripMsg = encodeStrField(5, 'T789');
  const posMsg = [...encodeFloatField(1, 3.1209), ...encodeFloatField(2, 101.6538)];
  const vehDescMsg = [...encodeStrField(1, 'v-789'), ...encodeStrField(2, 'WXY1234')];
  const vehPosMsg = [...wrapMsg(1, tripMsg), ...wrapMsg(2, posMsg), ...wrapMsg(8, vehDescMsg)];
  const entityMsg = [...encodeStrField(1, 'e1'), ...wrapMsg(4, vehPosMsg)];
  const feedBytes = new Uint8Array(wrapMsg(2, entityMsg));

  const decoded = decodeGtfsRtVehicles(feedBytes.buffer);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].routeId, 'T789');
  assert.equal(decoded[0].vehicleLabel, 'WXY1234');
  assert.ok(Math.abs(decoded[0].lat - 3.1209) < 1e-4);
  assert.ok(Math.abs(decoded[0].lng - 101.6538) < 1e-4);

  // Wednesday 10:15 MYT (02:15 UTC) -> operating
  const wedMorning = getUmShuttleServiceStatus(new Date('2026-05-06T02:15:00Z'));
  assert.equal(wedMorning.operating, true);
  assert.equal(wedMorning.reason, 'operating');

  // Friday 13:15 MYT (05:15 UTC) -> Friday prayer break (12:30–14:30)
  const friPrayer = getUmShuttleServiceStatus(new Date('2026-05-08T05:15:00Z'));
  assert.equal(friPrayer.operating, false);
  assert.equal(friPrayer.reason, 'friday-break');

  // Saturday 11:00 MYT (03:00 UTC) -> weekend off
  const satMidday = getUmShuttleServiceStatus(new Date('2026-05-09T03:00:00Z'));
  assert.equal(satMidday.operating, false);
  assert.equal(satMidday.reason, 'weekend');
});

runTest('samples terrain walkability slope grade, named topo peaks, weather canopy cooling, and 11-route transit dataset', () => {
  const grid = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_elevation.json'), 'utf-8'),
  ) as ElevationGridData;
  const peaks = buildTopographyPeaksGeoJson(grid);
  assert.ok(peaks.features.length >= 7);

  const sample = sampleTerrainSlopeAtCoord([101.6558, 3.1288], grid);
  assert.ok(sample);
  assert.ok(sample.elevationM > 30);
  assert.ok(['flat', 'moderate', 'steep'].includes(sample.gradeTier));

  const weather = buildDiurnalFallbackWeather(new Date('2026-05-06T06:00:00Z')); // 14:00 MYT
  const rimbaWx = sampleWeatherAtCoord([101.6562, 3.1306], weather, grid);
  const sentralWx = sampleWeatherAtCoord([101.6862, 3.1342], weather, grid);
  assert.ok(rimbaWx.feelsLikeC < sentralWx.feelsLikeC, 'Rimba Ilmu canopy should feel cooler than KL Sentral');

  const transit = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_transit.json'), 'utf-8'),
  ) as TransitData;
  assert.equal(transit.routes.length, 11);
  const ids = new Set(transit.routes.map((r) => r.id));
  for (const expected of ['UM-A', 'UM-B', 'UM-AB', 'UM-BA', 'UM-C', 'UM-D', 'UM-E', 'T789', 'T815', 'LRT-KJ', 'MRT-KG']) {
    assert.ok(ids.has(expected), `um_transit.json must contain ${expected}`);
  }
});

runTest('verifies corrected campus pin locations and discovers scenic sights along scenic routes', () => {
  const tasikPin = UM_OVERVIEW_LANDMARK_PINS.find((p) => p.id === 'landmark_tasik_varsiti');
  const rimbaPin = UM_OVERVIEW_LANDMARK_PINS.find((p) => p.id === 'landmark_rimba_ilmu');
  const libraryPin = UM_OVERVIEW_LANDMARK_PINS.find((p) => p.id === 'landmark_central_library');
  assert.ok(tasikPin && rimbaPin && libraryPin);
  assert.ok(Math.abs(tasikPin.lat - 3.119236) < 0.0005 && Math.abs(tasikPin.lng - 101.657405) < 0.0005);
  assert.ok(Math.abs(rimbaPin.lat - 3.130983) < 0.0005 && Math.abs(rimbaPin.lng - 101.657283) < 0.0005);
  assert.ok(Math.abs(libraryPin.lat - 3.120388) < 0.0005 && Math.abs(libraryPin.lng - 101.653979) < 0.0005);

  const catalog = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'um_places_catalog.json'), 'utf-8'),
  ) as Array<{ id: string; name: string; lat: number; lng: number }>;
  const seedMuseum = catalog.find((p) => p.id === 'seed_gm_007');
  const seedChancellery = catalog.find((p) => p.id === 'seed_gm_014');
  const seedRumah = catalog.find((p) => p.id === 'seed_gm_035');
  assert.ok(seedMuseum && seedChancellery && seedRumah);
  assert.ok(Math.abs(seedMuseum.lat - 3.118223) < 0.0005 && Math.abs(seedMuseum.lng - 101.653154) < 0.0005);
  assert.ok(Math.abs(seedChancellery.lat - 3.120314) < 0.0005 && Math.abs(seedChancellery.lng - 101.657623) < 0.0005);
  assert.ok(Math.abs(seedRumah.lat - 3.122382) < 0.0005 && Math.abs(seedRumah.lng - 101.657188) < 0.0005);
  for (const entry of catalog) {
    assert.equal(isWithinUmCampusBounds(entry.lat, entry.lng), true, `${entry.name} should stay within UM bounds`);
  }

  const route: ComputedRoute = {
    mode: 'walk',
    stepFreeUsed: false,
    scenicUsed: true,
    coordinates: [
      [101.653979, 3.120388],
      [101.656602, 3.121467],
      [101.657405, 3.119236],
    ],
    segments: [
      {
        coordinates: [
          [101.653979, 3.120388],
          [101.656602, 3.121467],
          [101.657405, 3.119236],
        ],
        kind: 'footway',
      },
    ],
    totalDistanceM: 520,
    estimatedMinutes: 7,
    shortcutCount: 0,
    stepsCount: 0,
    busRoutesUsed: [],
    steps: [
      {
        instruction: 'Walk east past library plaza',
        detail: 'Walkway',
        distanceM: 280,
        kind: 'footway',
        coord: [101.656602, 3.121467],
      },
      {
        instruction: 'Continue south beside Tasik Varsiti',
        detail: 'Lakeside path',
        distanceM: 240,
        kind: 'footway',
        coord: [101.657405, 3.119236],
      },
    ],
    originLabel: 'UM Central Library',
    destLabel: 'Tasik Varsiti',
  };

  const extraCommunity: CommunityPlace[] = [
    {
      id: 'comm_garden',
      name: 'Faculty Herb Garden',
      category: 'facility',
      description: 'Quiet garden along the walk',
      floorNote: 'Ground courtyard',
      lat: 3.1206,
      lng: 101.6552,
      sourceUrl: '',
      status: 'verified',
      authorUid: 'tester',
      authorDisplayName: 'Tester',
      confirmCount: 3,
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
  ];

  const sights = findRouteScenicSights(route, extraCommunity);
  assert.ok(sights.length >= 2, 'Expected curated and community scenic sights near route');
  assert.ok(sights.some((s) => s.name.includes('Tasik Varsiti')));
  assert.ok(sights.some((s) => s.name === 'Faculty Herb Garden'));
  for (const sight of sights) {
    assert.ok(sight.stepIndex >= 0 && sight.stepIndex < route.steps.length);
  }
});

runTest('extracts turns to take, prioritizes key maneuvers, and formats turn-by-turn text export', () => {
  const sampleRoute: ComputedRoute = {
    mode: 'walk',
    stepFreeUsed: false,
    coordinates: [
      [101.6539, 3.1203],
      [101.6552, 3.1208],
      [101.6566, 3.1214],
    ],
    segments: [
      {
        coordinates: [
          [101.6539, 3.1203],
          [101.6552, 3.1208],
          [101.6566, 3.1214],
        ],
        kind: 'footway',
      },
    ],
    totalDistanceM: 480,
    estimatedMinutes: 6,
    shortcutCount: 0,
    stepsCount: 0,
    busRoutesUsed: [],
    steps: [
      { instruction: 'Head east on Lingkaran Budi', detail: 'Footway', distanceM: 160, kind: 'footway', coord: [101.6539, 3.1203] },
      { instruction: 'Turn left toward Dewan Tunku Canselor', detail: 'Campus road', distanceM: 210, kind: 'road', coord: [101.6552, 3.1208] },
      { instruction: 'Take stairs down to plaza', detail: 'Steps', distanceM: 110, kind: 'steps', coord: [101.6560, 3.1211] },
      { instruction: 'Arrive at DTC Plaza', detail: 'Destination', distanceM: 0, kind: 'indoor', coord: [101.6566, 3.1214] },
    ],
    originLabel: 'Library',
    destLabel: 'DTC Plaza',
  };

  const turns = buildExportableTurns(sampleRoute);
  assert.equal(turns.length, 4);
  assert.equal(turns[0].kind, 'start');
  assert.equal(turns[1].kind, 'left');
  assert.equal(turns[2].kind, 'steps');
  assert.equal(turns[3].kind, 'arrive');
  assert.equal(turns[2].cumDistanceM, 370);

  const selected = selectTurnsForPngCard(turns, 3);
  assert.equal(selected.rows.length, 3);
  assert.equal(selected.omittedCount, 1);
  assert.equal(selected.rows[selected.rows.length - 1].kind, 'arrive');

  const text = formatRouteTurnsText(sampleRoute, 'Morning DTC Walk');
  assert.ok(text.includes('Morning DTC Walk'));
  assert.ok(text.includes('1. Head east on Lingkaran Budi (160 m)'));
  assert.ok(text.includes('2. Turn left toward Dewan Tunku Canselor (210 m)'));
  assert.ok(text.includes('4. Arrive at DTC Plaza'));
});

console.log('All community, Google Maps bridge, terrain, weather, AQI, live transit, marker tier, and scenic routing tests passed.');
