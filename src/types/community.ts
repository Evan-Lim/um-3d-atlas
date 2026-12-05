export type ReportCategory =
  | 'path_access'
  | 'shuttle_crowd'
  | 'map_correction'
  | 'facility_status';

export type ReportSeverity = 'info' | 'warning' | 'urgent';
export type ReportStatus = 'active' | 'resolved';

export type CommunityPlaceCategory =
  | 'food'
  | 'study'
  | 'surau'
  | 'services'
  | 'parking'
  | 'facility'
  | 'room'
  | 'other';

export type CommunityPlaceStatus = 'unverified' | 'verified' | 'rejected';

export interface ReportDurationOption {
  label: string;
  hours: number; // 0 means "Unlimited (until resolved)"
}

export interface ReportCategoryMeta {
  id: ReportCategory;
  label: string;
  shortLabel: string;
  color: string;
  defaultDurationHours: number;
  minDurationHours: number;
  maxDurationHours: number;
  allowUntilResolved?: boolean;
  durationOptions: ReportDurationOption[];
  placeholderTitle: string;
}

export const UM_BOUNDS = {
  minLat: 3.1035,
  maxLat: 3.1425,
  minLng: 101.6295,
  maxLng: 101.6730,
} as const;

export const REPORT_CATEGORIES: Record<ReportCategory, ReportCategoryMeta> = {
  shuttle_crowd: {
    id: 'shuttle_crowd',
    label: 'Shuttle delays & crowded stops',
    shortLabel: 'Shuttle',
    color: '#1a73e8',
    defaultDurationHours: 1,
    minDurationHours: 0.5,
    maxDurationHours: 12,
    allowUntilResolved: true,
    durationOptions: [
      { label: '30m', hours: 0.5 },
      { label: '1h (Default)', hours: 1 },
      { label: '2h', hours: 2 },
      { label: '4h', hours: 4 },
      { label: '6h', hours: 6 },
      { label: 'Unlimited', hours: 0 },
    ],
    placeholderTitle: 'e.g., Bus C queue long at KPS stop',
  },
  facility_status: {
    id: 'facility_status',
    label: 'Facility status (lifts, parking, crowd)',
    shortLabel: 'Facility',
    color: '#0f766e',
    defaultDurationHours: 6,
    minDurationHours: 1,
    maxDurationHours: 72,
    allowUntilResolved: true,
    durationOptions: [
      { label: '2h', hours: 2 },
      { label: '6h (Default)', hours: 6 },
      { label: '12h', hours: 12 },
      { label: '24h', hours: 24 },
      { label: '3d', hours: 72 },
      { label: 'Unlimited', hours: 0 },
    ],
    placeholderTitle: 'e.g., Main Library Level 2 study area full',
  },
  path_access: {
    id: 'path_access',
    label: 'Blocked paths, construction & access',
    shortLabel: 'Path / Access',
    color: '#d97706',
    defaultDurationHours: 72,
    minDurationHours: 1,
    maxDurationHours: 720,
    allowUntilResolved: true,
    durationOptions: [
      { label: '6h', hours: 6 },
      { label: '24h', hours: 24 },
      { label: '3d (Default)', hours: 72 },
      { label: '7d', hours: 168 },
      { label: '30d', hours: 720 },
      { label: 'Unlimited', hours: 0 },
    ],
    placeholderTitle: 'e.g., Covered walkway near FSKTM under repair',
  },
  map_correction: {
    id: 'map_correction',
    label: 'Map correction (building or room info)',
    shortLabel: 'Map Fix',
    color: '#6d28d9',
    defaultDurationHours: 720,
    minDurationHours: 24,
    maxDurationHours: 2160,
    allowUntilResolved: true,
    durationOptions: [
      { label: '7d', hours: 168 },
      { label: '30d (Default)', hours: 720 },
      { label: '90d', hours: 2160 },
      { label: 'Unlimited', hours: 0 },
    ],
    placeholderTitle: 'e.g., Entrance moved to East Wing ground floor',
  },
};

export const COMMUNITY_PLACE_CATEGORY_META: Record<
  CommunityPlaceCategory,
  { id: CommunityPlaceCategory; label: string; color: string }
> = {
  food: { id: 'food', label: 'Food & Cafe', color: '#c2410c' },
  study: { id: 'study', label: 'Study Spot', color: '#1a73e8' },
  surau: { id: 'surau', label: 'Surau / Prayer', color: '#0f766e' },
  services: { id: 'services', label: 'Printing & Services', color: '#6d28d9' },
  parking: { id: 'parking', label: 'Parking & Access', color: '#475569' },
  facility: { id: 'facility', label: 'Student Facility', color: '#137333' },
  room: { id: 'room', label: 'Room / Office', color: '#0369a1' },
  other: { id: 'other', label: 'Campus Place', color: '#5f6368' },
};

export interface CampusReport {
  id: string;
  category: ReportCategory;
  title: string;
  description: string;
  severity: ReportSeverity;
  lat: number;
  lng: number;
  targetPlaceKey: string;
  targetPlaceName: string;
  durationHours: number;
  status: ReportStatus;
  authorUid: string;
  authorDisplayName: string;
  confirmCount: number;
  resolveCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
}

export interface CommunityPlace {
  id: string;
  name: string;
  category: CommunityPlaceCategory;
  description: string;
  floorNote: string;
  lat: number;
  lng: number;
  sourceUrl: string;
  status: CommunityPlaceStatus;
  authorUid: string;
  authorDisplayName: string;
  confirmCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  /** True for bundled open-data UM catalog POIs (read-only static layer). */
  isCatalogSeed?: boolean;
}

export interface ParsedGoogleMapsPlace {
  name: string;
  lat: number;
  lng: number;
  sourceUrl: string;
  categoryHint?: CommunityPlaceCategory;
  inUmBounds: boolean;
  note?: string;
}

export type EnvironmentalOverlayMode =
  | 'none'
  | 'satellite'
  | 'weather'
  | 'elevation'
  | 'topography'
  | 'air-quality';

export type WeatherMapSubMode = 'rain-clouds' | 'heat-shade';

export type MapViewType = EnvironmentalOverlayMode;

export const ATLAS_CORRIDOR_BOUNDS = {
  minLat: 3.094,
  maxLat: 3.157,
  minLng: 101.618,
  maxLng: 101.698,
} as const;

export type AqiCategory =
  | 'good'
  | 'moderate'
  | 'sensitive'
  | 'unhealthy'
  | 'very-unhealthy'
  | 'hazardous';

export interface AirQualityGridSample {
  lat: number;
  lng: number;
  usAqi: number;
  pm25: number;
  pm10: number;
  name?: string;
}

export interface AqiHourlyPoint {
  hourLabel: string;
  usAqi: number;
}

export interface CampusAirQualityReport {
  source: 'live' | 'estimate';
  fetchedAt: number;
  usAqi: number;
  europeanAqi: number;
  pm25: number;
  pm10: number;
  no2: number;
  ozone: number;
  co?: number;
  so2?: number;
  trendLabel?: 'Improving' | 'Steady' | 'Rising';
  trendDelta?: number;
  hourlyAqi?: AqiHourlyPoint[];
  category: AqiCategory;
  label: string;
  color: string;
  advice: string;
  gridSamples: AirQualityGridSample[];
}

export type RouteStyle = 'direct' | 'scenic';
