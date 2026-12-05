import type { CommunityPlace, CommunityPlaceCategory, ReportCategory } from '../types/community';

export type MarkerVisualCategory = CommunityPlaceCategory | 'park';
export type MarkerImportanceTier = 1 | 2 | 3;

export interface ClassifiedPlaceMarker {
  visualCategory: MarkerVisualCategory;
  iconId: string;
  color: string;
  categoryLabel: string;
  importanceTier: MarkerImportanceTier;
}

export const MARKER_CATEGORY_COLORS: Record<MarkerVisualCategory, string> = {
  food: '#c2571a',      // warm cafe terracotta
  park: '#1e8e4e',      // botanical park emerald
  study: '#2563eb',     // library cobalt
  surau: '#0d9488',     // calm teal
  services: '#6d4aff',  // services indigo
  parking: '#475569',   // slate parking
  facility: '#15803d',  // campus facility green
  room: '#0284c7',      // indoor sky blue
  other: '#5f6368',     // neutral stone
};

export const MARKER_CATEGORY_LABELS: Record<MarkerVisualCategory, string> = {
  food: 'Food & Cafe',
  park: 'Park & Lake',
  study: 'Study & Library',
  surau: 'Surau / Prayer',
  services: 'Services',
  parking: 'Parking',
  facility: 'Facility',
  room: 'Room / Hall',
  other: 'UM Place',
};

const PARK_KEYWORDS =
  /\b(tasik|varsiti|rimba ilmu|botanic|garden|park|taman|varsity green|padang|lake|arboretum|forest|jungle|trail|green)\b/i;

const TIER_1_LANDMARKS =
  /\b(tasik varsiti|rimba ilmu|perpustakaan utama|central library|dewan tunku canselor|dtc|kompleks perdanasiswa|perdanasiswa|masjid al-rahman|masjid ar-rahman|canseleri|chancellery|um arena|stadium um|ummc|ppum|university malaya medical centre|hospital universiti)\b/i;

const TIER_2_NOTABLE =
  /\b(library|perpustakaan|cafe|café|kafeteria|kopitiam|coffee|he&she|starbucks|zus|richiamo|canteen|food court|clinic|klinik|gym|pool|sports|museum|muzium|gallery|galeri|masjid|surau utama|student centre|auditorium|dewan kuliah utama)\b/i;

/**
 * Classifies a campus place into a compact circular marker category icon and
 * zoom-gating importance tier:
 *   Tier 1 (z >= 13.4): Flagship UM landmarks (overview zoom)
 *   Tier 2 (z >= 15.5): Notable cafes, libraries, parks, major facilities (mid zoom)
 *   Tier 3 (z >= 16.4): All remaining everyday spots & unverified pins (close zoom)
 */
export function classifyCommunityPlaceMarker(
  place: Pick<CommunityPlace, 'name' | 'category' | 'description' | 'status'>,
): ClassifiedPlaceMarker {
  const haystack = `${place.name} ${place.description || ''}`;
  const isPark = PARK_KEYWORDS.test(haystack);
  const visualCategory: MarkerVisualCategory = isPark ? 'park' : place.category;
  const isUnverified = place.status === 'unverified';
  const iconId = isUnverified ? `dot-${visualCategory}-unverified` : `dot-${visualCategory}`;

  let importanceTier: MarkerImportanceTier = 3;
  if (!isUnverified) {
    if (TIER_1_LANDMARKS.test(place.name)) {
      importanceTier = 1;
    } else if (
      visualCategory === 'park' ||
      visualCategory === 'food' ||
      TIER_2_NOTABLE.test(place.name)
    ) {
      importanceTier = 2;
    }
  }

  return {
    visualCategory,
    iconId,
    color: MARKER_CATEGORY_COLORS[visualCategory] ?? MARKER_CATEGORY_COLORS.other,
    categoryLabel: MARKER_CATEGORY_LABELS[visualCategory] ?? 'UM Place',
    importanceTier,
  };
}

export function getReportMarkerIconId(category: ReportCategory): string {
  switch (category) {
    case 'shuttle_crowd':
      return 'report-shuttle';
    case 'facility_status':
      return 'report-facility';
    case 'path_access':
      return 'report-path';
    case 'map_correction':
      return 'report-correction';
  }
}

/**
 * Iconic UM green & flagship landmark anchor pins that guarantee key campus
 * parks/landmarks appear cleanly at overview zoom if not already present in the catalog.
 */
export const UM_OVERVIEW_LANDMARK_PINS: readonly CommunityPlace[] = [
  {
    id: 'landmark_tasik_varsiti',
    name: 'Tasik Varsiti',
    category: 'facility',
    description: 'Iconic lakeside park and shaded jogging loop at the heart of UM.',
    floorNote: 'Lakeside Park',
    lat: 3.119236,
    lng: 101.657405,
    sourceUrl: '',
    status: 'verified',
    authorUid: 'um_atlas_catalog',
    authorDisplayName: 'UM Campus Catalog',
    confirmCount: 0,
    createdAtMs: 1735689600000,
    updatedAtMs: 1735689600000,
    isCatalogSeed: true,
  },
  {
    id: 'landmark_rimba_ilmu',
    name: 'Rimba Ilmu Botanic Garden',
    category: 'facility',
    description: '80-hectare tropical botanical conservatory and nature trail in North UM.',
    floorNote: 'Botanic Park',
    lat: 3.130983,
    lng: 101.657283,
    sourceUrl: '',
    status: 'verified',
    authorUid: 'um_atlas_catalog',
    authorDisplayName: 'UM Campus Catalog',
    confirmCount: 0,
    createdAtMs: 1735689600000,
    updatedAtMs: 1735689600000,
    isCatalogSeed: true,
  },
  {
    id: 'landmark_central_library',
    name: 'UM Central Library',
    category: 'study',
    description: 'Perpustakaan Utama Universiti Malaya — main campus library and study hub.',
    floorNote: 'Main Library',
    lat: 3.120388,
    lng: 101.653979,
    sourceUrl: '',
    status: 'verified',
    authorUid: 'um_atlas_catalog',
    authorDisplayName: 'UM Campus Catalog',
    confirmCount: 0,
    createdAtMs: 1735689600000,
    updatedAtMs: 1735689600000,
    isCatalogSeed: true,
  },
  {
    id: 'landmark_dtc',
    name: 'Dewan Tunku Canselor (DTC)',
    category: 'facility',
    description: 'Historic convocation hall and landmark auditorium at UM.',
    floorNote: 'Main Hall',
    lat: 3.121467,
    lng: 101.656602,
    sourceUrl: '',
    status: 'verified',
    authorUid: 'um_atlas_catalog',
    authorDisplayName: 'UM Campus Catalog',
    confirmCount: 0,
    createdAtMs: 1735689600000,
    updatedAtMs: 1735689600000,
    isCatalogSeed: true,
  },
  {
    id: 'landmark_kps',
    name: 'Kompleks Perdanasiswa (KPS)',
    category: 'food',
    description: 'Student activity hub, cafeteria, convenience stores, and shuttle interchange.',
    floorNote: 'Student Centre',
    lat: 3.120678,
    lng: 101.655742,
    sourceUrl: '',
    status: 'verified',
    authorUid: 'um_atlas_catalog',
    authorDisplayName: 'UM Campus Catalog',
    confirmCount: 0,
    createdAtMs: 1735689600000,
    updatedAtMs: 1735689600000,
    isCatalogSeed: true,
  },
];
