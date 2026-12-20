import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Icon } from './components/Icon';
import { AtlasGuideModal } from './components/AtlasGuideModal';
import { CampusConditionsBar } from './components/CampusConditionsBar';
import { CommunityHubSheet, type CommunityReportPrefill } from './components/CommunityHubSheet';
import { CustomRoutePanel } from './components/CustomRoutePanel';
import { DirectionsPanel } from './components/DirectionsPanel';
import { EnvironmentalMapLegend } from './components/EnvironmentalMapLegend';
import { FirebaseErrorBoundary } from './components/FirebaseErrorBoundary';
import { FloorControls } from './components/FloorControls';
import { InspectorPanel } from './components/InspectorPanel';
import { LayerControls } from './components/LayerControls';
import { LiveNavHud } from './components/LiveNavHud';
import { MapToolsDock } from './components/MapToolsDock';
import { RouteOverviewBar } from './components/RouteOverviewBar';
import { SavedPlacesSheet } from './components/SavedPlacesSheet';
import { SearchBar, type SearchFilterChip } from './components/SearchBar';
import { ShareRouteModal } from './components/ShareRouteModal';
import { TransitHubModal } from './components/TransitHubModal';
import { ZoneBanner } from './components/ZoneBanner';
import { ZoneDirectoryModal } from './components/ZoneDirectoryModal';
import { UmLogoMark } from './components/UmLogoMark';
import { type CameraCommand, UmMapCanvas, type UmContextBundle } from './components/UmMapCanvas';
import { CampusRouter, distMeters } from './routing/pathfinder';
import { applyZonePalette, zoneKindLabel } from './theme';
import {
  auth,
  classifyAuthIssue,
  completeGoogleRedirectSignIn,
  isAtlasAdminUser,
  signInWithGoogleAccount as signInWithGoogle,
  signOutAccount as signOutAtlas,
  testFirestoreConnection,
  type FirebaseAuthIssue,
} from './firebase/firebase';
import { installHorizontalDragScroll } from './utils/horizontalDragScroll';
import { findRouteScenicSights, type RouteScenicSight } from './utils/scenicHighlights';
import {
  isReportCurrentlyActive,
  subscribeCampusReports,
  subscribeCommunityPlaces,
} from './firebase/communityService';
import {
  computeRemainingElevation,
  computeRouteElevationProfile,
  sampleElevation,
} from './utils/elevationUtils';
import {
  buildDiurnalFallbackWeather,
  fetchCampusWeather,
  sampleWeatherAtCoord,
} from './utils/weatherUtils';
import {
  buildFallbackAirQualityReport,
  fetchCampusAirQuality,
  sampleAirQualityAtCoord,
} from './utils/airQualityUtils';
import { sampleTerrainSlopeAtCoord } from './utils/terrainOverlays';
import {
  buildScheduleSyncedVehicles,
  fetchLivePrasaranaVehicles,
} from './utils/liveTransitTracker';
import {
  buildTrafficOverlayGeoJson,
  fetchLiveCorridorTrafficSummary,
} from './utils/trafficUtils';
import {
  COMMUNITY_PLACE_CATEGORY_META,
  type CampusAirQualityReport,
  type CampusReport,
  type CommunityPlace,
  type EnvironmentalOverlayMode,
  type WeatherMapSubMode,
} from './types/community';
import { UM_OVERVIEW_LANDMARK_PINS } from './utils/mapMarkerClassifier';
import {
  computeCustomRoute,
  decodeCustomAnchors,
  encodeCustomAnchors,
  filterRemainingStops,
  findInsertLegIndex,
  isCoordAtUserLocation,
  isOriginAtUserLocation,
  projectPointOntoPolyline,
} from './utils/routeTools';
import {
  type ActivePanel,
  type RecommendedPlace,
  buildAtlasShareUrl,
  buildRecommendedPlaces,
  buildZoneSpatialIndex,
  compareAllModes,
  findZoneAtCoord,
  optimizeStopOrder,
  parseAtlasUrlParams,
  persistDarkMode,
  pushRecentPlace,
  readPersistedDarkMode,
  resolvePanelToggle,
  resolveZoneTransition,
  toggleSavedPlace,
} from './utils/atlasUtils';
import {
  encodeZeroWidthWatermark,
  installRuntimeProvenance,
  resolveShareBaseUrl,
} from './utils/atlasProvenance';
import {
  mountSelfHealingAttribution,
  type SelfHealingAttributionHandle,
} from './utils/selfHealingAttribution';
import {
  copyTextViaAndroidBridge,
  notifyAndroidAppReady,
  shareTextViaAndroidBridge,
  syncAndroidSystemTheme,
} from './utils/androidBridge';
import type {
  BuildingProps,
  CampusWeatherReport,
  ComputedRoute,
  CustomRouteAnchor,
  ElevationGridData,
  FacultyProps,
  GraphData,
  LiveTransitVehicle,
  MapLayerVisibility,
  MapProbeReading,
  PickTarget,
  RoomProps,
  RouteMode,
  RouteStep,
  RouteStopSlot,
  RouteWaypoint,
  SearchItem,
  TransitData,
  TransitRoute,
  UserLocation,
  ZoneTransitionEvent,
} from './types/map';

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const EMPTY_CONTEXT: UmContextBundle = {
  roads: EMPTY_FC,
  water: EMPTY_FC,
  parks: EMPTY_FC,
  pois: EMPTY_FC,
};
const EMPTY_TRANSIT: TransitData = { routes: [], geojson: EMPTY_FC };
const UM_CENTER: [number, number] = [101.6538, 3.1209];

const SAVED_STORAGE_KEY = 'um-atlas-saved-v1';
const RECENT_STORAGE_KEY = 'um-atlas-recent-v1';

const DEFAULT_SAVED_KEYS = [
  'faculty:FSKTM',
  'faculty:FK',
  'rail_station:station-mrt-phileo',
];

/** Realistic simulation speeds in m/s (walking, cycling, campus shuttle, driving). */
const SIM_SPEED_MPS: Record<RouteMode, number> = { walk: 1.4, bike: 4.1, bus: 6.5, drive: 9 };

function computeBearing(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1e-9) return 0;
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

function userLocationItem(location: UserLocation): SearchItem {
  return {
    id: 'user-location',
    kind: 'point',
    title: 'Current location',
    subtitle: 'Your device location',
    keywords: 'current location my location gps here me',
    center: location.coord,
    entrance_node: -1,
  };
}

function coordsBounds(coords: [number, number][]): [[number, number], [number, number]] | null {
  if (coords.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

function loadStoredArray(key: string, fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  return fallback;
}

export function App() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [boundary, setBoundary] = useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [facultiesGeo, setFacultiesGeo] = useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [buildingsGeo, setBuildingsGeo] = useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [roomsGeo, setRoomsGeo] = useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [context, setContext] = useState<UmContextBundle>(EMPTY_CONTEXT);
  const [joggingGeo, setJoggingGeo] = useState<GeoJSON.FeatureCollection>(EMPTY_FC);
  const [transitData, setTransitData] = useState<TransitData>(EMPTY_TRANSIT);
  const [elevationGrid, setElevationGrid] = useState<ElevationGridData | null>(null);
  const [baseSearchItems, setBaseSearchItems] = useState<SearchItem[]>([]);
  const [catalogPlaces, setCatalogPlaces] = useState<CommunityPlace[]>([]);
  const [liveCommunityPlaces, setLiveCommunityPlaces] = useState<CommunityPlace[]>([]);
  const [campusReports, setCampusReports] = useState<CampusReport[]>([]);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<FirebaseAuthIssue | null>(null);
  const [graphStats, setGraphStats] = useState({ nodes: 0, edges: 0 });
  const [routerReady, setRouterReady] = useState(false);
  const [mapCenterCoord, setMapCenterCoord] = useState<[number, number]>(UM_CENTER);
  const [campusWeather, setCampusWeather] = useState<CampusWeatherReport>(() =>
    buildDiurnalFallbackWeather(),
  );
  const [campusAirQuality, setCampusAirQuality] = useState<CampusAirQualityReport>(() =>
    buildFallbackAirQualityReport(),
  );
  const [weatherLoading, setWeatherLoading] = useState(false);
  const routerRef = useRef<CampusRouter | null>(null);
  const appliedUrlRef = useRef(false);

  const isAdmin = useMemo(() => isAtlasAdminUser(authUser), [authUser]);
  const googleUser = useMemo(() => (authUser && !authUser.isAnonymous ? authUser : null), [authUser]);

  const activeCampusReports = useMemo(
    () => campusReports.filter((r) => isReportCurrentlyActive(r)),
    [campusReports],
  );

  const allCommunityPlaces = useMemo<CommunityPlace[]>(() => {
    const visibleLive = liveCommunityPlaces.filter((p) => p.status !== 'rejected');
    const combined = [...visibleLive, ...catalogPlaces];
    const extras = UM_OVERVIEW_LANDMARK_PINS.filter((lm) => {
      const lmLower = lm.name.toLowerCase();
      return !combined.some(
        (existing) =>
          existing.name.toLowerCase() === lmLower ||
          distMeters([existing.lng, existing.lat], [lm.lng, lm.lat]) < 65,
      );
    });
    return [...extras, ...combined];
  }, [liveCommunityPlaces, catalogPlaces]);

  const searchItems = useMemo<SearchItem[]>(() => {
    if (allCommunityPlaces.length === 0) return baseSearchItems;
    const communitySearchItems: SearchItem[] = allCommunityPlaces.map((pl) => {
      const catLabel = COMMUNITY_PLACE_CATEGORY_META[pl.category]?.label ?? 'UM Place';
      return {
        id: pl.id,
        kind: 'community_place',
        title: pl.name,
        subtitle: [catLabel, pl.floorNote || pl.description].filter(Boolean).join(' · '),
        keywords: `${pl.name} ${catLabel} ${pl.category} ${pl.description} ${pl.floorNote} community place`.toLowerCase(),
        center: [pl.lng, pl.lat],
        entrance_node: -1,
        category: pl.category,
        communityStatus: pl.status === 'verified' ? 'verified' : 'unverified',
        sourceUrl: pl.sourceUrl || undefined,
        isCatalogSeed: pl.isCatalogSeed,
      };
    });
    return [...baseSearchItems, ...communitySearchItems];
  }, [baseSearchItems, allCommunityPlaces]);

  // Theme (Light / Dark) — persisted reliably across reloads
  const [darkMode, setDarkMode] = useState<boolean>(() => readPersistedDarkMode());
  const attributionRef = useRef<SelfHealingAttributionHandle | null>(null);
  const loadingZeroWidthMark = useMemo(() => encodeZeroWidthWatermark(), []);

  useEffect(() => {
    installRuntimeProvenance();
    const handle = mountSelfHealingAttribution({ darkMode });
    attributionRef.current = handle;
    const uninstallHScroll = installHorizontalDragScroll();
    return () => {
      uninstallHScroll();
      handle.destroy();
      attributionRef.current = null;
    };
    // Mount once on startup; darkMode updates flow through attributionRef below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const theme = darkMode ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', darkMode ? '#202124' : '#1a73e8');
    persistDarkMode(darkMode);
    attributionRef.current?.updateDarkMode(darkMode);
    syncAndroidSystemTheme(darkMode);
  }, [darkMode]);

  // Single mutually exclusive panel/drawer state (prevents overlapping tabs/panels)
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');

  const togglePanel = useCallback((target: Exclude<ActivePanel, 'none'>) => {
    setPickTarget(null);
    setCommunityPickMode(false);
    setActivePanel((prev) => resolvePanelToggle(prev, target));
  }, []);

  const closeActivePanel = useCallback(() => {
    setPickTarget(null);
    setCommunityPickMode(false);
    setActivePanel('none');
  }, []);

  // Saved & Recent Places state
  const [savedKeys, setSavedKeys] = useState<string[]>(() =>
    loadStoredArray(SAVED_STORAGE_KEY, DEFAULT_SAVED_KEYS),
  );
  const [recentKeys, setRecentKeys] = useState<string[]>(() =>
    loadStoredArray(RECENT_STORAGE_KEY, []),
  );

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedKeys));
    } catch {
      // Ignore storage write errors
    }
  }, [savedKeys]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(recentKeys));
    } catch {
      // Ignore storage write errors
    }
  }, [recentKeys]);

  const recordRecentKey = useCallback((key: string) => {
    setRecentKeys((prev) => pushRecentPlace(prev, key));
  }, []);

  // Highlighted Bus Route state
  const [highlightedTransitId, setHighlightedTransitId] = useState<string | null>(null);

  // Selection / Inspector state
  const [activeFaculty, setActiveFaculty] = useState<FacultyProps | null>(null);
  const [activeBuilding, setActiveBuilding] = useState<BuildingProps | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomProps | null>(null);
  const [activePoi, setActivePoi] = useState<SearchItem | null>(null);
  const [activeFloor, setActiveFloor] = useState<number | 'all'>('all');
  const [xrayEnabled, setXrayEnabled] = useState(true);
  const [is3D, setIs3D] = useState(true);
  const [visibility, setVisibility] = useState<MapLayerVisibility>({
    boundary: true,
    faculties: true,
    roads: true,
    pathways: true,
    joggingRoutes: true,
    busRoutes: true,
    traffic: true,
    buildings3d: true,
    pois: true,
    labels: true,
    communityPlaces: true,
    campusReports: true,
  });

  // Environmental map overlay mode (Standard | Satellite | Weather | Elevation | Topography | Air Quality)
  const [envOverlay, setEnvOverlay] = useState<EnvironmentalOverlayMode>('none');
  const [weatherSubMode, setWeatherSubMode] = useState<WeatherMapSubMode>('rain-clouds');
  const [mapProbe, setMapProbe] = useState<MapProbeReading | null>(null);

  // Live Transit Vehicle Tracking (Prasarana GTFS-RT GPS + MYT schedule-synced rail & UM shuttles)
  const [liveTrackingEnabled, setLiveTrackingEnabled] = useState<boolean>(true);
  const [liveGpsVehicles, setLiveGpsVehicles] = useState<LiveTransitVehicle[]>([]);
  const [liveClockMs, setLiveClockMs] = useState<number>(() => Date.now());

  // Community Hub pin-pick & prefill state
  const [communityPickMode, setCommunityPickMode] = useState(false);
  const [communityPickedCoord, setCommunityPickedCoord] = useState<[number, number] | null>(null);
  const [communityPickedHint, setCommunityPickedHint] = useState<string | undefined>(undefined);
  const [prefillReport, setPrefillReport] = useState<CommunityReportPrefill | null>(null);
  const [focusReportId, setFocusReportId] = useState<string | null>(null);
  const prefillSeqRef = useRef(0);

  // Google-Maps-style top filter chip (synced with quick-jump rail)
  const [activeChip, setActiveChip] = useState<SearchFilterChip>('all');
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  // Directions state: Walk is default (with stepFree disabled by default), Bike 2nd, Bus 3rd, Drive 4th
  const [routeMode, setRouteMode] = useState<RouteMode>('walk');
  const [stepFree, setStepFree] = useState(false);
  const [scenicRoute, setScenicRoute] = useState(false);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [trafficClockMs, setTrafficClockMs] = useState<number>(() => Date.now());
  const [originItem, setOriginItem] = useState<SearchItem | null>(null);
  const [routeStops, setRouteStops] = useState<RouteStopSlot[]>([]);
  const [destItem, setDestItem] = useState<SearchItem | null>(null);
  const [routeName, setRouteName] = useState('');
  const [pickTarget, setPickTarget] = useState<PickTarget>(null);
  const stopSeqRef = useRef(0);

  // Custom Route Builder state (separate Draw Route mode with desktop drag-to-snap)
  const [customAnchors, setCustomAnchors] = useState<CustomRouteAnchor[]>([]);
  const [customMode, setCustomMode] = useState<'walk' | 'bike' | 'drive'>('walk');
  const [customSnap, setCustomSnap] = useState(true);
  const [customRouteName, setCustomRouteName] = useState('');
  const customAnchorSeqRef = useRef(0);
  const [activeRouteSource, setActiveRouteSource] = useState<'directions' | 'custom'>('directions');

  // Route Overview + Step Preview + Simulation state
  const [overviewActive, setOverviewActive] = useState(false);
  const [overviewStepIndex, setOverviewStepIndex] = useState(0);
  const [overviewSimulating, setOverviewSimulating] = useState(false);
  const [overviewPaused, setOverviewPaused] = useState(false);
  const [overviewSimSpeed, setOverviewSimSpeed] = useState<1 | 3>(1);
  const [overviewProgressM, setOverviewProgressM] = useState(0);
  const [overviewFollow, setOverviewFollow] = useState(true);

  // Share & PNG Export modal state + Interactive Atlas Guide + WebGL canvas handle
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [searchFocusSignal, setSearchFocusSignal] = useState(0);
  const mapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Derived mutually exclusive open flags
  const zoneDirectoryOpen = activePanel === 'explore';
  const transitHubOpen = activePanel === 'transit';
  const savedSheetOpen = activePanel === 'saved';
  const directionsOpen = activePanel === 'directions';
  const drawOpen = activePanel === 'draw';
  const layersOpen = activePanel === 'layers';
  const communityOpen = activePanel === 'community';

  // Camera command & live map bearing
  const [cameraCmd, setCameraCmd] = useState<CameraCommand | null>(null);
  const [mapBearing, setMapBearing] = useState<number>(-16);
  const camSeqRef = useRef(0);
  const sendCamera = useCallback((cmd: Omit<CameraCommand, 'seq'>) => {
    camSeqRef.current += 1;
    setCameraCmd({ ...cmd, seq: camSeqRef.current });
  }, []);

  /**
   * Ask the browser for a location fix. The site asks once on load and again
   * only when the visitor explicitly presses "Locate" or "Use current location".
   */
  const requestUserLocation = useCallback((announce = false, quiet = false): Promise<UserLocation | null> => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      if (announce) setLocationNotice('Location is not supported by this browser.');
      return Promise.resolve(null);
    }
    if (!quiet) setLocating(true);
    return new Promise<UserLocation | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const location: UserLocation = {
            coord: [position.coords.longitude, position.coords.latitude],
            accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : 0,
            timestamp: position.timestamp,
          };
          setUserLocation(location);
          if (!quiet) setLocating(false);
          setLocationNotice(null);
          resolve(location);
        },
        (error) => {
          if (!quiet) setLocating(false);
          if (announce) {
            setLocationNotice(
              error.code === 1
                ? 'Location permission was denied. Enable it in your browser to use this feature.'
                : 'Could not get a location fix. Check your connection and try again.',
            );
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      );
    });
  }, []);

  // Ask for the visitor's location shortly after the map has loaded.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void requestUserLocation(false, true);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [requestUserLocation]);

  // Location / snackbar messages are transient.
  useEffect(() => {
    if (!locationNotice) return;
    const timer = window.setTimeout(() => setLocationNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [locationNotice]);

  // Live Google-Maps-style Navigation State
  const [navActive, setNavActive] = useState(false);
  const [navSimulating, setNavSimulating] = useState(false);
  const [navPaused, setNavPaused] = useState(false);
  const [navSimSpeed, setNavSimSpeed] = useState<1 | 3>(1);
  const [navFollow, setNavFollow] = useState(true);
  const [navProgressM, setNavProgressM] = useState(0);
  const [liveGpsCoord, setLiveGpsCoord] = useState<[number, number] | null>(null);
  const [liveGpsSpeed, setLiveGpsSpeed] = useState<number | null>(null);
  const lastGpsSampleRef = useRef<{ coord: [number, number]; time: number } | null>(null);
  const [liveGpsHeading, setLiveGpsHeading] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'watching' | 'error'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [reroutedRoute, setReroutedRoute] = useState<ComputedRoute | null>(null);
  const [rerouteState, setRerouteState] = useState<'idle' | 'rerouting' | 'updated'>('idle');
  const passedStopIdsRef = useRef<Set<string>>(new Set());
  const offRouteStreakRef = useRef(0);
  const lastRerouteAtRef = useRef(0);
  const [zoneTransition, setZoneTransition] = useState<ZoneTransitionEvent | null>(null);
  const prevNavZoneRef = useRef<{
    initialized: boolean;
    zone: FacultyProps | null;
    lastTransitionCoord: [number, number] | null;
    lastToastAt: number;
  }>({ initialized: false, zone: null, lastTransitionCoord: null, lastToastAt: 0 });
  const zoneToastSeqRef = useRef(0);

  // Auto-clear transient "Route recalculated" indicator after 3.5 seconds
  useEffect(() => {
    if (rerouteState !== 'updated') return;
    const timer = window.setTimeout(() => setRerouteState('idle'), 3500);
    return () => window.clearTimeout(timer);
  }, [rerouteState]);

  // Notify Kotlin Android host when mounted and register hardware Back button handler
  useEffect(() => {
    notifyAndroidAppReady();
  }, []);

  useEffect(() => {
    window.__umAtlasHandleBack = () => {
      if (shareModalOpen) {
        setShareModalOpen(false);
        return true;
      }
      if (guideOpen) {
        setGuideOpen(false);
        return true;
      }
      if (navActive) {
        setNavActive(false);
        setNavSimulating(false);
        return true;
      }
      if (overviewActive) {
        setOverviewActive(false);
        setOverviewSimulating(false);
        return true;
      }
      if (pickTarget !== null || communityPickMode) {
        setPickTarget(null);
        setCommunityPickMode(false);
        return true;
      }
      if (activePanel !== 'none') {
        setActivePanel('none');
        return true;
      }
      return false;
    };
    return () => {
      delete window.__umAtlasHandleBack;
    };
  }, [shareModalOpen, guideOpen, navActive, overviewActive, pickTarget, communityPickMode, activePanel]);

  // Fetch static UM dataset on mount using two-stage parallel hydration:
  // Stage 1 loads core 3D map geometry & transit immediately so the map becomes interactive right away;
  // Stage 2 downloads indoor rooms + routing graph concurrently and hydrates CampusRouter seamlessly.
  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        const v = encodeURIComponent(typeof __ATLAS_BUILD_ID__ === 'string' ? __ATLAS_BUILD_ID__ : 'dev');

        // Kick off ALL HTTP fetches concurrently at t=0
        const boundaryReq = fetch(`./data/um_boundary.geojson?v=${v}`);
        const facReq = fetch(`./data/um_faculties.geojson?v=${v}`);
        const bldReq = fetch(`./data/um_buildings.geojson?v=${v}`);
        const ctxReq = fetch(`./data/um_context.geojson?v=${v}`);
        const transitReq = fetch(`./data/um_transit.json?v=${v}`);
        const idxReq = fetch(`./data/um_search_index.json?v=${v}`);
        const jogReq = fetch(`./data/um_jogging.geojson?v=${v}`).catch(() => null);
        const elevReq = fetch(`./data/um_elevation.json?v=${v}`).catch(() => null);
        const catalogReq = fetch(`./data/um_places_catalog.json?v=${v}`).catch(() => null);
        const roomReq = fetch(`./data/um_rooms.geojson?v=${v}`);
        const graphReq = fetch(`./data/um_graph.json?v=${v}`);

        const [
          boundaryRes,
          facRes,
          bldRes,
          ctxRes,
          transitRes,
          idxRes,
          jogRes,
          elevRes,
          catalogRes,
        ] = await Promise.all([
          boundaryReq,
          facReq,
          bldReq,
          ctxReq,
          transitReq,
          idxReq,
          jogReq,
          elevReq,
          catalogReq,
        ]);

        if (
          !boundaryRes.ok ||
          !facRes.ok ||
          !bldRes.ok ||
          !ctxRes.ok ||
          !transitRes.ok ||
          !idxRes.ok
        ) {
          throw new Error('Failed to load UM campus dataset files');
        }

        const [bJson, fJson, buJson, cJson, tJson, sJson, jJson, eJson, catJson] = (await Promise.all([
          boundaryRes.json(),
          facRes.json(),
          bldRes.json(),
          ctxRes.json(),
          transitRes.json(),
          idxRes.json(),
          jogRes && jogRes.ok ? jogRes.json() : Promise.resolve(EMPTY_FC),
          elevRes && elevRes.ok ? elevRes.json() : Promise.resolve(null),
          catalogRes && catalogRes.ok ? catalogRes.json() : Promise.resolve([]),
        ])) as [
          GeoJSON.FeatureCollection,
          GeoJSON.FeatureCollection,
          GeoJSON.FeatureCollection,
          Partial<UmContextBundle> & { features?: GeoJSON.Feature[] },
          TransitData,
          SearchItem[],
          GeoJSON.FeatureCollection,
          ElevationGridData | null,
          CommunityPlace[],
        ];

        if (cancelled) return;

        // Parse um_context.geojson (stored as partitioned { roads, water, parks, pois })
        let ctxBundle: UmContextBundle;
        if (cJson.roads && cJson.water && cJson.parks && cJson.pois) {
          ctxBundle = {
            roads: cJson.roads,
            water: cJson.water,
            parks: cJson.parks,
            pois: cJson.pois,
          };
        } else {
          const roadFeats: GeoJSON.Feature[] = [];
          const waterFeats: GeoJSON.Feature[] = [];
          const parkFeats: GeoJSON.Feature[] = [];
          const poiFeats: GeoJSON.Feature[] = [];
          for (const feat of cJson.features ?? []) {
            const kind = String((feat.properties as Record<string, unknown> | null)?.kind ?? '');
            if (kind === 'road' || kind === 'footway' || kind === 'shortcut' || kind === 'steps') {
              roadFeats.push(feat);
            } else if (kind === 'water') {
              waterFeats.push(feat);
            } else if (kind === 'park' || kind === 'pitch' || kind === 'track') {
              parkFeats.push(feat);
            } else {
              poiFeats.push(feat);
            }
          }
          ctxBundle = {
            roads: { type: 'FeatureCollection', features: roadFeats },
            water: { type: 'FeatureCollection', features: waterFeats },
            parks: { type: 'FeatureCollection', features: parkFeats },
            pois: { type: 'FeatureCollection', features: poiFeats },
          };
        }

        applyZonePalette(fJson, buJson);

        setBoundary(bJson);
        setFacultiesGeo(fJson);
        setBuildingsGeo(buJson);
        setContext(ctxBundle);
        setJoggingGeo(jJson);
        setTransitData(tJson);
        setElevationGrid(eJson);
        setBaseSearchItems(sJson);
        setCatalogPlaces(Array.isArray(catJson) ? catJson : []);

        // Sensible default origin near UM Main Entrance for quick route testing
        const defaultOrigin =
          sJson.find((i) => i.id === 'gate-main') ??
          sJson.find((i) => i.kind === 'gate') ??
          sJson.find((i) => i.id === 'FSKTM') ??
          null;
        setOriginItem(defaultOrigin);

        // Stage 1 complete: reveal interactive 3D map immediately
        setLoading(false);

        // Stage 2: finish rooms + graph hydration without blocking initial map paint
        const [roomRes, graphRes] = await Promise.all([roomReq, graphReq]);
        if (cancelled) return;
        if (!roomRes.ok || !graphRes.ok) {
          throw new Error('Failed to load UM indoor rooms or routing graph');
        }

        const [rJson, gJson] = (await Promise.all([roomRes.json(), graphRes.json()])) as [
          GeoJSON.FeatureCollection,
          GraphData,
        ];
        if (cancelled) return;

        setRoomsGeo(rJson);
        setGraphStats({ nodes: gJson.nodes.length, edges: gJson.edges.length });

        // Micro-yield so any pending map paint commits cleanly before constructing router indices
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        if (cancelled) return;

        routerRef.current = new CampusRouter(gJson, tJson, {
          parks: ctxBundle.parks,
          water: ctxBundle.water,
          jogging: jJson,
        });
        setRouterReady(true);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load map dataset');
          setLoading(false);
        }
      }
    }
    loadAll();
    return () => {
      cancelled = true;
    };
  }, []);

  // Firebase Auth listener + live Firestore subscriptions for community reports & UM places
  useEffect(() => {
    void testFirestoreConnection();
    void completeGoogleRedirectSignIn();
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setAuthUser(u);
      if (u && !u.isAnonymous) setAuthError(null);
    });
    return () => {
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    const unsubReports = subscribeCampusReports(
      (items) => setCampusReports(items),
      (err) => console.warn('Campus reports stream warning:', err.message),
    );
    const unsubPlaces = subscribeCommunityPlaces(
      isAdmin,
      (items) => setLiveCommunityPlaces(items),
      (err) => console.warn('Community places stream warning:', err.message),
    );
    return () => {
      unsubReports();
      unsubPlaces();
    };
  }, [isAdmin]);

  const handleGoogleSignIn = useCallback(async () => {
    const authPromise = signInWithGoogle();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const signedIn = await authPromise;
      if (signedIn) {
        setLocationNotice(`Signed in as ${signedIn.displayName || signedIn.email || 'UM Student'}`);
      }
    } catch (err) {
      const issue = classifyAuthIssue(err);
      if (issue) {
        setAuthError(issue);
        setLocationNotice(issue.message);
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOutAtlas();
      setLocationNotice('Signed out');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  // Fetch live Open-Meteo campus weather + air quality on mount & every 15 minutes
  const refreshCampusWeather = useCallback(async (signal?: AbortSignal) => {
    setWeatherLoading(true);
    try {
      const [report, aqiReport] = await Promise.all([
        fetchCampusWeather(signal),
        fetchCampusAirQuality(signal),
      ]);
      setCampusWeather(report);
      setCampusAirQuality(aqiReport);
    } catch {
      // Ignore abort; network errors are handled with KL diurnal/AQI fallbacks
    } finally {
      setWeatherLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshCampusWeather(controller.signal);
    const interval = window.setInterval(() => {
      void refreshCampusWeather();
    }, 15 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [refreshCampusWeather]);

  // Clear environmental map probe if user switches to an incompatible map type
  useEffect(() => {
    setMapProbe((prev) => {
      if (!prev) return null;
      if (envOverlay === prev.kind) return prev;
      return null;
    });
  }, [envOverlay]);

  // Poll live Prasarana RapidKL GTFS-RT bus positions every 30s when live tracking is active
  useEffect(() => {
    if (!liveTrackingEnabled || transitData.routes.length === 0) {
      setLiveGpsVehicles([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const poll = async () => {
      const gps = await fetchLivePrasaranaVehicles(transitData, controller.signal);
      if (!cancelled) {
        setLiveGpsVehicles(gps);
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 30000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [liveTrackingEnabled, transitData]);

  // Smooth 3-second timetable clock tick for live transit vehicle progression on the 3D map
  useEffect(() => {
    if (!liveTrackingEnabled || !visibility.busRoutes || navActive) return;
    const timer = window.setInterval(() => {
      setLiveClockMs(Date.now());
    }, 3000);
    return () => window.clearInterval(timer);
  }, [liveTrackingEnabled, visibility.busRoutes, navActive]);

  const allLiveVehicles = useMemo<LiveTransitVehicle[]>(() => {
    if (!liveTrackingEnabled || transitData.routes.length === 0) return [];
    return buildScheduleSyncedVehicles(transitData, liveGpsVehicles, new Date(liveClockMs));
  }, [liveTrackingEnabled, transitData, liveGpsVehicles, liveClockMs]);

  // Refresh KL live corridor traffic model & optional TomTom speed overrides every 2 minutes
  useEffect(() => {
    let cancelled = false;
    let firstCheck = true;
    const controller = new AbortController();
    const refreshTraffic = async () => {
      try {
        const summary = await fetchLiveCorridorTrafficSummary(new Date(), controller.signal);
        if (!cancelled && (!firstCheck || summary.source === 'tomtom-live')) {
          setTrafficClockMs(Date.now());
        }
      } catch {
        // Fallback rush-hour model remains active
      } finally {
        firstCheck = false;
      }
    };
    void refreshTraffic();
    const timer = window.setInterval(() => {
      void refreshTraffic();
    }, 120000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  const trafficGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    return buildTrafficOverlayGeoJson(context.roads, new Date(trafficClockMs));
  }, [context.roads, trafficClockMs]);

  // Structured lookup tables
  const allFaculties = useMemo<FacultyProps[]>(() => {
    return facultiesGeo.features.map((f) => f.properties as FacultyProps);
  }, [facultiesGeo]);

  const facultyById = useMemo(() => {
    const m = new Map<string, FacultyProps>();
    for (const f of allFaculties) m.set(f.id, f);
    return m;
  }, [allFaculties]);

  const allBuildings = useMemo<BuildingProps[]>(() => {
    return buildingsGeo.features.map((f) => f.properties as BuildingProps);
  }, [buildingsGeo]);

  const buildingById = useMemo(() => {
    const m = new Map<string, BuildingProps>();
    for (const b of allBuildings) m.set(b.id, b);
    return m;
  }, [allBuildings]);

  const allRooms = useMemo<RoomProps[]>(() => {
    return roomsGeo.features.map((f) => f.properties as RoomProps);
  }, [roomsGeo]);

  const roomById = useMemo(() => {
    const m = new Map<string, RoomProps>();
    for (const r of allRooms) m.set(r.id, r);
    return m;
  }, [allRooms]);

  const searchItemByKey = useMemo(() => {
    const m = new Map<string, SearchItem>();
    for (const it of searchItems) m.set(`${it.kind}:${it.id}`, it);
    return m;
  }, [searchItems]);

  const savedItems = useMemo<SearchItem[]>(() => {
    return savedKeys
      .map((k) => searchItemByKey.get(k))
      .filter((it): it is SearchItem => Boolean(it));
  }, [savedKeys, searchItemByKey]);

  const recentItems = useMemo<SearchItem[]>(() => {
    return recentKeys
      .map((k) => searchItemByKey.get(k))
      .filter((it): it is SearchItem => Boolean(it));
  }, [recentKeys, searchItemByKey]);

  const facultyBuildings = useMemo(() => {
    if (!activeFaculty) return [];
    return allBuildings
      .filter((b) => b.faculty_id === activeFaculty.id && !b.is_canopy)
      .sort((a, b) => Number(b.has_rooms) - Number(a.has_rooms) || b.height - a.height);
  }, [allBuildings, activeFaculty]);

  const buildingRooms = useMemo(() => {
    if (!activeBuilding) return [];
    return allRooms
      .filter((r) => r.building_id === activeBuilding.id)
      .sort((a, b) => b.floor - a.floor || a.name.localeCompare(b.name));
  }, [allRooms, activeBuilding]);

  const filledStops = useMemo<SearchItem[]>(() => {
    return routeStops.map((s) => s.item).filter((it): it is SearchItem => Boolean(it));
  }, [routeStops]);

  const stopWaypoints = useMemo<RouteWaypoint[]>(() => {
    return filledStops.map((it, idx) => ({
      index: idx + 1,
      label: it.title,
      coord: it.center,
    }));
  }, [filledStops]);

  // Compute primary + alternative routes whenever origin/stops/dest/mode/stepFree/scenic change
  useEffect(() => {
    setSelectedRouteIndex(0);
  }, [originItem, filledStops, destItem, routeMode, stepFree, scenicRoute]);

  const alternativeRoutes = useMemo<ComputedRoute[]>(() => {
    if (!routerReady || !routerRef.current || !originItem || !destItem) return [];
    if (filledStops.length === 0 && originItem.id === destItem.id && originItem.kind === destItem.kind) return [];
    return routerRef.current.computeRouteAlternatives(originItem, filledStops, destItem, routeMode, {
      stepFree,
      scenic: scenicRoute,
    });
  }, [originItem, filledStops, destItem, routeMode, stepFree, scenicRoute, routerReady, trafficClockMs]);

  const computedRoute = useMemo<ComputedRoute | null>(() => {
    if (alternativeRoutes.length === 0) return null;
    return alternativeRoutes[selectedRouteIndex] ?? alternativeRoutes[0] ?? null;
  }, [alternativeRoutes, selectedRouteIndex]);

  // Compute active Custom Drawn Route whenever anchors/mode/snap change
  const customComputedRoute = useMemo<ComputedRoute | null>(() => {
    if (!routerReady || customAnchors.length < 2) return null;
    return computeCustomRoute(routerRef.current, customAnchors, customMode, customSnap);
  }, [customAnchors, customMode, customSnap, routerReady]);

  const customWaypoints = useMemo<RouteWaypoint[]>(() => {
    return customAnchors.slice(1, -1).map((a, idx) => ({
      index: idx + 1,
      label: a.label || `Point ${idx + 2}`,
      coord: a.coord,
    }));
  }, [customAnchors]);

  // Unified route currently displayed on map / Overview / Live Navigation / Share Modal
  const baseActiveRoute = activeRouteSource === 'custom' ? customComputedRoute : computedRoute;
  const activeDisplayRoute = navActive && reroutedRoute ? reroutedRoute : baseActiveRoute;
  const activeDisplayMode: RouteMode = activeRouteSource === 'custom' ? customMode : routeMode;
  const activeDisplayName = activeRouteSource === 'custom' ? customRouteName : routeName;
  const activeDisplayWaypoints = activeRouteSource === 'custom' ? customWaypoints : stopWaypoints;

  // Location gating: Start is enabled ONLY when starting location matches user's current location
  const canStartDirectionsNav = useMemo(
    () => Boolean(computedRoute) && isOriginAtUserLocation(originItem, userLocation),
    [computedRoute, originItem, userLocation],
  );
  const canStartCustomNav = useMemo(
    () =>
      Boolean(customComputedRoute) &&
      customAnchors.length >= 2 &&
      (customAnchors[0].id.startsWith('my-loc-') ||
        isCoordAtUserLocation(customAnchors[0].coord, userLocation)),
    [customComputedRoute, customAnchors, userLocation],
  );
  const canStartActiveNav =
    activeRouteSource === 'custom' ? canStartCustomNav : canStartDirectionsNav;

  // Multi-modal comparison across Walk, Bike, Bus, and Drive
  const modeComparison = useMemo(() => {
    if (!routerReady) return { walk: null, bike: null, bus: null, drive: null };
    return compareAllModes(routerRef.current, originItem, destItem, stepFree, filledStops, scenicRoute);
  }, [originItem, filledStops, destItem, stepFree, scenicRoute, routerReady]);

  // Route elevation profiles (gain/drop, interactive SVG chart, steep-hill step tags)
  const routeElevationProfile = useMemo(
    () => computeRouteElevationProfile(computedRoute, elevationGrid),
    [computedRoute, elevationGrid],
  );
  const computedRouteScenicSights = useMemo<RouteScenicSight[]>(() => {
    if (!computedRoute || (!computedRoute.scenicUsed && !scenicRoute)) return [];
    return findRouteScenicSights(
      computedRoute,
      allCommunityPlaces,
      context.parks,
      context.water,
    );
  }, [computedRoute, scenicRoute, allCommunityPlaces, context.parks, context.water]);
  const customElevationProfile = useMemo(
    () => computeRouteElevationProfile(customComputedRoute, elevationGrid),
    [customComputedRoute, elevationGrid],
  );
  const activeElevationProfile = useMemo(() => {
    if (navActive && reroutedRoute) {
      return computeRouteElevationProfile(reroutedRoute, elevationGrid);
    }
    return activeRouteSource === 'custom' ? customElevationProfile : routeElevationProfile;
  }, [navActive, reroutedRoute, elevationGrid, activeRouteSource, customElevationProfile, routeElevationProfile]);

  // Current elevation readout source: near-campus GPS -> selected place -> map camera centre
  const currentMapElevation = useMemo(() => {
    if (!elevationGrid) return { elevationM: null as number | null, source: 'map' as const };
    if (userLocation && distMeters(userLocation.coord, UM_CENTER) <= 3500) {
      const gpsElev = sampleElevation(userLocation.coord, elevationGrid);
      if (gpsElev !== null) return { elevationM: gpsElev, source: 'gps' as const };
    }
    const focusedCoord =
      activeRoom?.center ?? activeBuilding?.center ?? activeFaculty?.center ?? activePoi?.center ?? null;
    if (focusedCoord) {
      const placeElev = sampleElevation(focusedCoord, elevationGrid);
      if (placeElev !== null) return { elevationM: placeElev, source: 'place' as const };
    }
    return {
      elevationM: sampleElevation(mapCenterCoord, elevationGrid),
      source: 'map' as const,
    };
  }, [elevationGrid, userLocation, activeRoom, activeBuilding, activeFaculty, activePoi, mapCenterCoord]);

  // Geometry metrics along activeDisplayRoute for Live Navigation & Overview Simulation
  const routeMetrics = useMemo(() => {
    if (!activeDisplayRoute || activeDisplayRoute.coordinates.length < 2) {
      return { cumDists: [0], totalGeomM: 0, stepStartsM: [0] };
    }
    const coords = activeDisplayRoute.coordinates;
    const cumDists: number[] = [0];
    for (let i = 1; i < coords.length; i++) {
      cumDists.push(cumDists[i - 1] + distMeters(coords[i - 1], coords[i]));
    }
    const totalGeomM = cumDists[cumDists.length - 1] || 1;

    // Map each step's start coord to a cumulative distance along the route
    const stepStartsM: number[] = [];
    let searchFrom = 0;
    for (const s of activeDisplayRoute.steps) {
      let bestIdx = searchFrom;
      let bestD = Infinity;
      for (let i = searchFrom; i < coords.length; i++) {
        const d = distMeters(coords[i], s.coord);
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
        if (bestD < 12) break;
      }
      searchFrom = bestIdx;
      stepStartsM.push(cumDists[bestIdx]);
    }
    return { cumDists, totalGeomM, stepStartsM };
  }, [activeDisplayRoute]);

  // Simulated Live Follow animation timer when navActive && navSimulating && !navPaused
  useEffect(() => {
    if (!navActive || !navSimulating || navPaused || !activeDisplayRoute) return;
    if (routeMetrics.totalGeomM <= 0) return;

    const baseSpeedMps = SIM_SPEED_MPS[activeDisplayMode];
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.12, (now - lastTs) / 1000);
      lastTs = now;
      setNavProgressM((prev) => {
        const next = prev + baseSpeedMps * navSimSpeed * dt;
        if (next >= routeMetrics.totalGeomM) {
          return routeMetrics.totalGeomM;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [navActive, navSimulating, navPaused, navSimSpeed, activeDisplayMode, activeDisplayRoute, routeMetrics.totalGeomM]);

  // Overview 3D Walkthrough Simulation timer
  useEffect(() => {
    if (!overviewActive || !overviewSimulating || overviewPaused || !activeDisplayRoute) return;
    if (routeMetrics.totalGeomM <= 0) return;

    const baseSpeedMps = SIM_SPEED_MPS[activeDisplayMode];
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.12, (now - lastTs) / 1000);
      lastTs = now;
      setOverviewProgressM((prev) => {
        const next = prev + baseSpeedMps * overviewSimSpeed * dt;
        if (next >= routeMetrics.totalGeomM) {
          return routeMetrics.totalGeomM;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    overviewActive,
    overviewSimulating,
    overviewPaused,
    overviewSimSpeed,
    activeDisplayMode,
    activeDisplayRoute,
    routeMetrics.totalGeomM,
  ]);

  // Real device GPS watcher + Adaptive Off-Route Rerouting when navActive && !navSimulating
  useEffect(() => {
    if (!navActive || navSimulating) {
      setGpsStatus('idle');
      return;
    }
    if (!('geolocation' in navigator)) {
      setGpsStatus('error');
      setGpsError('Device GPS is unavailable. Use “Simulate route” to preview the walkthrough.');
      return;
    }

    setGpsStatus('watching');
    setGpsError(null);

    let receivedValidFix = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!receivedValidFix) {
        setGpsError('No GPS fix yet. Use “Simulate route” to preview the walkthrough.');
      }
    }, 6000);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coord: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        const distFromUm = distMeters(coord, UM_CENTER);
        if (distFromUm > 6500) {
          window.clearTimeout(fallbackTimer);
          setGpsError('You are outside the UM campus. Use “Simulate route” to preview the walkthrough.');
          return;
        }
        receivedValidFix = true;
        window.clearTimeout(fallbackTimer);
        setGpsError(null);
        setLiveGpsCoord(coord);
        setUserLocation({
          coord,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0,
          timestamp: pos.timestamp,
        });
        if (typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading)) {
          setLiveGpsHeading(pos.coords.heading);
        }

        const previousSample = lastGpsSampleRef.current;
        let speedMps =
          typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed)
            ? Math.max(0, pos.coords.speed)
            : null;
        if (speedMps === null && previousSample) {
          const seconds = Math.max(0.8, (pos.timestamp - previousSample.time) / 1000);
          speedMps = distMeters(coord, previousSample.coord) / seconds;
        }
        lastGpsSampleRef.current = { coord, time: pos.timestamp };
        setLiveGpsSpeed(speedMps === null ? null : Math.min(speedMps, 40));

        // Project onto active route polyline + run adaptive off-route rerouting
        if (activeDisplayRoute && activeDisplayRoute.coordinates.length >= 2) {
          const proj = projectPointOntoPolyline(coord, activeDisplayRoute.coordinates);
          setNavProgressM(proj.alongM);

          // Track passed intermediate stops so reroutes only target remaining stops
          if (activeRouteSource === 'directions' && filledStops.length > 0) {
            const { newlyPassedIds } = filterRemainingStops(
              filledStops,
              passedStopIdsRef.current,
              coord,
              28,
            );
            for (const id of newlyPassedIds) passedStopIdsRef.current.add(id);
          } else if (activeRouteSource === 'custom' && customAnchors.length > 2) {
            const midAsItems: SearchItem[] = customAnchors.slice(1, -1).map((a) => ({
              id: a.id,
              kind: 'point',
              title: a.label,
              subtitle: 'Custom point',
              keywords: '',
              center: a.coord,
              entrance_node: -1,
            }));
            const { newlyPassedIds } = filterRemainingStops(
              midAsItems,
              passedStopIdsRef.current,
              coord,
              28,
            );
            for (const id of newlyPassedIds) passedStopIdsRef.current.add(id);
          }

          // Adaptive off-route detection: >24m for 2 consecutive fixes or >32m immediately (4s cooldown)
          if (proj.distanceM > 24) {
            offRouteStreakRef.current += 1;
          } else {
            offRouteStreakRef.current = 0;
          }

          const nowMs = Date.now();
          const shouldReroute =
            (offRouteStreakRef.current >= 2 || proj.distanceM > 32) &&
            nowMs - lastRerouteAtRef.current >= 4000 &&
            routerRef.current !== null;

          if (shouldReroute && routerRef.current) {
            lastRerouteAtRef.current = nowMs;
            offRouteStreakRef.current = 0;
            setRerouteState('rerouting');

            let freshRoute: ComputedRoute | null = null;
            if (activeRouteSource === 'directions' && destItem) {
              const liveOrigin: SearchItem = {
                id: 'user-location',
                kind: 'point',
                title: 'Current location',
                subtitle: 'Live GPS',
                keywords: 'gps',
                center: coord,
                entrance_node: -1,
              };
              const { remaining } = filterRemainingStops(
                filledStops,
                passedStopIdsRef.current,
                coord,
                28,
              );
              freshRoute = routerRef.current.computeMultiStopRoute(
                liveOrigin,
                remaining,
                destItem,
                routeMode,
                { stepFree },
              );
            } else if (activeRouteSource === 'custom' && customAnchors.length >= 2) {
              const remainingMid = customAnchors
                .slice(1, -1)
                .filter((a) => !passedStopIdsRef.current.has(`point:${a.id}`));
              const lastAnchor = customAnchors[customAnchors.length - 1];
              const liveAnchor: CustomRouteAnchor = {
                id: 'live-gps-origin',
                coord,
                label: 'Current location',
              };
              freshRoute = computeCustomRoute(
                routerRef.current,
                [liveAnchor, ...remainingMid, lastAnchor],
                customMode,
                customSnap,
              );
            }

            if (freshRoute && freshRoute.coordinates.length >= 2) {
              setReroutedRoute(freshRoute);
              setNavProgressM(0);
              setRerouteState('updated');
              setLocationNotice('Off route — recalculated turns & ETA');
            } else {
              setRerouteState('idle');
            }
          }
        }
      },
      (err) => {
        window.clearTimeout(fallbackTimer);
        setGpsStatus('error');
        setLiveGpsSpeed(null);
        lastGpsSampleRef.current = null;
        setGpsError(`${err.message}. Use “Simulate route” to preview the walkthrough.`);
      },
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 5000 },
    );

    return () => {
      window.clearTimeout(fallbackTimer);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [
    navActive,
    navSimulating,
    activeDisplayRoute,
    activeRouteSource,
    filledStops,
    destItem,
    routeMode,
    stepFree,
    customAnchors,
    customMode,
    customSnap,
  ]);

  // Compute live navigation puck position, heading & step index
  const liveNavState = useMemo(() => {
    if (!navActive || !activeDisplayRoute || activeDisplayRoute.coordinates.length < 2) {
      return {
        coord: null as [number, number] | null,
        heading: 0,
        stepIndex: 0,
        distanceToNextStepM: 0,
        remainingDistanceM: 0,
        remainingMinutes: 0,
        progressFraction: 0,
        arrived: false,
      };
    }

    const { cumDists, totalGeomM, stepStartsM } = routeMetrics;
    const coords = activeDisplayRoute.coordinates;
    const clampedM = Math.max(0, Math.min(navProgressM, totalGeomM));

    // Interpolate along polyline
    let segIdx = 0;
    while (segIdx < cumDists.length - 2 && cumDists[segIdx + 1] < clampedM) {
      segIdx += 1;
    }
    const segStartM = cumDists[segIdx];
    const segEndM = cumDists[segIdx + 1];
    const segLen = Math.max(0.01, segEndM - segStartM);
    const t = Math.max(0, Math.min(1, (clampedM - segStartM) / segLen));
    const a = coords[segIdx];
    const b = coords[segIdx + 1];
    const interpCoord: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const segHeading = computeBearing(a, b);

    let stepIndex = 0;
    for (let i = 0; i < stepStartsM.length; i++) {
      if (clampedM >= stepStartsM[i] - 5) {
        stepIndex = i;
      }
    }
    const nextStepM = stepStartsM[stepIndex + 1] ?? totalGeomM;
    const distanceToNextStepM = Math.max(0, nextStepM - clampedM);
    const remainingDistanceM = Math.max(0, totalGeomM - clampedM);
    const frac = totalGeomM > 0 ? clampedM / totalGeomM : 1;
    const remainingMinutes = activeDisplayRoute.estimatedMinutes * (1 - frac);
    const arrived = clampedM >= totalGeomM - 2;

    return {
      coord: !navSimulating && liveGpsCoord ? liveGpsCoord : interpCoord,
      heading: !navSimulating && liveGpsHeading !== null ? liveGpsHeading : segHeading,
      stepIndex,
      distanceToNextStepM,
      remainingDistanceM,
      remainingMinutes,
      progressFraction: frac,
      arrived,
    };
  }, [navActive, navSimulating, liveGpsCoord, liveGpsHeading, activeDisplayRoute, routeMetrics, navProgressM]);

  // Compute overview simulation puck state when previewing walkthrough in Overview mode
  const overviewSimState = useMemo(() => {
    if (!overviewActive || !overviewSimulating || !activeDisplayRoute || activeDisplayRoute.coordinates.length < 2) {
      return {
        coord: null as [number, number] | null,
        heading: 0,
        stepIndex: overviewStepIndex,
        progressFraction: 0,
      };
    }

    const { cumDists, totalGeomM, stepStartsM } = routeMetrics;
    const coords = activeDisplayRoute.coordinates;
    const clampedM = Math.max(0, Math.min(overviewProgressM, totalGeomM));
    let segIdx = 0;
    while (segIdx < cumDists.length - 2 && cumDists[segIdx + 1] < clampedM) {
      segIdx += 1;
    }
    const segStartM = cumDists[segIdx];
    const segEndM = cumDists[segIdx + 1];
    const segLen = Math.max(0.01, segEndM - segStartM);
    const t = Math.max(0, Math.min(1, (clampedM - segStartM) / segLen));
    const a = coords[segIdx];
    const b = coords[segIdx + 1];
    const coord: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const heading = computeBearing(a, b);
    let stepIndex = 0;
    for (let i = 0; i < stepStartsM.length; i++) {
      if (clampedM >= stepStartsM[i] - 5) stepIndex = i;
    }
    return {
      coord,
      heading,
      stepIndex,
      progressFraction: totalGeomM > 0 ? clampedM / totalGeomM : 0,
    };
  }, [overviewActive, overviewSimulating, activeDisplayRoute, routeMetrics, overviewProgressM, overviewStepIndex]);

  // Fast point-in-polygon campus zone spatial index for live navigation tracking
  const zoneSpatialIndex = useMemo(() => buildZoneSpatialIndex(facultiesGeo), [facultiesGeo]);

  const currentNavZone = useMemo<FacultyProps | null>(() => {
    if (!navActive || !liveNavState.coord) return null;
    return findZoneAtCoord(liveNavState.coord, zoneSpatialIndex);
  }, [navActive, liveNavState.coord, zoneSpatialIndex]);

  const liveNavElevationM = useMemo<number | null>(() => {
    if (!navActive || !liveNavState.coord || !elevationGrid) return null;
    return sampleElevation(liveNavState.coord, elevationGrid);
  }, [navActive, liveNavState.coord, elevationGrid]);

  const liveNavRemainingElev = useMemo(() => {
    if (!navActive || !activeElevationProfile) return null;
    return computeRemainingElevation(activeElevationProfile, navProgressM);
  }, [navActive, activeElevationProfile, navProgressM]);

  // Detect entering / leaving / crossing campus zones along active route
  useEffect(() => {
    if (!navActive || !liveNavState.coord) {
      prevNavZoneRef.current = {
        initialized: false,
        zone: null,
        lastTransitionCoord: null,
        lastToastAt: 0,
      };
      setZoneTransition(null);
      return;
    }

    const tracker = prevNavZoneRef.current;
    if (!tracker.initialized) {
      tracker.initialized = true;
      tracker.zone = currentNavZone;
      tracker.lastTransitionCoord = liveNavState.coord;
      return;
    }

    const change = resolveZoneTransition(tracker.zone, currentNavZone);
    if (!change) return;

    // Brief GPS edge hysteresis (ignore < 10m jitter on exact polygon borders in live GPS mode)
    const movedM = tracker.lastTransitionCoord
      ? distMeters(tracker.lastTransitionCoord, liveNavState.coord)
      : Infinity;
    if (!navSimulating && movedM < 10) return;

    const now = performance.now();
    tracker.zone = currentNavZone;
    tracker.lastTransitionCoord = liveNavState.coord;

    // Throttle rapid continuous scrub drags while always firing on normal crossings
    if (now - tracker.lastToastAt < 350) return;
    tracker.lastToastAt = now;

    zoneToastSeqRef.current += 1;
    setZoneTransition({
      id: zoneToastSeqRef.current,
      type: change.type,
      leavingZone: change.leavingZone,
      enteringZone: change.enteringZone,
    });
  }, [navActive, navSimulating, liveNavState.coord, currentNavZone]);

  // Auto-fade zone transition toast after 4.5 seconds
  useEffect(() => {
    if (!zoneTransition) return;
    const timer = window.setTimeout(() => setZoneTransition(null), 4500);
    return () => window.clearTimeout(timer);
  }, [zoneTransition]);

  // Camera & selection handlers
  const resetToCampus = useCallback(() => {
    setNavActive(false);
    setOverviewActive(false);
    setOverviewSimulating(false);
    setReroutedRoute(null);
    setRerouteState('idle');
    setActivePoi(null);
    setActiveRoom(null);
    setActiveBuilding(null);
    setActiveFaculty(null);
    setActiveFloor('all');
    setActivePanel('none');
    sendCamera({
      center: UM_CENTER,
      zoom: 15.1,
      pitch: 50,
      bearing: -16,
    });
  }, [sendCamera]);

  const selectFaculty = useCallback(
    (fac: FacultyProps) => {
      setActivePoi(null);
      setActiveFaculty(fac);
      setActiveBuilding(null);
      setActiveRoom(null);
      setActiveFloor('all');
      setActivePanel('inspector');
      recordRecentKey(`faculty:${fac.id}`);
      sendCamera({
        center: fac.center,
        zoom: fac.zoom || 17.2,
        pitch: fac.pitch || 54,
        bearing: fac.bearing ?? -16,
      });
    },
    [sendCamera, recordRecentKey],
  );

  const selectBuilding = useCallback(
    (bld: BuildingProps) => {
      const parentFac = facultyById.get(bld.faculty_id) ?? null;
      setActivePoi(null);
      setActiveFaculty(parentFac);
      setActiveBuilding(bld);
      setActiveRoom(null);
      setActiveFloor('all');
      setActivePanel('inspector');
      if (bld.has_rooms) setXrayEnabled(true);
      recordRecentKey(`building:${bld.id}`);
      sendCamera({
        center: bld.center,
        zoom: 18.4,
        pitch: 58,
      });
    },
    [facultyById, sendCamera, recordRecentKey],
  );

  const selectRoom = useCallback(
    (room: RoomProps) => {
      const parentFac = facultyById.get(room.faculty_id) ?? null;
      const parentBld = buildingById.get(room.building_id) ?? null;
      setActivePoi(null);
      setActiveFaculty(parentFac);
      setActiveBuilding(parentBld);
      setActiveRoom(room);
      setActiveFloor(room.floor);
      setActivePanel('inspector');
      setXrayEnabled(true);
      recordRecentKey(`room:${room.id}`);
      sendCamera({
        center: room.center,
        zoom: 19.2,
        pitch: 62,
      });
    },
    [facultyById, buildingById, sendCamera, recordRecentKey],
  );

  const selectPoiById = useCallback(
    (poiId: string) => {
      const found =
        searchItems.find(
          (i) =>
            i.id === poiId &&
            (i.kind === 'gate' || i.kind === 'bus_stop' || i.kind === 'rail_station' || i.kind === 'point'),
        ) ?? null;
      if (!found) return;
      setActiveFaculty(null);
      setActiveBuilding(null);
      setActiveRoom(null);
      setActivePoi(found);
      setActivePanel('inspector');
      recordRecentKey(`${found.kind}:${found.id}`);
      sendCamera({
        center: found.center,
        zoom: found.kind === 'rail_station' ? 16.8 : 17.6,
        pitch: 50,
      });
    },
    [searchItems, sendCamera, recordRecentKey],
  );

  const handleSelectSearchItem = useCallback(
    (item: SearchItem) => {
      if (item.kind === 'faculty') {
        const fac = facultyById.get(item.id);
        if (fac) selectFaculty(fac);
      } else if (item.kind === 'building') {
        const bld = buildingById.get(item.id);
        if (bld) selectBuilding(bld);
      } else if (item.kind === 'room') {
        const room = roomById.get(item.id);
        if (room) selectRoom(room);
      } else {
        setActiveFaculty(null);
        setActiveBuilding(null);
        setActiveRoom(null);
        setActivePoi(item);
        setActivePanel('inspector');
        recordRecentKey(`${item.kind}:${item.id}`);
        sendCamera({ center: item.center, zoom: item.kind === 'rail_station' ? 16.8 : 17.6, pitch: 52 });
      }
    },
    [facultyById, buildingById, roomById, selectFaculty, selectBuilding, selectRoom, sendCamera, recordRecentKey],
  );

  // Apply URL query parameters (?custom=..., ?place=..., or ?from=...&to=...&name=...) once data is loaded
  useEffect(() => {
    if (loading || appliedUrlRef.current || searchItems.length === 0) return;
    const params = parseAtlasUrlParams(window.location.search);
    if ((params.customEncoded || (params.fromKey && params.toKey)) && !routerReady) {
      return;
    }
    appliedUrlRef.current = true;

    if (params.customEncoded) {
      const decoded = decodeCustomAnchors(params.customEncoded);
      if (decoded.length >= 2) {
        setCustomAnchors(decoded);
        if (params.mode === 'walk' || params.mode === 'bike' || params.mode === 'drive') {
          setCustomMode(params.mode);
        }
        if (params.customSnap !== null) setCustomSnap(params.customSnap);
        if (params.routeName) setCustomRouteName(params.routeName);
        setActiveRouteSource('custom');
        setActivePanel('draw');
        const b = coordsBounds(decoded.map((a) => a.coord));
        if (b) {
          sendCamera({
            bounds: b,
            padding: { top: 90, bottom: 90, left: window.innerWidth <= 900 ? 24 : 520, right: 80 },
            pitch: 46,
          });
        }
        return;
      }
    }

    if (params.fromKey && params.toKey) {
      const fromIt = searchItemByKey.get(params.fromKey);
      const toIt = searchItemByKey.get(params.toKey);
      if (fromIt && toIt) {
        setOriginItem(fromIt);
        setDestItem(toIt);
        if (params.stopKeys.length > 0) {
          const restoredStops: RouteStopSlot[] = [];
          for (const key of params.stopKeys) {
            const found = searchItemByKey.get(key);
            if (found) {
              stopSeqRef.current += 1;
              restoredStops.push({ id: `stop-${stopSeqRef.current}`, item: found });
            }
          }
          setRouteStops(restoredStops);
        }
        if (params.mode) setRouteMode(params.mode);
        if (params.routeName) setRouteName(params.routeName);
        setActiveRouteSource('directions');
        setActivePanel('directions');
        return;
      }
    }
    if (params.placeKey) {
      const placeIt = searchItemByKey.get(params.placeKey);
      if (placeIt) {
        handleSelectSearchItem(placeIt);
      }
    }
  }, [loading, routerReady, searchItems.length, searchItemByKey, handleSelectSearchItem, sendCamera]);

  const resolveTargetToSearchItem = useCallback(
    (target: { kind: 'faculty' | 'building' | 'room' | 'poi'; id: string }): SearchItem | null => {
      if (target.kind === 'poi') {
        return (
          searchItems.find(
            (i) =>
              i.id === target.id &&
              (i.kind === 'rail_station' ||
                i.kind === 'bus_stop' ||
                i.kind === 'gate' ||
                i.kind === 'point' ||
                i.kind === 'community_place'),
          ) ?? null
        );
      }
      return searchItemByKey.get(`${target.kind}:${target.id}`) ?? null;
    },
    [searchItems, searchItemByKey],
  );

  const handleSelectCommunityPlace = useCallback(
    (place: CommunityPlace) => {
      const catLabel = COMMUNITY_PLACE_CATEGORY_META[place.category]?.label ?? 'UM Place';
      const item: SearchItem = {
        id: place.id,
        kind: 'community_place',
        title: place.name,
        subtitle: [catLabel, place.floorNote || place.description].filter(Boolean).join(' · '),
        keywords: `${place.name} ${catLabel} ${place.description}`,
        center: [place.lng, place.lat],
        entrance_node: -1,
        category: place.category,
        communityStatus: place.status === 'verified' ? 'verified' : 'unverified',
        sourceUrl: place.sourceUrl || undefined,
        isCatalogSeed: place.isCatalogSeed,
      };
      setActiveFaculty(null);
      setActiveBuilding(null);
      setActiveRoom(null);
      setActivePoi(item);
      setActivePanel('inspector');
      recordRecentKey(`community_place:${place.id}`);
      sendCamera({ center: [place.lng, place.lat], zoom: 17.8, pitch: 52 });
    },
    [recordRecentKey, sendCamera],
  );

  const handleSelectCampusReport = useCallback(
    (report: CampusReport) => {
      setFocusReportId(report.id);
      setActivePanel('community');
      sendCamera({ center: [report.lng, report.lat], zoom: 17.6, pitch: 50 });
    },
    [sendCamera],
  );

  const handleReportIssueFromInspector = useCallback(
    (target: { placeKey: string; placeName: string; coord: [number, number] }) => {
      prefillSeqRef.current += 1;
      setPrefillReport({
        seq: prefillSeqRef.current,
        targetPlaceKey: target.placeKey,
        targetPlaceName: target.placeName,
        coord: target.coord,
      });
      setActivePanel('community');
    },
    [],
  );

  const handleNavigateTo = useCallback(
    (target: { kind: 'faculty' | 'building' | 'room' | 'poi'; id: string }) => {
      const dest = resolveTargetToSearchItem(target);
      if (dest) {
        setDestItem(dest);
        setActivePanel('directions');
        setPickTarget(null);
        setNavActive(false);
        if (originItem && originItem.id === dest.id) {
          const alt = searchItems.find((i) => i.id !== dest.id && i.kind === 'gate');
          if (alt) setOriginItem(alt);
        }
      }
    },
    [resolveTargetToSearchItem, originItem, searchItems],
  );

  const handleNavigateToCoord = useCallback(
    (coord: [number, number], title: string) => {
      // Find matching bus_stop SearchItem if one exists nearby, else create a custom point
      let dest =
        searchItems.find(
          (i) => i.kind === 'bus_stop' && distMeters(i.center, coord) < 30,
        ) ?? null;
      if (!dest) {
        dest = {
          id: `stop-${Date.now()}`,
          kind: 'bus_stop',
          title,
          subtitle: 'Campus bus / shuttle stop',
          keywords: `${title} bus stop shuttle`,
          center: coord,
          entrance_node: -1,
        };
      }
      // If an active place is selected, use it as the walking origin if no origin is set
      if (activeRoom || activeBuilding || activeFaculty || activePoi) {
        const currentPlace = activeRoom
          ? resolveTargetToSearchItem({ kind: 'room', id: activeRoom.id })
          : activeBuilding
            ? resolveTargetToSearchItem({ kind: 'building', id: activeBuilding.id })
            : activeFaculty
              ? resolveTargetToSearchItem({ kind: 'faculty', id: activeFaculty.id })
              : activePoi;
        if (currentPlace && currentPlace.id !== dest.id) {
          setOriginItem(currentPlace);
        }
      }
      setDestItem(dest);
      setRouteMode('walk');
      setActivePanel('directions');
      setPickTarget(null);
      setNavActive(false);
    },
    [searchItems, activeRoom, activeBuilding, activeFaculty, activePoi, resolveTargetToSearchItem],
  );

  const handleSetOriginTarget = useCallback(
    (target: { kind: 'faculty' | 'building' | 'room' | 'poi'; id: string }) => {
      const org = resolveTargetToSearchItem(target);
      if (org) {
        setOriginItem(org);
        setActivePanel('directions');
        setPickTarget(null);
        setNavActive(false);
      }
    },
    [resolveTargetToSearchItem],
  );

  // Location-aware recommended destinations (jogging loops, nearby faculties & landmarks)
  const recommendations = useMemo(
    () => buildRecommendedPlaces(userLocation?.coord ?? null, searchItems, joggingGeo, UM_CENTER, 6),
    [userLocation, searchItems, joggingGeo],
  );

  const handleNavigateRecommendation = useCallback(
    (rec: RecommendedPlace) => {
      const dest = rec.destination;
      // Pick user's live GPS location when near campus; otherwise keep existing origin or default to UM Main Gate
      if (userLocation && distMeters(userLocation.coord, UM_CENTER) <= 3000) {
        setOriginItem(userLocationItem(userLocation));
      } else if (!originItem || (originItem.id === dest.id && originItem.kind === dest.kind)) {
        const defaultGate =
          searchItems.find((i) => i.kind === 'gate' && /main|kl/i.test(i.title)) ??
          searchItems.find((i) => i.kind === 'gate' && i.id !== dest.id) ??
          null;
        if (defaultGate) setOriginItem(defaultGate);
      }

      if (rec.category === 'jogging') {
        setVisibility((v) => ({ ...v, joggingRoutes: true }));
      }
      setDestItem(dest);
      setRouteMode(rec.mode);
      setActivePanel('directions');
      setPickTarget(null);
      setNavActive(false);
    },
    [userLocation, originItem, searchItems],
  );

  // Active place key for bookmarking & sharing
  const activePlaceKey = useMemo<string | null>(() => {
    if (activeRoom) return `room:${activeRoom.id}`;
    if (activeBuilding) return `building:${activeBuilding.id}`;
    if (activeFaculty) return `faculty:${activeFaculty.id}`;
    if (activePoi) return `${activePoi.kind}:${activePoi.id}`;
    return null;
  }, [activeRoom, activeBuilding, activeFaculty, activePoi]);

  const isActivePlaceSaved = useMemo(() => {
    if (!activePlaceKey) return false;
    return savedKeys.includes(activePlaceKey);
  }, [activePlaceKey, savedKeys]);

  const handleToggleSaveActivePlace = useCallback(() => {
    if (!activePlaceKey) return;
    setSavedKeys((prev) => {
      const wasSaved = prev.includes(activePlaceKey);
      const next = toggleSavedPlace(prev, activePlaceKey);
      setLocationNotice(wasSaved ? 'Removed from Saved places' : 'Saved to your campus bookmarks');
      return next;
    });
  }, [activePlaceKey]);

  const handleShareActivePlace = useCallback(async () => {
    if (!activePlaceKey) return;
    const shareUrl = buildAtlasShareUrl(resolveShareBaseUrl(), {
      placeKey: activePlaceKey,
    });
    try {
      if (shareUrl.startsWith(window.location.origin)) {
        window.history.replaceState(null, '', shareUrl);
      }
    } catch {
      // Ignore cross-origin history guard on embedded/foreign hosts
    }
    if (shareTextViaAndroidBridge('UM 3D Atlas Place', shareUrl)) {
      copyTextViaAndroidBridge('UM 3D Atlas Place', shareUrl);
      setLocationNotice('Share sheet opened');
      return;
    }
    try {
      if (!copyTextViaAndroidBridge('UM 3D Atlas Place', shareUrl)) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setLocationNotice('Place link copied to clipboard');
    } catch {
      setLocationNotice('Place link updated in address bar');
    }
  }, [activePlaceKey]);

  const currentShareUrl = useMemo(() => {
    const baseUrl = resolveShareBaseUrl();
    if (activeRouteSource === 'custom' && customAnchors.length >= 2) {
      return buildAtlasShareUrl(baseUrl, {
        customEncoded: encodeCustomAnchors(customAnchors),
        customSnap,
        mode: customMode,
        routeName: customRouteName.trim() || undefined,
      });
    }
    if (originItem && destItem) {
      return buildAtlasShareUrl(baseUrl, {
        fromKey: `${originItem.kind}:${originItem.id}`,
        stopKeys: filledStops.map((s) => `${s.kind}:${s.id}`),
        toKey: `${destItem.kind}:${destItem.id}`,
        mode: routeMode,
        routeName: routeName.trim() || undefined,
      });
    }
    return baseUrl;
  }, [
    activeRouteSource,
    customAnchors,
    customSnap,
    customMode,
    customRouteName,
    originItem,
    filledStops,
    destItem,
    routeMode,
    routeName,
  ]);

  const handleOpenShareModal = useCallback((source: 'directions' | 'custom') => {
    setActiveRouteSource(source);
    setShareModalOpen(true);
  }, []);

  const getMapCanvas = useCallback(() => mapCanvasRef.current, []);

  // Multi-stop itinerary handlers
  const handleAddStop = useCallback(() => {
    stopSeqRef.current += 1;
    const newId = `stop-${stopSeqRef.current}`;
    setRouteStops((prev) => [...prev, { id: newId, item: null }]);
  }, []);

  const handleUpdateStop = useCallback((stopId: string, item: SearchItem | null) => {
    setRouteStops((prev) => prev.map((slot) => (slot.id === stopId ? { ...slot, item } : slot)));
  }, []);

  const handleRemoveStop = useCallback((stopId: string) => {
    setRouteStops((prev) => prev.filter((slot) => slot.id !== stopId));
    setPickTarget((prev) => (prev && typeof prev === 'object' && prev.stopId === stopId ? null : prev));
  }, []);

  const handleMoveStop = useCallback((stopId: string, direction: -1 | 1) => {
    setRouteStops((prev) => {
      const idx = prev.findIndex((s) => s.id === stopId);
      const target = idx + direction;
      if (idx < 0 || target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }, []);

  const handleReorderStops = useCallback((fromIdx: number, toIdx: number) => {
    setRouteStops((prev) => {
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= prev.length || toIdx >= prev.length || fromIdx === toIdx) {
        return prev;
      }
      const next = prev.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }, []);

  const handleOptimizeStops = useCallback(() => {
    if (!originItem || !destItem || filledStops.length < 2) return;
    const router = routerRef.current;
    const distanceFn =
      router && filledStops.length <= 10
        ? (a: SearchItem, b: SearchItem) => router.measureDistance(a, b, routeMode, stepFree)
        : undefined;
    const res = optimizeStopOrder(originItem, filledStops, destItem, distanceFn);
    if (!res.changed) {
      setLocationNotice('Stops are already in the shortest order');
      return;
    }
    setRouteStops((prev) => {
      const emptySlots = prev.filter((s) => !s.item);
      const reordered: RouteStopSlot[] = res.orderedStops.map((item) => {
        stopSeqRef.current += 1;
        return { id: `stop-${stopSeqRef.current}`, item };
      });
      return [...reordered, ...emptySlots];
    });
    const savedText =
      res.savedDistanceM >= 1000
        ? `${(res.savedDistanceM / 1000).toFixed(2)} km`
        : `${res.savedDistanceM} m`;
    setLocationNotice(`Optimized stop order · saved ${savedText}`);
  }, [originItem, destItem, filledStops, routeMode, stepFree]);

  const handleHighlightTransitRoute = useCallback((routeId: string | null) => {
    setHighlightedTransitId(routeId);
    if (routeId) {
      setVisibility((v) => ({ ...v, busRoutes: true }));
    }
  }, []);

  const handleFocusRouteOnMap = useCallback(
    (route: TransitRoute) => {
      setVisibility((v) => ({ ...v, busRoutes: true }));
      const matchingFeat = transitData.geojson.features.find(
        (f) => String((f.properties as Record<string, unknown> | null)?.id ?? '') === route.id,
      );
      let coords: [number, number][] = [];
      if (matchingFeat && matchingFeat.geometry.type === 'LineString') {
        coords = matchingFeat.geometry.coordinates as [number, number][];
      } else {
        coords = route.stops.map((s) => s.coord);
      }
      const b = coordsBounds(coords);
      if (b) {
        const isRail = route.service_kind === 'rapidkl-rail';
        sendCamera({
          bounds: b,
          padding: {
            top: 90,
            bottom: window.innerWidth <= 900 ? 290 : 90,
            left: window.innerWidth <= 900 ? 28 : 472,
            right: 84,
          },
          pitch: isRail ? 38 : 48,
        });
      }
    },
    [transitData.geojson.features, sendCamera],
  );

  const handleFocusVehicle = useCallback(
    (vehicle: LiveTransitVehicle) => {
      setHighlightedTransitId(vehicle.routeId);
      setVisibility((v) => ({ ...v, busRoutes: true }));
      sendCamera({
        center: [vehicle.lng, vehicle.lat],
        zoom: vehicle.serviceKind === 'rapidkl-rail' ? 15.2 : 16.8,
        pitch: 48,
      });
      const badge =
        vehicle.telemetryMode === 'live-gps'
          ? 'Live GPS'
          : vehicle.telemetryMode === 'schedule-live'
            ? 'Schedule Live'
            : 'Schedule ETA';
      setLocationNotice(
        `${vehicle.routeCode} · ${vehicle.vehicleLabel} (${badge}) · Next ${vehicle.nextStopName}`,
      );
    },
    [sendCamera],
  );

  const handleSelectLiveVehicleById = useCallback(
    (vehicleId: string) => {
      const found = allLiveVehicles.find((v) => v.id === vehicleId);
      if (found) {
        handleFocusVehicle(found);
      }
    },
    [allLiveVehicles, handleFocusVehicle],
  );

  const handleMapProbe = useCallback(
    (coord: [number, number]) => {
      if (envOverlay === 'topography') {
        const sample = sampleTerrainSlopeAtCoord(coord, elevationGrid);
        if (!sample) {
          setMapProbe({
            kind: 'topography',
            coord,
            title: 'Topography probe',
            primaryValue: 'Outside UM DEM',
            accentColor: '#5f6368',
            metrics: [
              { label: 'Lat', value: coord[1].toFixed(4) },
              { label: 'Lng', value: coord[0].toFixed(4) },
            ],
            note: 'High-resolution 5m DEM contours cover Universiti Malaya campus hills.',
          });
          return;
        }
        setMapProbe({
          kind: 'topography',
          coord,
          title: 'Terrain & Slope',
          primaryValue: `${sample.elevationM.toFixed(1)} m · ${sample.slopePct.toFixed(1)}%`,
          accentColor: sample.gradeColor,
          metrics: [
            { label: 'Grade', value: sample.gradeLabel },
            { label: 'Elevation', value: `${Math.round(sample.elevationM)} m ASL` },
            { label: 'Slope', value: `${sample.slopePct.toFixed(1)}%` },
          ],
          note: sample.walkNote,
        });
        return;
      }

      if (envOverlay === 'weather') {
        const sample = sampleWeatherAtCoord(coord, campusWeather, elevationGrid);
        setMapProbe({
          kind: 'weather',
          coord,
          title: weatherSubMode === 'rain-clouds' ? 'Local Rain & Clouds' : 'Local Heat & Shade',
          primaryValue:
            weatherSubMode === 'rain-clouds'
              ? `${sample.rainChancePct}% rain · ${sample.feelsLikeC}°C`
              : `Feels ${sample.feelsLikeC}°C · ${sample.heatLabel}`,
          accentColor: weatherSubMode === 'rain-clouds' ? '#1a73e8' : sample.heatColor,
          metrics: [
            { label: 'Feels like', value: `${sample.feelsLikeC}°C` },
            { label: 'Rain risk', value: `${sample.rainChancePct}%` },
            {
              label: 'Wind',
              value: `${campusWeather.windKmh} km/h ${campusWeather.windDirectionLabel ?? ''}`.trim(),
            },
          ],
          note: sample.shadeNote,
        });
        return;
      }

      if (envOverlay === 'air-quality') {
        const sample = sampleAirQualityAtCoord(coord, campusAirQuality);
        setMapProbe({
          kind: 'air-quality',
          coord,
          title: `Air Quality · ${sample.nearestStation}`,
          primaryValue: `US AQI ${sample.usAqi} · ${sample.label}`,
          accentColor: sample.color,
          metrics: [
            { label: 'PM2.5', value: `${sample.pm25} µg/m³` },
            { label: 'PM10', value: `${sample.pm10} µg/m³` },
            { label: 'NO₂', value: `${campusAirQuality.no2} µg/m³` },
          ],
          note: sample.advice,
        });
      }
    },
    [envOverlay, elevationGrid, campusWeather, weatherSubMode, campusAirQuality],
  );

  // Fit route when computed in Directions mode (when not in live navigation or overview)
  useEffect(() => {
    if (!directionsOpen || navActive || overviewActive || !computedRoute || computedRoute.coordinates.length < 2) return;
    const b = coordsBounds(computedRoute.coordinates);
    if (b) {
      sendCamera({
        bounds: b,
        padding: { top: 90, bottom: 90, left: window.innerWidth <= 900 ? 24 : 540, right: 80 },
        pitch: 46,
      });
    }
  }, [directionsOpen, navActive, overviewActive, computedRoute, sendCamera]);

  const fitActiveRouteOverview = useCallback(
    (routeToFit: ComputedRoute | null) => {
      if (!routeToFit || routeToFit.coordinates.length < 2) return;
      const b = coordsBounds(routeToFit.coordinates);
      if (b) {
        sendCamera({
          bounds: b,
          padding: {
            top: 84,
            bottom: window.innerWidth <= 900 ? 240 : 210,
            left: window.innerWidth <= 900 ? 24 : 112,
            right: 60,
          },
          pitch: 46,
        });
      }
    },
    [sendCamera],
  );

  const handleOpenOverview = useCallback(
    (source: 'directions' | 'custom') => {
      const targetRoute = source === 'custom' ? customComputedRoute : computedRoute;
      if (!targetRoute || targetRoute.coordinates.length < 2) return;
      setActiveRouteSource(source);
      setOverviewActive(true);
      setOverviewStepIndex(0);
      setOverviewSimulating(false);
      setOverviewPaused(false);
      setOverviewProgressM(0);
      setOverviewFollow(true);
      setNavActive(false);
      setActivePanel('none');
      fitActiveRouteOverview(targetRoute);
    },
    [customComputedRoute, computedRoute, fitActiveRouteOverview],
  );

  const handleCloseOverview = useCallback(() => {
    setOverviewActive(false);
    setOverviewSimulating(false);
    setOverviewPaused(false);
    setActivePanel(activeRouteSource === 'custom' ? 'draw' : 'directions');
  }, [activeRouteSource]);

  const handleJumpOverviewStep = useCallback(
    (nextIndex: number) => {
      if (!activeDisplayRoute || activeDisplayRoute.steps.length === 0) return;
      const clamped = Math.max(0, Math.min(activeDisplayRoute.steps.length - 1, nextIndex));
      setOverviewSimulating(false);
      setOverviewPaused(false);
      setOverviewStepIndex(clamped);
      const step = activeDisplayRoute.steps[clamped];
      if (step) {
        sendCamera({ center: step.coord, zoom: 18.4, pitch: 58 });
      }
    },
    [activeDisplayRoute, sendCamera],
  );

  const handleStartNavigationForSource = useCallback(
    (source: 'directions' | 'custom') => {
      const targetRoute = source === 'custom' ? customComputedRoute : computedRoute;
      const allowed = source === 'custom' ? canStartCustomNav : canStartDirectionsNav;
      if (!targetRoute || targetRoute.coordinates.length < 2) return;
      if (!allowed) {
        setLocationNotice('Set starting point to your current location to start live navigation — or use Overview.');
        return;
      }
      setActiveRouteSource(source);
      setOverviewActive(false);
      setOverviewSimulating(false);
      setReroutedRoute(null);
      setRerouteState('idle');
      passedStopIdsRef.current.clear();
      offRouteStreakRef.current = 0;
      lastRerouteAtRef.current = 0;
      setNavProgressM(0);
      setLiveGpsCoord(userLocation?.coord ?? null);
      setLiveGpsHeading(null);
      setLiveGpsSpeed(null);
      lastGpsSampleRef.current = null;
      setGpsError(null);
      setNavSimulating(false);
      setNavPaused(false);
      setNavFollow(true);
      setNavActive(true);
      setActivePanel('none');

      const startCoord = targetRoute.coordinates[0];
      const nextCoord = targetRoute.coordinates[1] ?? startCoord;
      sendCamera({
        center: startCoord,
        zoom: 18.5,
        pitch: 60,
        bearing: computeBearing(startCoord, nextCoord),
      });
    },
    [customComputedRoute, computedRoute, canStartCustomNav, canStartDirectionsNav, userLocation, sendCamera],
  );

  const handleExitNavigation = useCallback(() => {
    setNavActive(false);
    setNavPaused(false);
    setLiveGpsSpeed(null);
    lastGpsSampleRef.current = null;
    setGpsStatus('idle');
    setGpsError(null);
    setReroutedRoute(null);
    setRerouteState('idle');
    passedStopIdsRef.current.clear();
    offRouteStreakRef.current = 0;
    const returnRoute = activeRouteSource === 'custom' ? customComputedRoute : computedRoute;
    setActivePanel(activeRouteSource === 'custom' ? 'draw' : 'directions');
    if (returnRoute && returnRoute.coordinates.length >= 2) {
      const b = coordsBounds(returnRoute.coordinates);
      if (b) {
        sendCamera({
          bounds: b,
          padding: { top: 90, bottom: 90, left: window.innerWidth <= 900 ? 24 : 540, right: 80 },
          pitch: 46,
        });
      }
    }
  }, [activeRouteSource, customComputedRoute, computedRoute, sendCamera]);

  // Custom Route Builder handlers
  const handleOpenDraw = useCallback(() => {
    setOverviewActive(false);
    setOverviewSimulating(false);
    setPickTarget(null);
    setActiveRouteSource('custom');
    setActivePanel((prev) => (prev === 'draw' ? 'none' : 'draw'));
  }, []);

  const handleAddDrawAnchor = useCallback((coord: [number, number], labelHint?: string) => {
    setActiveRouteSource('custom');
    customAnchorSeqRef.current += 1;
    const id = `anchor-${customAnchorSeqRef.current}`;
    setCustomAnchors((prev) => [
      ...prev,
      {
        id,
        coord,
        label: labelHint || (prev.length === 0 ? 'Start' : `Point ${prev.length + 1}`),
      },
    ]);
  }, []);

  const handleMoveDrawAnchor = useCallback(
    (id: string, coord: [number, number]) => {
      setCustomAnchors((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          // If the user drags a "My location" start pin far away, clear the my-loc prefix so Start gating stays accurate
          const movedAwayFromGps =
            a.id.startsWith('my-loc-') && !isCoordAtUserLocation(coord, userLocation, 65);
          return {
            ...a,
            id: movedAwayFromGps ? `anchor-moved-${Date.now()}` : a.id,
            label: movedAwayFromGps ? 'Start' : a.label,
            coord,
          };
        }),
      );
    },
    [userLocation],
  );

  const handleRemoveDrawAnchor = useCallback((id: string) => {
    setCustomAnchors((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleCommitRouteDrag = useCallback(
    (grabCoord: [number, number], dropCoord: [number, number]) => {
      if (!customComputedRoute || customAnchors.length < 2) return;
      const legIndex = findInsertLegIndex(customComputedRoute, customAnchors, grabCoord);
      customAnchorSeqRef.current += 1;
      const viaAnchor: CustomRouteAnchor = {
        id: `via-${customAnchorSeqRef.current}`,
        coord: dropCoord,
        label: 'Via path',
        isShapingPoint: true,
      };
      setCustomAnchors((prev) => {
        const next = prev.slice();
        next.splice(Math.min(prev.length - 1, legIndex + 1), 0, viaAnchor);
        return next;
      });
    },
    [customComputedRoute, customAnchors],
  );

  const handleStartCustomFromMyLocation = useCallback(async () => {
    const location =
      userLocation && Date.now() - userLocation.timestamp < 120000
        ? userLocation
        : (await requestUserLocation(true)) ?? userLocation;
    if (!location) return;
    setActiveRouteSource('custom');
    const locAnchor: CustomRouteAnchor = {
      id: `my-loc-${Date.now()}`,
      coord: location.coord,
      label: 'Current location',
    };
    setCustomAnchors((prev) => {
      if (prev.length > 0 && prev[0].id.startsWith('my-loc-')) {
        return [locAnchor, ...prev.slice(1)];
      }
      return [locAnchor, ...prev];
    });
    sendCamera({ center: location.coord, zoom: 17.4, pitch: 48 });
  }, [userLocation, requestUserLocation, sendCamera]);

  const handleUndoCustomAnchor = useCallback(() => {
    setCustomAnchors((prev) => prev.slice(0, -1));
  }, []);

  const handleReverseCustomAnchors = useCallback(() => {
    setCustomAnchors((prev) => prev.slice().reverse());
  }, []);

  const handleCloseCustomLoop = useCallback(() => {
    setCustomAnchors((prev) => {
      if (prev.length < 2) return prev;
      const first = prev[0];
      const last = prev[prev.length - 1];
      if (distMeters(first.coord, last.coord) < 8) {
        setLocationNotice('Route already closes back to the start');
        return prev;
      }
      customAnchorSeqRef.current += 1;
      return [
        ...prev,
        {
          id: `loop-end-${customAnchorSeqRef.current}`,
          coord: first.coord,
          label: `${first.label} (Loop)`,
        },
      ];
    });
  }, []);

  const handleClearCustomRoute = useCallback(() => {
    setCustomAnchors([]);
    setCustomRouteName('');
  }, []);

  const handlePickCoordinate = useCallback(
    (coord: [number, number], labelHint?: string) => {
      const customItem: SearchItem = {
        id: `custom-${Date.now()}`,
        kind: 'point',
        title: labelHint ? `Near ${labelHint}` : `Map Point (${coord[1].toFixed(4)}, ${coord[0].toFixed(4)})`,
        subtitle: 'Custom selected location on UM campus',
        keywords: `${labelHint ?? ''} custom point`,
        center: coord,
        entrance_node: -1,
      };
      if (pickTarget === 'origin') {
        setOriginItem(customItem);
      } else if (pickTarget === 'destination') {
        setDestItem(customItem);
      } else if (pickTarget && typeof pickTarget === 'object') {
        const targetId = pickTarget.stopId;
        setRouteStops((prev) =>
          prev.map((slot) => (slot.id === targetId ? { ...slot, item: customItem } : slot)),
        );
      }
      setPickTarget(null);
    },
    [pickTarget],
  );

  const handleSelectStep = useCallback(
    (step: RouteStep) => {
      sendCamera({ center: step.coord, zoom: 18.6, pitch: 58 });
    },
    [sendCamera],
  );

  const hasInspectorSelection = Boolean(activeFaculty || activeBuilding || activeRoom || activePoi);
  const inspectorOpen = activePanel === 'inspector' && hasInspectorSelection;
  const hasLeftSheet =
    inspectorOpen ||
    savedSheetOpen ||
    layersOpen ||
    communityOpen ||
    zoneDirectoryOpen ||
    transitHubOpen;
  const floorOffset = directionsOpen || drawOpen || hasLeftSheet ? 484 : 84;

  const openDirections = useCallback(() => {
    setOverviewActive(false);
    setOverviewSimulating(false);
    setActiveRouteSource('directions');
    setActivePanel('directions');
    setPickTarget(null);
    if (!destItem && (activeRoom || activeBuilding || activeFaculty || activePoi)) {
      if (activeRoom) {
        const it = resolveTargetToSearchItem({ kind: 'room', id: activeRoom.id });
        if (it) setDestItem(it);
      } else if (activeBuilding) {
        const it = resolveTargetToSearchItem({ kind: 'building', id: activeBuilding.id });
        if (it) setDestItem(it);
      } else if (activeFaculty) {
        const it = resolveTargetToSearchItem({ kind: 'faculty', id: activeFaculty.id });
        if (it) setDestItem(it);
      } else if (activePoi) {
        setDestItem(activePoi);
      }
    }
  }, [destItem, activeRoom, activeBuilding, activeFaculty, activePoi, resolveTargetToSearchItem]);

  const handleGuideAction = useCallback(
    (actionId: string) => {
      switch (actionId) {
        case 'toggle-3d':
          setIs3D((v) => !v);
          break;
        case 'reset-campus':
          resetToCampus();
          break;
        case 'open-explore':
          setOverviewActive(false);
          setActivePanel('explore');
          break;
        case 'focus-search':
          setActivePanel('none');
          setSearchFocusSignal((n) => n + 1);
          window.setTimeout(() => {
            document.querySelector<HTMLInputElement>('.search-pill__input')?.focus();
          }, 80);
          break;
        case 'inspect-indoor': {
          const indoor =
            allBuildings.find(
              (b) => b.has_rooms && /dewan tunku|fsktm|engineering|utama/i.test(b.name),
            ) ?? allBuildings.find((b) => b.has_rooms);
          if (indoor) {
            selectBuilding(indoor);
            setXrayEnabled(true);
            setLocationNotice(`Indoor 3D cutaway · ${indoor.name}`);
          } else {
            setActivePanel('explore');
          }
          break;
        }
        case 'open-directions':
          openDirections();
          break;
        case 'toggle-traffic':
          setVisibility((v) => {
            const next = !v.traffic;
            setLocationNotice(next ? 'Live KL traffic layer enabled' : 'Traffic layer hidden');
            return { ...v, traffic: next };
          });
          break;
        case 'open-draw':
          handleOpenDraw();
          break;
        case 'open-transit':
          setOverviewActive(false);
          setActivePanel('transit');
          break;
        case 'env-weather':
          setEnvOverlay('weather');
          break;
        case 'env-topo':
          setEnvOverlay('topography');
          break;
        case 'env-aqi':
          setEnvOverlay('air-quality');
          break;
        case 'env-standard':
          setEnvOverlay('none');
          break;
        case 'open-community':
          setOverviewActive(false);
          setActivePanel('community');
          break;
        case 'open-layers':
          setOverviewActive(false);
          setActivePanel('layers');
          break;
        case 'open-saved':
          setOverviewActive(false);
          setActivePanel('saved');
          break;
        case 'toggle-dark':
          setDarkMode((v) => !v);
          break;
        default:
          break;
      }
    },
    [allBuildings, handleOpenDraw, openDirections, resetToCampus, selectBuilding],
  );

  const clearSelection = useCallback(() => {
    setActivePoi(null);
    setActiveRoom(null);
    setActiveBuilding(null);
    setActiveFaculty(null);
    setActiveFloor('all');
    setActivePanel((prev) => (prev === 'inspector' ? 'none' : prev));
  }, []);

  const handleLocate = useCallback(async () => {
    const location =
      userLocation && Date.now() - userLocation.timestamp < 120000
        ? userLocation
        : (await requestUserLocation(true)) ?? userLocation;
    if (!location) return;
    const awayM = distMeters(location.coord, UM_CENTER);
    if (awayM > 6500) {
      setLocationNotice(`You are about ${Math.round(awayM / 1000)} km from UM — showing your position.`);
    }
    sendCamera({
      center: location.coord,
      zoom: location.accuracy > 400 ? 15.2 : location.accuracy > 120 ? 16.2 : 17.4,
      pitch: 45,
    });
  }, [userLocation, requestUserLocation, sendCamera]);

  const handleUseCurrentLocation = useCallback(async () => {
    const location =
      userLocation && Date.now() - userLocation.timestamp < 120000
        ? userLocation
        : (await requestUserLocation(true)) ?? userLocation;
    if (!location) return;
    setOriginItem(userLocationItem(location));
    setActivePanel('directions');
    setPickTarget(null);
  }, [userLocation, requestUserLocation]);

  const bannerInfo = useMemo(() => {
    if (
      navActive ||
      overviewActive ||
      directionsOpen ||
      drawOpen ||
      layersOpen ||
      savedSheetOpen ||
      communityOpen ||
      zoneDirectoryOpen ||
      transitHubOpen
    ) {
      return null;
    }
    if (activeRoom) {
      return {
        code: activeFaculty?.code ?? 'RM',
        accent: activeFaculty?.accent,
        title: activeRoom.name,
        subtitle: [activeBuilding?.name, activeFaculty?.name].filter(Boolean).join(' · '),
      };
    }
    if (activeBuilding) {
      return {
        code: activeFaculty?.code ?? 'BLD',
        accent: activeFaculty?.accent,
        title: activeBuilding.name,
        subtitle: activeFaculty?.name ?? 'Universiti Malaya',
      };
    }
    if (activeFaculty) {
      return {
        code: activeFaculty.code,
        accent: activeFaculty.accent,
        title: activeFaculty.name,
        subtitle: `${zoneKindLabel(activeFaculty.zone_kind)}${
          activeFaculty.established ? ` · Est. ${activeFaculty.established}` : ''
        }`,
      };
    }
    if (activePoi) {
      return { code: undefined, accent: undefined, title: activePoi.title, subtitle: activePoi.subtitle };
    }
    return null;
  }, [
    navActive,
    overviewActive,
    directionsOpen,
    drawOpen,
    layersOpen,
    savedSheetOpen,
    communityOpen,
    zoneDirectoryOpen,
    transitHubOpen,
    activeRoom,
    activeBuilding,
    activeFaculty,
    activePoi,
  ]);

  const highlightedTransitRoute = useMemo(() => {
    if (!highlightedTransitId) return null;
    return transitData.routes.find((r) => r.id === highlightedTransitId) ?? null;
  }, [highlightedTransitId, transitData.routes]);

  const showMobileSheet = !navActive && !overviewActive && (hasLeftSheet || directionsOpen || drawOpen);
  const showRouteOnMap = directionsOpen || drawOpen || overviewActive || navActive;
  const mapOriginCoord = useMemo<[number, number] | null>(() => {
    if (!showRouteOnMap) return null;
    if (activeRouteSource === 'custom') {
      return activeDisplayRoute?.coordinates[0] ?? customAnchors[0]?.coord ?? null;
    }
    return activeDisplayRoute?.coordinates[0] ?? originItem?.center ?? null;
  }, [showRouteOnMap, activeRouteSource, activeDisplayRoute, customAnchors, originItem]);

  const mapDestCoord = useMemo<[number, number] | null>(() => {
    if (!showRouteOnMap) return null;
    if (activeRouteSource === 'custom') {
      if (activeDisplayRoute && activeDisplayRoute.coordinates.length >= 2) {
        return activeDisplayRoute.coordinates[activeDisplayRoute.coordinates.length - 1];
      }
      return customAnchors.length >= 2 ? customAnchors[customAnchors.length - 1].coord : null;
    }
    return destItem?.center ?? null;
  }, [showRouteOnMap, activeRouteSource, activeDisplayRoute, customAnchors, destItem]);

  const activeTurnStepIndex = navActive
    ? liveNavState.stepIndex
    : overviewActive
      ? overviewSimulating
        ? overviewSimState.stepIndex
        : overviewStepIndex
      : -1;

  const puckActive = navActive || (overviewActive && overviewSimulating);
  const puckCoord = navActive ? liveNavState.coord : overviewSimState.coord;
  const puckHeading = navActive ? liveNavState.heading : overviewSimState.heading;
  const puckFollow = navActive ? navFollow : overviewFollow;

  const currentSpeedMps =
    navActive && !liveNavState.arrived
      ? navSimulating
        ? navPaused
          ? 0
          : SIM_SPEED_MPS[activeDisplayMode] * navSimSpeed
        : liveGpsSpeed ?? 0
      : 0;

  return (
    <div
      className={`app-shell${hasLeftSheet || directionsOpen || drawOpen ? ' has-left-sheet' : ''}${
        showMobileSheet ? ' has-mobile-sheet' : ''
      }`}
    >
      <UmMapCanvas
        boundary={boundary}
        faculties={facultiesGeo}
        buildings={buildingsGeo}
        rooms={roomsGeo}
        context={context}
        joggingRoutes={joggingGeo}
        transitGeoJson={transitData.geojson}
        activeFaculty={activeFaculty}
        activeBuilding={activeBuilding}
        activeRoom={activeRoom}
        activeFloor={activeFloor}
        xrayEnabled={xrayEnabled}
        is3D={is3D}
        darkMode={darkMode}
        highlightedTransitId={highlightedTransitId}
        visibility={visibility}
        userLocation={puckActive ? null : userLocation}
        route={showRouteOnMap ? activeDisplayRoute : null}
        alternativeRoutes={
          showRouteOnMap && activeRouteSource === 'directions' && !navActive && !overviewActive
            ? alternativeRoutes
            : []
        }
        selectedRouteIndex={selectedRouteIndex}
        trafficGeoJson={trafficGeoJson}
        originCoord={mapOriginCoord}
        destCoord={mapDestCoord}
        stopWaypoints={showRouteOnMap ? activeDisplayWaypoints : []}
        pickTarget={pickTarget}
        cameraCmd={cameraCmd}
        liveNavActive={puckActive}
        liveNavCoord={puckCoord}
        liveNavHeading={puckHeading}
        liveNavFollow={puckFollow}
        activeTurnStepIndex={activeTurnStepIndex}
        drawMode={drawOpen && !navActive && !overviewActive}
        customAnchors={drawOpen && !navActive && !overviewActive ? customAnchors : []}
        elevationGrid={elevationGrid}
        weather={campusWeather}
        weatherSubMode={weatherSubMode}
        airQuality={campusAirQuality}
        envOverlay={envOverlay}
        liveVehicles={allLiveVehicles}
        showLiveVehicles={liveTrackingEnabled && !navActive}
        probeCoord={mapProbe?.coord ?? null}
        communityPlaces={allCommunityPlaces}
        campusReports={activeCampusReports}
        communityPickMode={communityPickMode}
        mapCanvasRef={mapCanvasRef}
        onAddDrawAnchor={handleAddDrawAnchor}
        onMoveDrawAnchor={handleMoveDrawAnchor}
        onRemoveDrawAnchor={handleRemoveDrawAnchor}
        onCommitRouteDrag={handleCommitRouteDrag}
        onSelectAlternativeRoute={setSelectedRouteIndex}
        onUserMapDrag={() => {
          if (navActive) setNavFollow(false);
          if (overviewActive && overviewSimulating) setOverviewFollow(false);
        }}
        onSelectFaculty={selectFaculty}
        onSelectBuilding={selectBuilding}
        onSelectRoom={selectRoom}
        onSelectPoi={selectPoiById}
        onSelectCommunityPlace={handleSelectCommunityPlace}
        onSelectCampusReport={handleSelectCampusReport}
        onSelectLiveVehicle={handleSelectLiveVehicleById}
        onMapProbe={handleMapProbe}
        onPickCoordinate={handlePickCoordinate}
        onCommunityPickCoord={(coord, labelHint) => {
          setCommunityPickedCoord(coord);
          setCommunityPickedHint(labelHint);
          setCommunityPickMode(false);
        }}
        onCenterChange={setMapCenterCoord}
        onBearingChange={setMapBearing}
      />

      <nav className="app-rail" aria-label="Primary navigation">
        <div className="rail-brand" onClick={resetToCampus} style={{ cursor: 'pointer' }} title="Reset campus view">
          <span className="rail-brand__mark" aria-label="Universiti Malaya campus boundary logo">
            <UmLogoMark size={24} />
          </span>
          <span className="rail-brand__text">UM Atlas</span>
        </div>
        <div className="rail-nav">
          <button
            type="button"
            data-tour="explore"
            className={`rail-item rail-item--blue${zoneDirectoryOpen ? ' is-active' : ''}`}
            onClick={() => {
              setOverviewActive(false);
              togglePanel('explore');
            }}
            aria-label="Explore campus zones"
            disabled={navActive}
          >
            <span className="rail-item__icon">
              <Icon name="zones" size={18} />
            </span>
            <span className="rail-item__label">Explore</span>
          </button>
          <button
            type="button"
            data-tour="transit"
            className={`rail-item rail-item--amber${transitHubOpen || Boolean(highlightedTransitId) ? ' is-active' : ''}`}
            onClick={() => {
              setOverviewActive(false);
              togglePanel('transit');
            }}
            aria-label="Campus transit and shuttle lines"
            disabled={navActive}
          >
            <span className="rail-item__icon">
              <Icon name="bus" size={18} />
            </span>
            <span className="rail-item__label">Transit</span>
          </button>
          <button
            type="button"
            data-tour="community"
            className={`rail-item rail-item--red${communityOpen ? ' is-active' : ''}`}
            onClick={() => {
              setOverviewActive(false);
              togglePanel('community');
            }}
            aria-label="Campus community reports and UM places"
            disabled={navActive}
          >
            <span className="rail-item__icon">
              <Icon name="community" size={18} />
            </span>
            <span className="rail-item__label">Community</span>
          </button>
          <button
            type="button"
            data-tour="saved"
            className={`rail-item rail-item--green${savedSheetOpen ? ' is-active' : ''}`}
            onClick={() => {
              setOverviewActive(false);
              togglePanel('saved');
            }}
            aria-label="Saved places and recent history"
            disabled={navActive}
          >
            <span className="rail-item__icon">
              <Icon name={savedKeys.length > 0 ? 'bookmarkFilled' : 'bookmark'} size={17} />
            </span>
            <span className="rail-item__label">Saved</span>
          </button>
          <button
            type="button"
            data-tour="routes"
            className={`rail-item rail-item--blue${directionsOpen ? ' is-active' : ''}`}
            onClick={() => {
              if (directionsOpen) {
                closeActivePanel();
              } else {
                openDirections();
              }
            }}
            aria-label="Directions and routes"
            disabled={navActive}
          >
            <span className="rail-item__icon">
              <Icon name="directions" size={18} />
            </span>
            <span className="rail-item__label">Routes</span>
          </button>
        </div>
      </nav>

      <MapToolsDock
        mapType={envOverlay}
        layersOpen={layersOpen}
        drawOpen={drawOpen}
        guideOpen={guideOpen}
        is3D={is3D}
        darkMode={darkMode}
        locating={locating}
        hasUserLocation={Boolean(userLocation)}
        mapBearing={mapBearing}
        hidden={navActive || overviewActive}
        hideOnMobileSheet={hasLeftSheet}
        onChangeMapType={setEnvOverlay}
        onToggleLayers={() => {
          setOverviewActive(false);
          togglePanel('layers');
        }}
        onToggleDraw={handleOpenDraw}
        onOpenGuide={() =>
          setGuideOpen((v) => {
            const next = !v;
            if (next) {
              setOverviewActive(false);
              closeActivePanel();
            }
            return next;
          })
        }
        onLocate={handleLocate}
        onToggle3D={() => setIs3D((v) => !v)}
        onToggleDarkMode={() => setDarkMode((v) => !v)}
        onZoomIn={() => sendCamera({ action: 'zoomIn' })}
        onZoomOut={() => sendCamera({ action: 'zoomOut' })}
        onResetNorth={() => sendCamera({ action: 'resetNorth' })}
      />

      <SearchBar
        items={searchItems}
        directionsOpen={directionsOpen || drawOpen || overviewActive}
        navActive={navActive}
        activeChip={activeChip}
        savedKeys={savedKeys}
        recentKeys={recentKeys}
        hasLeftSheet={hasLeftSheet}
        recommendedPlaces={recommendations.items}
        recommendationsNearby={recommendations.isNearby}
        focusSignal={searchFocusSignal}
        onChangeChip={setActiveChip}
        onSelectItem={handleSelectSearchItem}
        onNavigateRecommendation={handleNavigateRecommendation}
        onOpenDirections={openDirections}
      />

      {bannerInfo && (
        <ZoneBanner
          code={bannerInfo.code}
          accent={bannerInfo.accent}
          title={bannerInfo.title}
          subtitle={bannerInfo.subtitle}
          onClose={clearSelection}
        />
      )}

      {!navActive && (
        <CampusConditionsBar
          elevationM={currentMapElevation.elevationM}
          elevationSource={currentMapElevation.source}
          weather={campusWeather}
          airQuality={campusAirQuality}
          weatherLoading={weatherLoading}
          hasRightBanner={Boolean(bannerInfo)}
          onRefreshWeather={() => {
            void refreshCampusWeather();
          }}
          onShowWeatherMap={() => setEnvOverlay('weather')}
          onShowAirQualityMap={() => setEnvOverlay('air-quality')}
          onShowTopographyMap={() => setEnvOverlay('topography')}
        />
      )}

      <EnvironmentalMapLegend
        mode={envOverlay}
        weatherSubMode={weatherSubMode}
        minElevationM={elevationGrid?.minM ?? 27}
        maxElevationM={elevationGrid?.maxM ?? 112}
        weather={campusWeather}
        airQuality={campusAirQuality}
        probeReading={mapProbe}
        hidden={navActive || overviewActive}
        onChangeWeatherSubMode={setWeatherSubMode}
        onClearProbe={() => setMapProbe(null)}
        onClose={() => setEnvOverlay('none')}
      />

      {highlightedTransitRoute && !navActive && (
        <div className="transit-map-pill" role="status">
          <span
            className="transit-map-pill__swatch"
            style={{ background: highlightedTransitRoute.color }}
          />
          <span className="transit-map-pill__text">
            <strong>{highlightedTransitRoute.code}</strong> · {highlightedTransitRoute.name}
          </span>
          <button
            type="button"
            className="m3-btn m3-btn--text m3-btn--sm"
            onClick={() => setActivePanel('transit')}
          >
            Stops
          </button>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={() => setHighlightedTransitId(null)}
            aria-label="Clear transit highlight"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      <SavedPlacesSheet
        open={savedSheetOpen && !navActive}
        savedItems={savedItems}
        recentItems={recentItems}
        onSelectItem={(item) => {
          handleSelectSearchItem(item);
        }}
        onNavigateToItem={(item) => {
          setDestItem(item);
          setActivePanel('directions');
        }}
        onRemoveSaved={(key) => {
          setSavedKeys((prev) => toggleSavedPlace(prev, key));
        }}
        onClearRecent={() => setRecentKeys([])}
        onSeedDefaults={() => {
          setSavedKeys(DEFAULT_SAVED_KEYS);
          setLocationNotice('Added UM campus essentials to Saved');
        }}
        onClose={closeActivePanel}
      />

      <FirebaseErrorBoundary>
        <CommunityHubSheet
          open={communityOpen && !navActive}
          user={googleUser}
          isAdmin={isAdmin}
          authBusy={authBusy}
          authError={authError}
          reports={campusReports}
          livePlaces={liveCommunityPlaces}
          catalogPlaces={catalogPlaces}
          communityPickMode={communityPickMode}
          pickedCoord={communityPickedCoord}
          pickedLabelHint={communityPickedHint}
          userCoord={userLocation?.coord ?? null}
          mapCenterCoord={mapCenterCoord}
          prefillReport={prefillReport}
          focusReportId={focusReportId}
          onSignIn={handleGoogleSignIn}
          onSignOut={handleGoogleSignOut}
          onClearAuthError={() => setAuthError(null)}
          onTogglePickCoord={setCommunityPickMode}
          onClearPickedCoord={() => {
            setCommunityPickedCoord(null);
            setCommunityPickedHint(undefined);
          }}
          onFocusCoord={(coord) => {
            sendCamera({ center: coord, zoom: 17.8, pitch: 52 });
          }}
          onSelectPlace={handleSelectCommunityPlace}
          onNavigateToCoord={handleNavigateToCoord}
          onNotify={(msg) => setLocationNotice(msg)}
          onClose={closeActivePanel}
        />
      </FirebaseErrorBoundary>

      {inspectorOpen && !navActive && (
        <InspectorPanel
          faculty={activeFaculty}
          building={activeBuilding}
          room={activeRoom}
          poi={activePoi}
          facultyBuildings={facultyBuildings}
          buildingRooms={buildingRooms}
          transitRoutes={transitData.routes}
          activeReports={activeCampusReports}
          activeFloor={activeFloor}
          xrayEnabled={xrayEnabled}
          isSaved={isActivePlaceSaved}
          onToggleSave={handleToggleSaveActivePlace}
          onSharePlace={handleShareActivePlace}
          onReportIssue={handleReportIssueFromInspector}
          onOpenReport={handleSelectCampusReport}
          onToggleXray={() => setXrayEnabled((v) => !v)}
          onSelectBuilding={selectBuilding}
          onSelectRoom={selectRoom}
          onSelectFloor={(fl) => setActiveFloor(fl)}
          onResetCampus={resetToCampus}
          onClearBuilding={() => {
            setActiveBuilding(null);
            setActiveRoom(null);
            setActiveFloor('all');
          }}
          onClearRoom={() => setActiveRoom(null)}
          onNavigateTo={handleNavigateTo}
          onNavigateToCoord={handleNavigateToCoord}
          onSetOrigin={handleSetOriginTarget}
          onHighlightTransitRoute={(routeId) => {
            handleHighlightTransitRoute(routeId);
            setLocationNotice(`Highlighted ${routeId} on 3D map`);
          }}
          onClose={clearSelection}
        />
      )}

      <DirectionsPanel
        open={directionsOpen}
        navActive={navActive}
        overviewActive={overviewActive}
        items={searchItems}
        origin={originItem}
        stops={routeStops}
        destination={destItem}
        mode={routeMode}
        stepFree={stepFree}
        scenicRoute={scenicRoute}
        route={computedRoute}
        alternativeRoutes={alternativeRoutes}
        selectedRouteIndex={selectedRouteIndex}
        routeName={routeName}
        elevationProfile={routeElevationProfile}
        scenicSights={computedRouteScenicSights}
        weather={campusWeather}
        modeComparison={modeComparison}
        pickTarget={pickTarget}
        hasUserLocation={Boolean(userLocation)}
        canStartLiveNav={canStartDirectionsNav}
        locating={locating}
        onUseCurrentLocation={handleUseCurrentLocation}
        onSetOrigin={(it) => {
          setActiveRouteSource('directions');
          setOriginItem(it);
        }}
        onSetDestination={(it) => {
          setActiveRouteSource('directions');
          setDestItem(it);
        }}
        onChangeRouteName={setRouteName}
        onSelectRouteIndex={setSelectedRouteIndex}
        onAddStop={handleAddStop}
        onUpdateStop={handleUpdateStop}
        onRemoveStop={handleRemoveStop}
        onMoveStop={handleMoveStop}
        onReorderStops={handleReorderStops}
        onOptimizeStops={handleOptimizeStops}
        onSwap={() => {
          setOriginItem(destItem);
          setDestItem(originItem);
          setRouteStops((prev) => prev.slice().reverse());
        }}
        onChangeMode={(m) => {
          setRouteMode(m);
          if (m === 'bus' && !visibility.busRoutes) {
            setVisibility((v) => ({ ...v, busRoutes: true }));
          }
          if (m === 'drive' && !visibility.traffic) {
            setVisibility((v) => ({ ...v, traffic: true }));
          }
        }}
        onToggleStepFree={setStepFree}
        onToggleScenic={setScenicRoute}
        onTogglePickTarget={(t) =>
          setPickTarget((prev) => {
            if (prev === t) return null;
            if (
              prev &&
              typeof prev === 'object' &&
              typeof t === 'object' &&
              prev.stopId === t.stopId
            ) {
              return null;
            }
            return t;
          })
        }
        onStartNavigation={() => handleStartNavigationForSource('directions')}
        onOpenOverview={() => handleOpenOverview('directions')}
        onOpenShareModal={() => handleOpenShareModal('directions')}
        onSelectStep={handleSelectStep}
        onFocusCoord={(coord) => {
          sendCamera({ center: coord, zoom: 17.8, pitch: 52 });
        }}
        onClose={closeActivePanel}
      />

      <CustomRoutePanel
        open={drawOpen}
        navActive={navActive}
        overviewActive={overviewActive}
        anchors={customAnchors}
        mode={customMode}
        snapToGraph={customSnap}
        routeName={customRouteName}
        route={customComputedRoute}
        elevationProfile={customElevationProfile}
        canStartLiveNav={canStartCustomNav}
        hasUserLocation={Boolean(userLocation)}
        locating={locating}
        onChangeName={setCustomRouteName}
        onChangeMode={setCustomMode}
        onToggleSnap={setCustomSnap}
        onStartFromMyLocation={() => {
          void handleStartCustomFromMyLocation();
        }}
        onUndo={handleUndoCustomAnchor}
        onReverse={handleReverseCustomAnchors}
        onCloseLoop={handleCloseCustomLoop}
        onClear={handleClearCustomRoute}
        onRemoveAnchor={handleRemoveDrawAnchor}
        onFocusCoord={(coord) => {
          sendCamera({ center: coord, zoom: 18.0, pitch: 50 });
        }}
        onOpenOverview={() => handleOpenOverview('custom')}
        onStartNavigation={() => handleStartNavigationForSource('custom')}
        onOpenShareModal={() => handleOpenShareModal('custom')}
        onClose={closeActivePanel}
      />

      {overviewActive && !navActive && activeDisplayRoute && (
        <RouteOverviewBar
          route={activeDisplayRoute}
          routeName={activeDisplayName}
          elevationProfile={activeElevationProfile}
          stepIndex={overviewSimulating ? overviewSimState.stepIndex : overviewStepIndex}
          simulating={overviewSimulating}
          paused={overviewPaused}
          simSpeed={overviewSimSpeed}
          progressFraction={overviewSimState.progressFraction}
          totalGeomM={routeMetrics.totalGeomM}
          canStartLiveNav={canStartActiveNav}
          onPrevStep={() => handleJumpOverviewStep(overviewStepIndex - 1)}
          onNextStep={() => handleJumpOverviewStep(overviewStepIndex + 1)}
          onFitRoute={() => {
            setOverviewSimulating(false);
            setOverviewPaused(false);
            fitActiveRouteOverview(activeDisplayRoute);
          }}
          onToggleSim={() => {
            if (overviewSimulating) {
              setOverviewSimulating(false);
              setOverviewPaused(false);
              fitActiveRouteOverview(activeDisplayRoute);
            } else {
              setOverviewProgressM(0);
              setOverviewPaused(false);
              setOverviewFollow(true);
              setOverviewSimulating(true);
            }
          }}
          onTogglePause={() => setOverviewPaused((v) => !v)}
          onToggleSpeed={() => setOverviewSimSpeed((s) => (s === 1 ? 3 : 1))}
          onScrubProgressM={(meters) => {
            if (!overviewSimulating) setOverviewSimulating(true);
            setOverviewProgressM(meters);
          }}
          onStartLiveNav={() => handleStartNavigationForSource(activeRouteSource)}
          onOpenShare={() => handleOpenShareModal(activeRouteSource)}
          onClose={handleCloseOverview}
        />
      )}

      {navActive && activeDisplayRoute && (
        <LiveNavHud
          route={activeDisplayRoute}
          mode={activeDisplayMode}
          destinationName={
            activeRouteSource === 'custom'
              ? customRouteName.trim() || activeDisplayRoute.destLabel
              : destItem?.title ?? 'Destination'
          }
          currentStepIndex={liveNavState.stepIndex}
          distanceToNextStepM={liveNavState.distanceToNextStepM}
          remainingDistanceM={liveNavState.remainingDistanceM}
          remainingMinutes={liveNavState.remainingMinutes}
          progressFraction={liveNavState.progressFraction}
          totalGeomM={routeMetrics.totalGeomM}
          isSimulating={navSimulating}
          isPaused={navPaused}
          simSpeed={navSimSpeed}
          isFollowing={navFollow}
          gpsStatus={gpsStatus}
          gpsError={gpsError}
          arrived={liveNavState.arrived}
          speedMps={currentSpeedMps}
          currentCoord={liveNavState.coord}
          rerouteState={rerouteState}
          currentZone={currentNavZone}
          zoneTransition={zoneTransition}
          currentElevationM={liveNavElevationM}
          remainingElevation={liveNavRemainingElev}
          weather={campusWeather}
          onDismissZoneTransition={() => setZoneTransition(null)}
          onScrubProgressM={(meters) => {
            if (!navSimulating) setNavSimulating(true);
            setNavProgressM(meters);
          }}
          onTogglePause={() => setNavPaused((v) => !v)}
          onToggleSpeed={() => setNavSimSpeed((s) => (s === 1 ? 3 : 1))}
          onToggleSource={() => {
            setNavSimulating((v) => !v);
            setNavPaused(false);
            setGpsError(null);
          }}
          onRecenter={() => setNavFollow(true)}
          onExit={handleExitNavigation}
        />
      )}

      <ShareRouteModal
        open={shareModalOpen}
        route={activeDisplayRoute}
        routeSource={activeRouteSource}
        elevationProfile={activeElevationProfile}
        waypoints={activeDisplayWaypoints}
        routeName={activeDisplayName}
        shareUrl={currentShareUrl}
        darkMode={darkMode}
        roadFeatures={context.roads}
        getMapCanvas={getMapCanvas}
        onChangeRouteName={(name) => {
          if (activeRouteSource === 'custom') {
            setCustomRouteName(name);
          } else {
            setRouteName(name);
          }
        }}
        onNotify={(msg) => setLocationNotice(msg)}
        onClose={() => setShareModalOpen(false)}
      />

      <AtlasGuideModal
        open={guideOpen && !navActive}
        is3D={is3D}
        darkMode={darkMode}
        envOverlay={envOverlay}
        onExecuteAction={handleGuideAction}
        onClose={() => setGuideOpen(false)}
      />

      <FloorControls
        building={activeBuilding}
        rooms={buildingRooms}
        activeFloor={activeFloor}
        xrayEnabled={xrayEnabled}
        leftOffset={floorOffset}
        bottomOffset={68}
        onSelectFloor={(fl) => setActiveFloor(fl)}
        onToggleXray={() => setXrayEnabled((v) => !v)}
      />

      <ZoneDirectoryModal
        open={zoneDirectoryOpen && !navActive}
        zones={allFaculties}
        activeZoneId={activeFaculty?.id}
        elevationGrid={elevationGrid}
        onSelectZone={(zone) => {
          selectFaculty(zone);
        }}
        onPreviewZone={(zone) => {
          sendCamera({
            center: zone.center,
            zoom: zone.zoom || 17.2,
            pitch: zone.pitch || 54,
            bearing: zone.bearing ?? -16,
          });
        }}
        onNavigateZone={(zone) => {
          handleNavigateTo({ kind: 'faculty', id: zone.id });
        }}
        onClose={closeActivePanel}
      />

      <TransitHubModal
        open={transitHubOpen && !navActive}
        routes={transitData.routes}
        liveVehicles={allLiveVehicles}
        liveTrackingEnabled={liveTrackingEnabled}
        liveGpsCount={liveGpsVehicles.length}
        highlightedRouteId={highlightedTransitId}
        onToggleLiveTracking={setLiveTrackingEnabled}
        onHighlightRoute={handleHighlightTransitRoute}
        onFocusRouteOnMap={handleFocusRouteOnMap}
        onSelectStop={(stop, route) => {
          if (window.innerWidth <= 900) {
            closeActivePanel();
          }
          sendCamera({ center: stop.coord, zoom: 17.4, pitch: 52 });
          setLocationNotice(`${route.code} · ${stop.name}`);
        }}
        onNavigateToStop={(stop) => {
          handleNavigateToCoord(stop.coord, stop.name);
        }}
        onFocusVehicle={handleFocusVehicle}
        onClose={closeActivePanel}
      />

      <LayerControls
        open={layersOpen && !navActive}
        visibility={visibility}
        is3D={is3D}
        darkMode={darkMode}
        onToggleLayer={(key) => setVisibility((v) => ({ ...v, [key]: !v[key] }))}
        onToggle3D={() => setIs3D((v) => !v)}
        onToggleDarkMode={() => setDarkMode((v) => !v)}
        onResetCampus={resetToCampus}
        onClose={closeActivePanel}
        stats={{
          faculties: allFaculties.length,
          buildings: allBuildings.filter((b) => !b.is_canopy).length,
          rooms: allRooms.length,
          nodes: graphStats.nodes,
          edges: graphStats.edges,
          busRoutes: transitData.routes.length,
        }}
      />

      <nav className="app-mobilebar" aria-label="Primary navigation">
        <button
          type="button"
          data-tour="explore"
          className={`mobile-bar__item mobile-bar__item--blue${zoneDirectoryOpen ? ' is-active' : ''}`}
          onClick={() => togglePanel('explore')}
          disabled={navActive}
        >
          <Icon name="zones" size={18} />
          <span>Explore</span>
        </button>
        <button
          type="button"
          data-tour="transit"
          className={`mobile-bar__item mobile-bar__item--amber${transitHubOpen || Boolean(highlightedTransitId) ? ' is-active' : ''}`}
          onClick={() => togglePanel('transit')}
          disabled={navActive}
        >
          <Icon name="bus" size={18} />
          <span>Transit</span>
        </button>
        <button
          type="button"
          data-tour="community"
          className={`mobile-bar__item mobile-bar__item--red${communityOpen ? ' is-active' : ''}`}
          onClick={() => togglePanel('community')}
          disabled={navActive}
        >
          <Icon name="community" size={18} />
          <span>Hub</span>
        </button>
        <button
          type="button"
          data-tour="saved"
          className={`mobile-bar__item mobile-bar__item--green${savedSheetOpen ? ' is-active' : ''}`}
          onClick={() => togglePanel('saved')}
          disabled={navActive}
        >
          <Icon name={savedKeys.length > 0 ? 'bookmarkFilled' : 'bookmark'} size={18} />
          <span>Saved</span>
        </button>
        <button
          type="button"
          data-tour="routes"
          className={`mobile-bar__item mobile-bar__item--blue${directionsOpen ? ' is-active' : ''}`}
          onClick={() => {
            if (directionsOpen) {
              closeActivePanel();
            } else {
              openDirections();
            }
          }}
          disabled={navActive}
        >
          <Icon name="directions" size={18} />
          <span>Routes</span>
        </button>
      </nav>

      {locationNotice && <div className="notice-toast">{locationNotice}</div>}

      {loading && (
        <div className="loading-screen">
          <div className="loading-mark">
            <UmLogoMark size={36} />
          </div>
          <div className="loading-title">UM 3D Atlas</div>
          <div className="loading-sub">
            Loading campus geometry and transit data{loadingZeroWidthMark}
          </div>
        </div>
      )}

      {loadError && <div className="error-toast">{loadError}</div>}
    </div>
  );
}

export default App;
