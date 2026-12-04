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
import { generateTopographicContours } from './terrainOverlays.ts';
import {
  buildFallbackAirQualityReport,
  classifyUsAqi,
} from './airQualityUtils.ts';
import {
  classifyCommunityPlaceMarker,
  getReportMarkerIconId,
  UM_OVERVIEW_LANDMARK_PINS,
} from './mapMarkerClassifier.ts';
import { CampusRouter } from '../routing/pathfinder.ts';
import { REPORT_CATEGORIES } from '../types/community.ts';
import type { ElevationGridData, GraphData, SearchItem } from '../types/map.ts';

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

runTest('enforces distinct default durations and custom bounds across all 4 report categories', () => {
  assert.equal(REPORT_CATEGORIES.shuttle_crowd.defaultDurationHours, 1);
  assert.equal(REPORT_CATEGORIES.facility_status.defaultDurationHours, 6);
  assert.equal(REPORT_CATEGORIES.path_access.defaultDurationHours, 72);
  assert.equal(REPORT_CATEGORIES.map_correction.defaultDurationHours, 720);
  for (const meta of Object.values(REPORT_CATEGORIES)) {
    assert.ok(meta.durationOptions.length >= 4);
    assert.ok(meta.maxDurationHours >= meta.defaultDurationHours);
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

runTest('classifies US AQI categories and constructs valid 5-point UM fallback AQI report', () => {
  assert.equal(classifyUsAqi(32).category, 'good');
  assert.equal(classifyUsAqi(72).category, 'moderate');
  assert.equal(classifyUsAqi(128).category, 'sensitive');
  assert.equal(classifyUsAqi(175).category, 'unhealthy');

  const fallback = buildFallbackAirQualityReport();
  assert.equal(fallback.gridSamples.length, 5);
  assert.ok(fallback.gridSamples.every((s) => isWithinUmCampusBounds(s.lat, s.lng)));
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

console.log('All community, Google Maps bridge, terrain, AQI, marker tier, and scenic routing tests passed.');
