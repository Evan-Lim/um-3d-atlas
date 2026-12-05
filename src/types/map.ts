export type RouteMode = 'walk' | 'bike' | 'bus' | 'drive';

export interface RouteStopSlot {
  id: string;
  item: SearchItem | null;
}

export type PickTarget = 'origin' | 'destination' | { stopId: string } | null;

export interface RouteWaypoint {
  index: number;
  label: string;
  coord: [number, number];
}

export interface ZoneTransitionEvent {
  id: number;
  type: 'enter' | 'leave' | 'cross';
  leavingZone: FacultyProps | null;
  enteringZone: FacultyProps | null;
}

export interface UserLocation {
  coord: [number, number];
  accuracy: number;
  timestamp: number;
}

export interface FacultyProps {
  id: string;
  code: string;
  zone_kind?: 'faculty' | 'college' | 'institute' | 'medical' | 'landmark';
  short_label?: string;
  name: string;
  name_ms: string;
  category: string;
  color: string;
  accent?: string;
  website: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  description: string;
  osm_ref: string;
  established?: number | string;
  dean_or_office?: string;
  history?: string;
  departments?: string[];
  facilities?: string[];
  capacity_stats?: string;
  contact_email?: string;
  phone?: string;
}

export interface BuildingProps {
  id: string;
  name: string;
  name_ms: string;
  code: string;
  faculty_id: string;
  faculty_color: string;
  levels: number;
  base_height?: number;
  height: number;
  category: string;
  is_canopy?: boolean;
  is_inferred_name?: boolean;
  is_corridor?: boolean;
  is_station?: boolean;
  station_kind?: string;
  station_line?: string;
  wheelchair: string;
  website: string;
  center: [number, number];
  entrance_node: number;
  has_rooms: boolean;
}

export interface RoomProps {
  id: string;
  code: string;
  name: string;
  building_id: string;
  building_name: string;
  faculty_id: string;
  floor: number;
  floor_label: string;
  base_height: number;
  height: number;
  room_type: string;
  capacity: number;
  center: [number, number];
  source: string;
  osm_verified: boolean;
}

export interface SearchItem {
  id: string;
  kind: 'faculty' | 'building' | 'room' | 'gate' | 'bus_stop' | 'rail_station' | 'point' | 'community_place';
  zone_kind?: 'faculty' | 'college' | 'institute' | 'medical' | 'landmark';
  title: string;
  subtitle: string;
  faculty_id?: string;
  building_id?: string;
  floor?: number;
  category?: string;
  room_type?: string;
  center: [number, number];
  entrance_node: number;
  has_rooms?: boolean;
  keywords: string;
  communityStatus?: 'verified' | 'unverified';
  sourceUrl?: string;
  isCatalogSeed?: boolean;
}

export interface GraphData {
  // [lon, lat]
  nodes: [number, number][];
  // Optional deduplicated street-name lookup table
  names?: string[];
  // [u, v, dist_m, kind(0=road,1=footway,2=shortcut,3=steps), flags(1=drivable,2=accessible), name_or_index]
  edges: [number, number, number, number, number, string | number][];
}

export interface TransitStop {
  name: string;
  ref: string;
  coord: [number, number];
  walk_node: number;
}

export type TransitServiceKind = 'um-shuttle' | 'rapidkl-feeder' | 'rapidkl-rail';

export interface TransitInterchange {
  stopRef: string;
  targetRouteId: string;
  targetCode: string;
  label: string;
}

export interface TransitRoute {
  id: string;
  code: string;
  name: string;
  operator: string;
  service_kind?: TransitServiceKind;
  color: string;
  headway_min: number;
  hours: string;
  fare?: string;
  schedule_note?: string;
  interchanges?: TransitInterchange[];
  stops: TransitStop[];
  leg_distances_m: number[];
}

export interface TransitData {
  routes: TransitRoute[];
  geojson: GeoJSON.FeatureCollection;
}

export type LiveTelemetryMode = 'live-gps' | 'schedule-live' | 'schedule-eta';

export interface LiveTransitVehicle {
  id: string;
  routeId: string;
  routeCode: string;
  routeColor: string;
  serviceKind: TransitServiceKind;
  vehicleLabel: string;
  lng: number;
  lat: number;
  bearing: number;
  speedKmh: number;
  nextStopName: string;
  etaMin: number;
  directionLabel: string;
  telemetryMode: LiveTelemetryMode;
  updatedAtMs: number;
}

export interface UmShuttleServiceStatus {
  operating: boolean;
  reason: 'operating' | 'friday-break' | 'weekend' | 'after-hours';
  label: string;
  detail: string;
}

export interface RouteStep {
  instruction: string;
  detail: string;
  distanceM: number;
  kind: 'road' | 'footway' | 'shortcut' | 'steps' | 'indoor' | 'bus' | 'waypoint';
  routeCode?: string;
  routeColor?: string;
  waypointIndex?: number;
  coord: [number, number];
}

export interface ComputedRoute {
  id?: string;
  variantLabel?: string;
  isPrimary?: boolean;
  mode: RouteMode;
  stepFreeUsed: boolean;
  scenicUsed?: boolean;
  greenPathPct?: number;
  trafficDelayMin?: number;
  trafficLevel?: 'free' | 'moderate' | 'heavy' | 'severe';
  coordinates: [number, number][];
  segments: {
    coordinates: [number, number][];
    kind: 'road' | 'footway' | 'shortcut' | 'steps' | 'bus';
    color?: string;
    routeCode?: string;
  }[];
  totalDistanceM: number;
  estimatedMinutes: number;
  shortcutCount: number;
  stepsCount: number;
  busRoutesUsed: string[];
  steps: RouteStep[];
  waypoints?: RouteWaypoint[];
  originLabel: string;
  destLabel: string;
}

export interface MapLayerVisibility {
  boundary: boolean;
  faculties: boolean;
  roads: boolean;
  traffic: boolean;
  pathways: boolean;
  joggingRoutes: boolean;
  busRoutes: boolean;
  buildings3d: boolean;
  pois: boolean;
  labels: boolean;
  communityPlaces: boolean;
  campusReports: boolean;
}

export interface ElevationGridData {
  source: string;
  units: string;
  scale: number;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  cols: number;
  rows: number;
  minM: number;
  maxM: number;
  values: number[];
}

export interface ElevationProfilePoint {
  distanceM: number;
  elevationM: number;
  gradePct: number;
  coord: [number, number];
}

export interface RouteStepElevation {
  startElevationM: number;
  endElevationM: number;
  deltaM: number;
  gradePct: number;
  hillTag: 'steep-climb' | 'steep-descent' | null;
}

export interface RouteElevationProfile {
  totalGainM: number;
  totalDropM: number;
  minElevationM: number;
  maxElevationM: number;
  startElevationM: number;
  endElevationM: number;
  netChangeM: number;
  totalDistanceM: number;
  steepClimbCount: number;
  steepDescentCount: number;
  samples: ElevationProfilePoint[];
  waypointOffsets: {
    index: number;
    label: string;
    distanceM: number;
    elevationM: number;
  }[];
  stepElevations: (RouteStepElevation | null)[];
}

export type HeatLevel = 'cool' | 'warm' | 'hot' | 'very-hot' | 'extreme';
export type RainLevel = 'dry' | 'low' | 'possible' | 'likely' | 'raining';

export interface WeatherForecastSlot {
  hourLabel: string;
  hour24: number;
  tempC: number;
  feelsLikeC: number;
  rainChancePct: number;
  precipitationMm: number;
  uvIndex: number;
  heatLevel: HeatLevel;
  heatLabel: string;
  rainLevel: RainLevel;
}

export interface WeatherCorridorSample {
  name: string;
  lat: number;
  lng: number;
  tempC: number;
  feelsLikeC: number;
  rainChancePct: number;
  precipitationMm: number;
  cloudCoverPct: number;
  greenCoolingC: number;
}

export interface CampusWeatherReport {
  source: 'live' | 'estimate';
  fetchedAt: number;
  localTimeLabel: string;
  localHour24: number;
  isDay: boolean;
  conditionLabel: string;
  temperatureC: number;
  feelsLikeC: number;
  dewPointC?: number;
  humidityPct: number;
  cloudCoverPct: number;
  windKmh: number;
  windGustsKmh?: number;
  windDirectionDeg?: number;
  windDirectionLabel?: string;
  uvIndex: number;
  precipitationMm: number;
  heatLevel: HeatLevel;
  heatLabel: string;
  heatAdvice: string;
  rainChancePct: number;
  rainLevel: RainLevel;
  rainLabel: string;
  rainAdvice: string;
  routeAdvisory: string;
  hourlyOutlook: WeatherForecastSlot[];
  corridorSamples?: WeatherCorridorSample[];
}

export interface MapProbeReading {
  kind: 'topography' | 'weather' | 'air-quality';
  coord: [number, number];
  title: string;
  primaryValue: string;
  accentColor: string;
  metrics: { label: string; value: string }[];
  note: string;
}

export interface CustomRouteAnchor {
  id: string;
  coord: [number, number];
  label: string;
  isShapingPoint?: boolean;
}

export type RouteExportStyle = 'whole-map' | 'route-only';
export type RouteOnlyBg = 'transparent' | 'light' | 'dark';


