import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { FirebaseAuthIssue } from '../firebase/firebase';
import { Icon } from './Icon';
import { useBottomSheetDrag } from '../hooks/useBottomSheetDrag';
import {
  COMMUNITY_PLACE_CATEGORY_META,
  REPORT_CATEGORIES,
  type CampusReport,
  type CommunityPlace,
  type CommunityPlaceCategory,
  type ParsedGoogleMapsPlace,
  type ReportCategory,
  type ReportSeverity,
} from '../types/community';
import {
  buildGoogleMapsPlaceUrl,
  buildGoogleStreetViewUrl,
  isWithinUmCampusBounds,
  parseBulkPlacesText,
  parseGoogleMapsInput,
  parseStructuredPlacesFile,
} from '../utils/googleMapsBridge';
import {
  bulkImportCommunityPlaces,
  confirmCommunityPlace,
  createCampusReport,
  createCommunityPlace,
  deleteCampusReport,
  deleteCommunityPlace,
  isReportCurrentlyActive,
  resolveCampusReport,
  setCommunityPlaceStatus,
  voteOnCampusReport,
} from '../firebase/communityService';

export type CommunityTab = 'reports' | 'places' | 'admin';

export interface CommunityReportPrefill {
  seq: number;
  category?: ReportCategory;
  targetPlaceKey?: string;
  targetPlaceName?: string;
  coord?: [number, number];
}

interface CommunityHubSheetProps {
  open: boolean;
  user: User | null;
  isAdmin: boolean;
  authBusy: boolean;
  authError?: FirebaseAuthIssue | null;
  reports: CampusReport[];
  livePlaces: CommunityPlace[];
  catalogPlaces: CommunityPlace[];
  communityPickMode: boolean;
  pickedCoord: [number, number] | null;
  pickedLabelHint?: string;
  userCoord: [number, number] | null;
  mapCenterCoord: [number, number];
  prefillReport: CommunityReportPrefill | null;
  focusReportId: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onClearAuthError?: () => void;
  onTogglePickCoord: (active: boolean) => void;
  onClearPickedCoord: () => void;
  onFocusCoord: (coord: [number, number]) => void;
  onSelectPlace: (place: CommunityPlace) => void;
  onNavigateToCoord: (coord: [number, number], title: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const REPORT_CATEGORY_LIST: ReportCategory[] = [
  'shuttle_crowd',
  'facility_status',
  'path_access',
  'map_correction',
];

const PLACE_CATEGORY_LIST: CommunityPlaceCategory[] = [
  'food',
  'study',
  'surau',
  'services',
  'facility',
  'parking',
  'room',
  'other',
];

function formatRemainingDuration(expiresAtMs: number | null): string {
  if (expiresAtMs === null) return 'Until resolved';
  const diffMs = expiresAtMs - Date.now();
  if (diffMs <= 0) return 'Expired';
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h left`;
  const days = Math.round(hours / 24);
  return `${days}d left`;
}

function formatAge(createdAtMs: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - createdAtMs) / 60_000));
  if (diffMin < 2) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hours = Math.round(diffMin / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function parseErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      if (parsed.error) {
        if (/permission/i.test(parsed.error)) {
          return 'Action blocked by permissions. Check that you are signed in with Google.';
        }
        return parsed.error;
      }
    } catch {
      // Plain error string
    }
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

export function CommunityHubSheet({
  open,
  user,
  isAdmin,
  authBusy,
  authError = null,
  reports,
  livePlaces,
  catalogPlaces,
  communityPickMode,
  pickedCoord,
  pickedLabelHint,
  userCoord,
  mapCenterCoord,
  prefillReport,
  focusReportId,
  onSignIn,
  onSignOut,
  onClearAuthError,
  onTogglePickCoord,
  onClearPickedCoord,
  onFocusCoord,
  onSelectPlace,
  onNavigateToCoord,
  onNotify,
  onClose,
}: CommunityHubSheetProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<CommunityTab>('reports');
  const [placesSubMode, setPlacesSubMode] = useState<'browse' | 'add' | 'bulk'>('browse');
  const [reportFilter, setReportFilter] = useState<ReportCategory | 'all'>('all');
  const [placeFilter, setPlaceFilter] = useState<CommunityPlaceCategory | 'all'>('all');
  const [placeSearch, setPlaceSearch] = useState('');
  const [showReportForm, setShowReportForm] = useState(false);

  // Report form state
  const [repCategory, setRepCategory] = useState<ReportCategory>('shuttle_crowd');
  const [repDurationHours, setRepDurationHours] = useState<number>(
    REPORT_CATEGORIES.shuttle_crowd.defaultDurationHours,
  );
  const [repCustomDuration, setRepCustomDuration] = useState('');
  const [repSeverity, setRepSeverity] = useState<ReportSeverity>('warning');
  const [repTitle, setRepTitle] = useState('');
  const [repDesc, setRepDesc] = useState('');
  const [repCoord, setRepCoord] = useState<[number, number] | null>(null);
  const [repTargetKey, setRepTargetKey] = useState('');
  const [repTargetName, setRepTargetName] = useState('');
  const [repGmapsInput, setRepGmapsInput] = useState('');
  const [repSubmitting, setRepSubmitting] = useState(false);

  // Single Add Place form state
  const [placeGmapsInput, setPlaceGmapsInput] = useState('');
  const [placeGmapsHint, setPlaceGmapsHint] = useState<string | null>(null);
  const [placeName, setPlaceName] = useState('');
  const [placeCategory, setPlaceCategory] = useState<CommunityPlaceCategory>('food');
  const [placeFloorNote, setPlaceFloorNote] = useState('');
  const [placeDesc, setPlaceDesc] = useState('');
  const [placeSourceUrl, setPlaceSourceUrl] = useState('');
  const [placeCoord, setPlaceCoord] = useState<[number, number] | null>(null);
  const [placeAutoVerify, setPlaceAutoVerify] = useState(true);
  const [placeSubmitting, setPlaceSubmitting] = useState(false);

  // Bulk Google Maps / KML / GeoJSON / CSV importer state
  const [bulkText, setBulkText] = useState('');
  const [bulkStaged, setBulkStaged] = useState<
    (ParsedGoogleMapsPlace & { selected: boolean; category: CommunityPlaceCategory })[]
  >([]);
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [bulkAutoVerify, setBulkAutoVerify] = useState(true);
  const [bulkImporting, setBulkImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Track actions busy state per document ID
  const [busyId, setBusyId] = useState<string | null>(null);

  const wasPickingRef = useRef(false);

  useEffect(() => {
    if (open) setCollapsed(false);
  }, [open]);

  // Collapse sheet gently while picking a point on mobile, then restore
  useEffect(() => {
    if (communityPickMode) {
      wasPickingRef.current = true;
      setCollapsed(true);
    } else if (wasPickingRef.current) {
      wasPickingRef.current = false;
      setCollapsed(false);
    }
  }, [communityPickMode]);

  // Apply picked map coordinate to whichever form is active
  useEffect(() => {
    if (!pickedCoord) return;
    if (tab === 'reports' && showReportForm) {
      setRepCoord(pickedCoord);
      if (pickedLabelHint && !repTargetName) setRepTargetName(pickedLabelHint);
    } else if (tab === 'places' && placesSubMode === 'add') {
      setPlaceCoord(pickedCoord);
      if (pickedLabelHint && !placeName) setPlaceName(pickedLabelHint);
    }
    onClearPickedCoord();
  }, [pickedCoord, pickedLabelHint, tab, showReportForm, placesSubMode, repTargetName, placeName, onClearPickedCoord]);

  // Prefill report form when user clicks "Report issue" from InspectorPanel
  useEffect(() => {
    if (!prefillReport) return;
    setTab('reports');
    setShowReportForm(true);
    setCollapsed(false);
    const cat = prefillReport.category ?? 'facility_status';
    setRepCategory(cat);
    setRepDurationHours(REPORT_CATEGORIES[cat].defaultDurationHours);
    setRepCustomDuration('');
    if (prefillReport.coord) setRepCoord(prefillReport.coord);
    setRepTargetKey(prefillReport.targetPlaceKey ?? '');
    setRepTargetName(prefillReport.targetPlaceName ?? '');
  }, [prefillReport]);

  // Switch to Reports tab when a report pin is clicked on the map
  useEffect(() => {
    if (!focusReportId) return;
    setTab('reports');
    setShowReportForm(false);
    setCollapsed(false);
  }, [focusReportId]);

  const { isDragging, dragStyle, handleProps } = useBottomSheetDrag(collapsed, setCollapsed);

  const activeReports = useMemo(
    () => reports.filter((r) => isReportCurrentlyActive(r)),
    [reports],
  );

  const filteredReports = useMemo(() => {
    if (reportFilter === 'all') return activeReports;
    return activeReports.filter((r) => r.category === reportFilter);
  }, [activeReports, reportFilter]);

  const pendingPlaces = useMemo(
    () => livePlaces.filter((p) => p.status === 'unverified'),
    [livePlaces],
  );

  const visiblePlaces = useMemo(() => {
    const combined = [...livePlaces.filter((p) => p.status !== 'rejected'), ...catalogPlaces];
    const q = placeSearch.trim().toLowerCase();
    return combined.filter((p) => {
      if (placeFilter !== 'all' && p.category !== placeFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.floorNote.toLowerCase().includes(q)
      );
    });
  }, [livePlaces, catalogPlaces, placeFilter, placeSearch]);

  if (!open) return null;

  const repCategoryMeta = REPORT_CATEGORIES[repCategory];

  const handleSelectReportCategory = (cat: ReportCategory) => {
    setRepCategory(cat);
    setRepDurationHours(REPORT_CATEGORIES[cat].defaultDurationHours);
    setRepCustomDuration('');
  };

  const handleParseReportGmaps = () => {
    const res = parseGoogleMapsInput(repGmapsInput);
    if (!res.place) {
      onNotify(res.error ?? 'Could not parse Google Maps link or coordinates.');
      return;
    }
    if (!res.place.inUmBounds) {
      onNotify('Coordinates are outside UM campus bounds.');
      return;
    }
    setRepCoord([res.place.lng, res.place.lat]);
    if (res.place.name && res.place.name !== 'UM Place' && !repTargetName) {
      setRepTargetName(res.place.name);
    }
    onFocusCoord([res.place.lng, res.place.lat]);
    onNotify('Pinned coordinates from Google Maps link');
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await onSignIn();
      return;
    }
    const coord = repCoord ?? (userCoord && isWithinUmCampusBounds(userCoord[1], userCoord[0]) ? userCoord : mapCenterCoord);
    if (!isWithinUmCampusBounds(coord[1], coord[0])) {
      onNotify('Please pick a location inside UM campus.');
      return;
    }

    let finalDurationHours = repDurationHours;
    if (repCustomDuration.trim()) {
      const parsed = Number(repCustomDuration.trim());
      if (!Number.isFinite(parsed) || parsed <= 0) {
        onNotify('Enter a valid custom duration in hours.');
        return;
      }
      finalDurationHours = parsed;
    }

    setRepSubmitting(true);
    try {
      await createCampusReport({
        category: repCategory,
        title: repTitle,
        description: repDesc,
        severity: repSeverity,
        lat: coord[1],
        lng: coord[0],
        targetPlaceKey: repTargetKey,
        targetPlaceName: repTargetName,
        durationHours: finalDurationHours,
      });
      setRepTitle('');
      setRepDesc('');
      setRepGmapsInput('');
      setRepCustomDuration('');
      setRepTargetKey('');
      setRepTargetName('');
      setShowReportForm(false);
      onTogglePickCoord(false);
      onFocusCoord(coord);
      onNotify('Campus report posted live');
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setRepSubmitting(false);
    }
  };

  const handleParsePlaceGmaps = (raw: string) => {
    setPlaceGmapsInput(raw);
    if (!raw.trim()) {
      setPlaceGmapsHint(null);
      return;
    }
    const res = parseGoogleMapsInput(raw);
    if (!res.place) {
      setPlaceGmapsHint(res.error ?? 'Could not parse Google Maps link or coordinates.');
      return;
    }
    setPlaceCoord([res.place.lng, res.place.lat]);
    if (res.place.name && res.place.name !== 'UM Place' && !placeName.trim()) {
      setPlaceName(res.place.name);
    }
    if (res.place.categoryHint) {
      setPlaceCategory(res.place.categoryHint);
    }
    if (res.place.sourceUrl) {
      setPlaceSourceUrl(res.place.sourceUrl);
    }
    if (!res.place.inUmBounds) {
      setPlaceGmapsHint('Parsed coordinates lie outside UM campus bounds.');
    } else {
      setPlaceGmapsHint(`Pinned ${res.place.lat.toFixed(5)}, ${res.place.lng.toFixed(5)} inside UM`);
      onFocusCoord([res.place.lng, res.place.lat]);
    }
  };

  const handleSubmitPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await onSignIn();
      return;
    }
    const coord = placeCoord ?? mapCenterCoord;
    if (!isWithinUmCampusBounds(coord[1], coord[0])) {
      onNotify('Place pin must lie inside UM campus bounds.');
      return;
    }
    setPlaceSubmitting(true);
    try {
      await createCommunityPlace({
        name: placeName,
        category: placeCategory,
        description: placeDesc,
        floorNote: placeFloorNote,
        lat: coord[1],
        lng: coord[0],
        sourceUrl: placeSourceUrl,
        autoVerifyIfAdmin: isAdmin && placeAutoVerify,
      });
      setPlaceName('');
      setPlaceDesc('');
      setPlaceFloorNote('');
      setPlaceGmapsInput('');
      setPlaceGmapsHint(null);
      setPlaceSourceUrl('');
      setPlaceCoord(null);
      setPlacesSubMode('browse');
      onTogglePickCoord(false);
      onFocusCoord(coord);
      onNotify(
        isAdmin && placeAutoVerify
          ? 'Added verified UM place'
          : 'Place added as unverified pin (pending admin review)',
      );
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setPlaceSubmitting(false);
    }
  };

  const handleParseBulkInput = () => {
    const { places, skipped } = parseBulkPlacesText(bulkText);
    const errors = skipped.map((s) => `Line ${s.line}: ${s.reason}`);
    setBulkStaged(
      places.map((p) => ({
        ...p,
        selected: p.inUmBounds,
        category: p.categoryHint ?? 'other',
      })),
    );
    setBulkErrors(errors);
    if (places.length === 0 && errors.length === 0) {
      onNotify('Paste Google Maps links or Name, lat, lng lines first.');
    }
  };

  const handleBulkFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const { places, skipped } = parseStructuredPlacesFile(file.name, content);
      setBulkStaged(
        places.map((p) => ({
          ...p,
          selected: p.inUmBounds,
          category: p.categoryHint ?? 'other',
        })),
      );
      setBulkErrors(
        skipped > 0
          ? [`Skipped ${skipped} entr${skipped === 1 ? 'y' : 'ies'} outside UM bounds or missing point coordinates.`]
          : [],
      );
      onNotify(
        places.length > 0
          ? `Parsed ${places.length} places from ${file.name}`
          : 'No valid UM places found in file',
      );
    } catch {
      onNotify('Could not read uploaded file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCommitBulkImport = async () => {
    if (!user) {
      await onSignIn();
      return;
    }
    const chosen = bulkStaged.filter((s) => s.selected && s.inUmBounds);
    if (chosen.length === 0) {
      onNotify('Select at least one valid UM place to import.');
      return;
    }
    setBulkImporting(true);
    try {
      const count = await bulkImportCommunityPlaces(
        chosen.map((p) => ({
          name: p.name,
          category: p.category,
          description: p.note || 'Imported from Google Maps into UM 3D Atlas',
          lat: p.lat,
          lng: p.lng,
          sourceUrl: p.sourceUrl,
          autoVerifyIfAdmin: isAdmin && bulkAutoVerify,
        })),
      );
      setBulkStaged([]);
      setBulkText('');
      setBulkErrors([]);
      setPlacesSubMode('browse');
      onNotify(
        `Imported ${count} UM place${count === 1 ? '' : 's'}${isAdmin && bulkAutoVerify ? ' (verified)' : ' (unverified)'}`,
      );
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setBulkImporting(false);
    }
  };

  const handleVoteReport = async (report: CampusReport, voteType: 'confirm' | 'resolve') => {
    if (!user) {
      await onSignIn();
      return;
    }
    setBusyId(`${report.id}:${voteType}`);
    try {
      await voteOnCampusReport(report, voteType);
      onNotify(voteType === 'confirm' ? 'Confirmed still active' : 'Marked as likely resolved');
    } catch (err) {
      const msg = parseErrorMessage(err);
      onNotify(/permission/i.test(msg) ? 'You have already voted on this report.' : msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveReport = async (reportId: string) => {
    setBusyId(`${reportId}:close`);
    try {
      await resolveCampusReport(reportId);
      onNotify('Report marked resolved');
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    setBusyId(`${reportId}:del`);
    try {
      await deleteCampusReport(reportId);
      onNotify('Report removed');
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPlace = async (place: CommunityPlace) => {
    if (!user) {
      await onSignIn();
      return;
    }
    setBusyId(`${place.id}:confirm`);
    try {
      await confirmCommunityPlace(place);
      onNotify(`Confirmed ${place.name}`);
    } catch (err) {
      const msg = parseErrorMessage(err);
      onNotify(/permission/i.test(msg) ? 'You already confirmed this place.' : msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleModeratePlace = async (placeId: string, status: 'verified' | 'rejected') => {
    setBusyId(`${placeId}:${status}`);
    try {
      await setCommunityPlaceStatus(placeId, status);
      onNotify(status === 'verified' ? 'Place verified on UM 3D Atlas' : 'Place rejected');
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePlace = async (placeId: string) => {
    setBusyId(`${placeId}:del`);
    try {
      await deleteCommunityPlace(placeId);
      onNotify('Community place deleted');
    } catch (err) {
      onNotify(parseErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const selectedBulkCount = bulkStaged.filter((s) => s.selected && s.inUmBounds).length;

  return (
    <aside
      className={`community-sheet m3-panel${collapsed ? ' is-collapsed' : ''}${isDragging ? ' is-dragging' : ''}`}
      style={dragStyle}
      aria-label="UM Community hub"
    >
      <div className="sheet-drag-zone" {...handleProps}>
        <button
          type="button"
          className="sheet-handle"
          aria-label={collapsed ? 'Expand community hub' : 'Collapse community hub'}
          aria-expanded={!collapsed}
        >
          <span className="sheet-handle__grip" />
        </button>

        <div className="community-sheet__head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <p className="m3-title" style={{ fontSize: 17 }}>
              UM Community
            </p>
            <p className="m3-caption">
              {communityPickMode
                ? 'Tap anywhere on the UM map to drop a pin'
                : `${activeReports.length} active report${activeReports.length === 1 ? '' : 's'} · ${livePlaces.filter((p) => p.status !== 'rejected').length + catalogPlaces.length} places`}
            </p>
          </div>
          <div className="sheet-head-actions" onPointerDown={(e) => e.stopPropagation()}>
            {user ? (
              <button
                type="button"
                className="community-auth-btn"
                onClick={() => void onSignOut()}
                disabled={authBusy}
                title={`Signed in as ${user.displayName || user.email} · Click to sign out`}
              >
                <span className="community-auth-btn__name">
                  {(user.displayName || 'Account').split(' ')[0]}
                </span>
                <span className="community-auth-btn__sub">Sign out</span>
              </button>
            ) : (
              <button
                type="button"
                className="m3-btn m3-btn--tonal m3-btn--sm"
                onClick={() => void onSignIn()}
                disabled={authBusy}
              >
                {authBusy ? 'Signing in…' : 'Sign in'}
              </button>
            )}
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={() => {
                onTogglePickCoord(false);
                onClose();
              }}
              aria-label="Close community hub"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      </div>

      {authError && !user && (
        <div className="community-auth-alert" role="alert">
          <div className="community-auth-alert__text">
            <strong>Google sign-in blocked</strong>
            <span>{authError.message}</span>
            {authError.isIframePopupBlocked && typeof window !== 'undefined' && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="community-auth-alert__link"
              >
                Open UM 3D Atlas in new tab to sign in
              </a>
            )}
          </div>
          {onClearAuthError && (
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={onClearAuthError}
              aria-label="Dismiss sign-in notice"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      )}

      <div className="community-sheet__tabs">
        <div className="m3-segmented" role="tablist" aria-label="Community sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'reports'}
            className={`m3-segmented__item${tab === 'reports' ? ' is-active' : ''}`}
            onClick={() => {
              setTab('reports');
              onTogglePickCoord(false);
            }}
          >
            <Icon name="alert" size={14} />
            Reports ({activeReports.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'places'}
            className={`m3-segmented__item${tab === 'places' ? ' is-active' : ''}`}
            onClick={() => {
              setTab('places');
              onTogglePickCoord(false);
            }}
          >
            <Icon name="pin" size={14} />
            Places
          </button>
          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'admin'}
              className={`m3-segmented__item${tab === 'admin' ? ' is-active' : ''}`}
              onClick={() => {
                setTab('admin');
                onTogglePickCoord(false);
              }}
            >
              <Icon name="shield" size={14} />
              Admin{pendingPlaces.length > 0 ? ` (${pendingPlaces.length})` : ''}
            </button>
          )}
        </div>
      </div>

      <div className="community-sheet__body m3-scroll">
        {/* ================= TAB 1: LIVE REPORTS ================= */}
        {tab === 'reports' && (
          <>
            <div className="community-toolbar">
              <div className="community-filter-row m3-hscroll" role="tablist" aria-label="Filter reports">
                <button
                  type="button"
                  className={`floor-chip${reportFilter === 'all' ? ' is-selected' : ''}`}
                  onClick={() => setReportFilter('all')}
                >
                  All
                </button>
                {REPORT_CATEGORY_LIST.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`floor-chip${reportFilter === cat ? ' is-selected' : ''}`}
                    onClick={() => setReportFilter(cat)}
                  >
                    {REPORT_CATEGORIES[cat].shortLabel}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`m3-btn m3-btn--sm ${showReportForm ? 'm3-btn--outlined' : 'm3-btn--filled'}`}
                onClick={() => {
                  setShowReportForm((v) => !v);
                  onTogglePickCoord(false);
                }}
              >
                <Icon name={showReportForm ? 'close' : 'plus'} size={14} />
                {showReportForm ? 'Cancel' : 'Report'}
              </button>
            </div>

            {showReportForm && (
              <form className="community-form" onSubmit={handleSubmitReport}>
                <div className="community-form__group">
                  <label className="community-form__label">Category</label>
                  <div className="community-cat-grid">
                    {REPORT_CATEGORY_LIST.map((cat) => {
                      const meta = REPORT_CATEGORIES[cat];
                      const active = repCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          className={`community-cat-btn${active ? ' is-active' : ''}`}
                          onClick={() => handleSelectReportCategory(cat)}
                        >
                          <span className="community-dot" style={{ background: meta.color }} />
                          <span>{meta.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="m3-caption">{repCategoryMeta.label}</p>
                </div>

                <div className="community-form__group">
                  <div className="community-form__label-row">
                    <label className="community-form__label">Expires after</label>
                    <span className="m3-caption">
                      Default: {repCategoryMeta.durationOptions.find((d) => d.hours === repCategoryMeta.defaultDurationHours)?.label ?? `${repCategoryMeta.defaultDurationHours}h`}
                    </span>
                  </div>
                  <div className="community-duration-row">
                    {repCategoryMeta.durationOptions.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        className={`floor-chip${!repCustomDuration && repDurationHours === opt.hours ? ' is-selected' : ''}`}
                        onClick={() => {
                          setRepDurationHours(opt.hours);
                          setRepCustomDuration('');
                        }}
                      >
                        {opt.label.replace(' (Default)', '')}
                      </button>
                    ))}
                  </div>
                  <div className="community-inline-input">
                    <input
                      type="number"
                      min={repCategoryMeta.minDurationHours}
                      max={repCategoryMeta.maxDurationHours}
                      step="0.5"
                      value={repCustomDuration}
                      onChange={(e) => setRepCustomDuration(e.target.value)}
                      placeholder={`Or custom hours (${repCategoryMeta.minDurationHours}–${repCategoryMeta.maxDurationHours}h)`}
                      aria-label="Custom report duration in hours"
                    />
                  </div>
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="rep-title">
                    What is happening?
                  </label>
                  <input
                    id="rep-title"
                    className="community-input"
                    value={repTitle}
                    onChange={(e) => setRepTitle(e.target.value)}
                    placeholder={repCategoryMeta.placeholderTitle}
                    maxLength={100}
                    required
                  />
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="rep-desc">
                    Details (optional)
                  </label>
                  <textarea
                    id="rep-desc"
                    className="community-textarea"
                    value={repDesc}
                    onChange={(e) => setRepDesc(e.target.value)}
                    placeholder="Helpful context for students (alternative path, queue wait, floor number)"
                    rows={2}
                    maxLength={500}
                  />
                </div>

                <div className="community-form__group">
                  <label className="community-form__label">Severity</label>
                  <div className="m3-segmented" role="group" aria-label="Report severity">
                    {(['info', 'warning', 'urgent'] as ReportSeverity[]).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        className={`m3-segmented__item${repSeverity === sev ? ' is-active' : ''}`}
                        onClick={() => setRepSeverity(sev)}
                      >
                        {sev === 'info' ? 'Info' : sev === 'warning' ? 'Heads up' : 'Urgent'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="community-form__group">
                  <div className="community-form__label-row">
                    <label className="community-form__label">Location pin</label>
                    <span className="m3-mono m3-caption">
                      {repCoord
                        ? `${repCoord[1].toFixed(4)}, ${repCoord[0].toFixed(4)}`
                        : 'Uses map centre'}
                    </span>
                  </div>
                  {repTargetName && (
                    <p className="m3-caption">Linked to: {repTargetName}</p>
                  )}
                  <div className="community-loc-actions">
                    <button
                      type="button"
                      className={`m3-btn m3-btn--sm ${communityPickMode ? 'm3-btn--filled' : 'm3-btn--outlined'}`}
                      onClick={() => onTogglePickCoord(!communityPickMode)}
                    >
                      <Icon name="crosshair" size={14} />
                      {communityPickMode ? 'Tap map…' : 'Pick on map'}
                    </button>
                    {userCoord && (
                      <button
                        type="button"
                        className="m3-btn m3-btn--outlined m3-btn--sm"
                        onClick={() => {
                          if (!isWithinUmCampusBounds(userCoord[1], userCoord[0])) {
                            onNotify('Your GPS is currently outside UM campus bounds.');
                            return;
                          }
                          setRepCoord(userCoord);
                          onFocusCoord(userCoord);
                        }}
                      >
                        <Icon name="locate" size={14} />
                        My GPS
                      </button>
                    )}
                  </div>
                  <div className="community-paste-row">
                    <input
                      className="community-input"
                      value={repGmapsInput}
                      onChange={(e) => setRepGmapsInput(e.target.value)}
                      placeholder="Or paste Google Maps link / lat, lng"
                      aria-label="Google Maps link or coordinates for report"
                    />
                    <button
                      type="button"
                      className="m3-btn m3-btn--tonal m3-btn--sm"
                      onClick={handleParseReportGmaps}
                      disabled={!repGmapsInput.trim()}
                    >
                      Pin
                    </button>
                  </div>
                </div>

                {!user && (
                  <p className="community-auth-hint">
                    Anyone can browse live reports. Sign in with Google to post.
                  </p>
                )}

                <button
                  type="submit"
                  className="m3-btn m3-btn--filled"
                  disabled={repSubmitting || repTitle.trim().length < 3}
                >
                  {repSubmitting
                    ? 'Posting…'
                    : user
                      ? 'Post campus report'
                      : 'Sign in with Google & post'}
                </button>
              </form>
            )}

            {filteredReports.length === 0 ? (
              <div className="saved-empty">
                <span className="saved-empty__icon">
                  <Icon name="checkCircle" size={20} />
                </span>
                <p className="m3-title" style={{ fontSize: 14 }}>
                  All clear on campus
                </p>
                <p className="m3-caption">
                  No active reports in this category right now. Spotted a blocked path, shuttle delay, or map fix? Tap Report above.
                </p>
              </div>
            ) : (
              <div className="community-list">
                {filteredReports.map((rep) => {
                  const meta = REPORT_CATEGORIES[rep.category];
                  const canManage = Boolean(user && (user.uid === rep.authorUid || isAdmin));
                  const isFocused = focusReportId === rep.id;
                  return (
                    <div
                      key={rep.id}
                      className={`community-card${isFocused ? ' is-focused' : ''}`}
                    >
                      <button
                        type="button"
                        className="community-card__main"
                        onClick={() => onFocusCoord([rep.lng, rep.lat])}
                      >
                        <div className="community-card__eyebrow">
                          <span className="community-dot" style={{ background: meta.color }} />
                          <span>{meta.shortLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRemainingDuration(rep.expiresAtMs)}</span>
                          {rep.severity === 'urgent' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="community-urgent-text">Urgent</span>
                            </>
                          )}
                        </div>
                        <p className="community-card__title">{rep.title}</p>
                        {rep.description && (
                          <p className="community-card__desc">{rep.description}</p>
                        )}
                        <p className="community-card__meta">
                          {rep.targetPlaceName ? `${rep.targetPlaceName} · ` : ''}
                          {formatAge(rep.createdAtMs)} · by {rep.authorDisplayName}
                        </p>
                      </button>

                      <div className="community-card__actions">
                        <button
                          type="button"
                          className="community-action-btn"
                          onClick={() => void handleVoteReport(rep, 'confirm')}
                          disabled={busyId === `${rep.id}:confirm`}
                          title="Confirm this issue is still active"
                        >
                          <Icon name="check" size={13} />
                          Still there ({rep.confirmCount})
                        </button>
                        <button
                          type="button"
                          className="community-action-btn"
                          onClick={() => void handleVoteReport(rep, 'resolve')}
                          disabled={busyId === `${rep.id}:resolve`}
                          title="Flag that this issue looks resolved"
                        >
                          Cleared ({rep.resolveCount})
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="community-action-btn"
                              onClick={() => void handleResolveReport(rep.id)}
                              disabled={busyId === `${rep.id}:close`}
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              className="m3-icon-btn m3-icon-btn--sm"
                              onClick={() => void handleDeleteReport(rep.id)}
                              disabled={busyId === `${rep.id}:del`}
                              aria-label="Delete report"
                              title="Delete report"
                              style={{ marginLeft: 'auto' }}
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ================= TAB 2: UM PLACES & GOOGLE MAPS IMPORTER ================= */}
        {tab === 'places' && (
          <>
            <div className="community-subtabs" role="tablist" aria-label="Places actions">
              <button
                type="button"
                className={`floor-chip${placesSubMode === 'browse' ? ' is-selected' : ''}`}
                onClick={() => {
                  setPlacesSubMode('browse');
                  onTogglePickCoord(false);
                }}
              >
                Browse ({visiblePlaces.length})
              </button>
              <button
                type="button"
                className={`floor-chip${placesSubMode === 'add' ? ' is-selected' : ''}`}
                onClick={() => setPlacesSubMode('add')}
              >
                + Add Place
              </button>
              <button
                type="button"
                className={`floor-chip${placesSubMode === 'bulk' ? ' is-selected' : ''}`}
                onClick={() => {
                  setPlacesSubMode('bulk');
                  onTogglePickCoord(false);
                }}
              >
                Bulk Import
              </button>
            </div>

            {placesSubMode === 'browse' && (
              <>
                <div className="m3-field m3-field--compact">
                  <Icon name="search" size={15} />
                  <input
                    value={placeSearch}
                    onChange={(e) => setPlaceSearch(e.target.value)}
                    placeholder="Filter cafes, suraus, study spots, printing…"
                    aria-label="Filter UM places"
                  />
                  {placeSearch && (
                    <button
                      type="button"
                      className="m3-icon-btn m3-icon-btn--sm"
                      onClick={() => setPlaceSearch('')}
                      aria-label="Clear place filter"
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </div>

                <div className="community-filter-row m3-hscroll">
                  <button
                    type="button"
                    className={`floor-chip${placeFilter === 'all' ? ' is-selected' : ''}`}
                    onClick={() => setPlaceFilter('all')}
                  >
                    All
                  </button>
                  {PLACE_CATEGORY_LIST.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`floor-chip${placeFilter === cat ? ' is-selected' : ''}`}
                      onClick={() => setPlaceFilter(cat)}
                    >
                      {COMMUNITY_PLACE_CATEGORY_META[cat].label.split(' ')[0]}
                    </button>
                  ))}
                </div>

                <div className="community-list">
                  {visiblePlaces.slice(0, 60).map((place) => {
                    const meta = COMMUNITY_PLACE_CATEGORY_META[place.category] ?? COMMUNITY_PLACE_CATEGORY_META.other;
                    const isUnverified = place.status === 'unverified';
                    const mapsUrl = place.sourceUrl || buildGoogleMapsPlaceUrl([place.lng, place.lat], place.name);
                    return (
                      <div key={place.id} className="community-card">
                        <button
                          type="button"
                          className="community-card__main"
                          onClick={() => onSelectPlace(place)}
                        >
                          <div className="community-card__eyebrow">
                            <span className="community-dot" style={{ background: meta.color }} />
                            <span>{meta.label}</span>
                            <span aria-hidden="true">·</span>
                            <span className={isUnverified ? 'community-unverified-text' : 'community-verified-text'}>
                              {isUnverified ? 'Unverified' : place.isCatalogSeed ? 'UM Catalog' : 'Verified'}
                            </span>
                          </div>
                          <p className="community-card__title">{place.name}</p>
                          {(place.floorNote || place.description) && (
                            <p className="community-card__desc">
                              {[place.floorNote, place.description].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </button>

                        <div className="community-card__actions">
                          <button
                            type="button"
                            className="community-action-btn"
                            onClick={() => onNavigateToCoord([place.lng, place.lat], place.name)}
                          >
                            <Icon name="directions" size={13} />
                            Route
                          </button>
                          <a
                            className="community-action-btn"
                            href={mapsUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Icon name="external" size={12} />
                            Google Maps
                          </a>
                          <a
                            className="community-action-btn"
                            href={buildGoogleStreetViewUrl([place.lng, place.lat])}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Icon name="streetView" size={12} />
                            Street View
                          </a>
                          {!place.isCatalogSeed && (
                            <button
                              type="button"
                              className="community-action-btn"
                              onClick={() => void handleConfirmPlace(place)}
                              disabled={busyId === `${place.id}:confirm`}
                              style={{ marginLeft: 'auto' }}
                              title="Confirm this place exists here"
                            >
                              <Icon name="check" size={12} />
                              {place.confirmCount}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {visiblePlaces.length > 60 && (
                    <p className="m3-caption" style={{ textAlign: 'center', padding: '4px 0' }}>
                      Showing first 60 of {visiblePlaces.length} places — type above to narrow down.
                    </p>
                  )}
                </div>
              </>
            )}

            {placesSubMode === 'add' && (
              <form className="community-form" onSubmit={handleSubmitPlace}>
                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="place-gmaps">
                    Import from Google Maps link or coordinates
                  </label>
                  <input
                    id="place-gmaps"
                    className="community-input"
                    value={placeGmapsInput}
                    onChange={(e) => handleParsePlaceGmaps(e.target.value)}
                    placeholder="Paste google.com/maps/place/... link or 3.1209, 101.6538"
                  />
                  {placeGmapsHint && <p className="m3-caption">{placeGmapsHint}</p>}
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="place-name">
                    Place name
                  </label>
                  <input
                    id="place-name"
                    className="community-input"
                    value={placeName}
                    onChange={(e) => setPlaceName(e.target.value)}
                    placeholder="e.g., KPS Printing Centre, Surau FSKTM, He & She Coffee"
                    maxLength={100}
                    required
                  />
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="place-cat">
                    Category
                  </label>
                  <select
                    id="place-cat"
                    className="community-select"
                    value={placeCategory}
                    onChange={(e) => setPlaceCategory(e.target.value as CommunityPlaceCategory)}
                  >
                    {PLACE_CATEGORY_LIST.map((cat) => (
                      <option key={cat} value={cat}>
                        {COMMUNITY_PLACE_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="place-floor">
                    Floor / landmark note (optional)
                  </label>
                  <input
                    id="place-floor"
                    className="community-input"
                    value={placeFloorNote}
                    onChange={(e) => setPlaceFloorNote(e.target.value)}
                    placeholder="e.g., Level 1 beside main lift"
                    maxLength={80}
                  />
                </div>

                <div className="community-form__group">
                  <label className="community-form__label" htmlFor="place-desc">
                    Short note (optional)
                  </label>
                  <textarea
                    id="place-desc"
                    className="community-textarea"
                    value={placeDesc}
                    onChange={(e) => setPlaceDesc(e.target.value)}
                    placeholder="Opening hours, power sockets, menu highlight, etc."
                    rows={2}
                    maxLength={500}
                  />
                </div>

                <div className="community-form__group">
                  <div className="community-form__label-row">
                    <label className="community-form__label">Pin coordinates</label>
                    <span className="m3-mono m3-caption">
                      {placeCoord
                        ? `${placeCoord[1].toFixed(5)}, ${placeCoord[0].toFixed(5)}`
                        : 'Pick on map or paste link'}
                    </span>
                  </div>
                  <div className="community-loc-actions">
                    <button
                      type="button"
                      className={`m3-btn m3-btn--sm ${communityPickMode ? 'm3-btn--filled' : 'm3-btn--outlined'}`}
                      onClick={() => onTogglePickCoord(!communityPickMode)}
                    >
                      <Icon name="crosshair" size={14} />
                      {communityPickMode ? 'Tap map…' : 'Pick on map'}
                    </button>
                    {userCoord && (
                      <button
                        type="button"
                        className="m3-btn m3-btn--outlined m3-btn--sm"
                        onClick={() => {
                          if (!isWithinUmCampusBounds(userCoord[1], userCoord[0])) {
                            onNotify('Your GPS is outside UM campus bounds.');
                            return;
                          }
                          setPlaceCoord(userCoord);
                          onFocusCoord(userCoord);
                        }}
                      >
                        <Icon name="locate" size={14} />
                        My GPS
                      </button>
                    )}
                  </div>
                </div>

                {isAdmin && (
                  <label className="m3-switch" style={{ padding: '2px 0' }}>
                    <span style={{ fontSize: 12.5 }}>Publish immediately as Verified (Admin)</span>
                    <input
                      type="checkbox"
                      checked={placeAutoVerify}
                      onChange={(e) => setPlaceAutoVerify(e.target.checked)}
                    />
                    <span className="m3-switch__track" />
                  </label>
                )}

                {!isAdmin && (
                  <p className="m3-caption">
                    New community pins appear immediately as <strong>Unverified</strong> until reviewed by an admin.
                  </p>
                )}

                <button
                  type="submit"
                  className="m3-btn m3-btn--filled"
                  disabled={placeSubmitting || placeName.trim().length < 2}
                >
                  {placeSubmitting
                    ? 'Saving…'
                    : user
                      ? 'Add to UM 3D Atlas'
                      : 'Sign in with Google & add'}
                </button>
              </form>
            )}

            {placesSubMode === 'bulk' && (
              <div className="community-form">
                <p className="m3-caption">
                  Paste multiple Google Maps place links (one per line), <code>Name, lat, lng</code> rows, or upload a Google My Maps <strong>.kml</strong>, <strong>.geojson</strong>, or <strong>.csv</strong> export.
                </p>

                <textarea
                  className="community-textarea m3-mono"
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={'https://www.google.com/maps/place/He+%26+She+Coffee/@3.1213,101.6537,17z\nKPS Printing, 3.1204, 101.6542'}
                  aria-label="Paste Google Maps links or CSV coordinates"
                />

                <div className="community-loc-actions">
                  <button
                    type="button"
                    className="m3-btn m3-btn--tonal m3-btn--sm"
                    onClick={handleParseBulkInput}
                  >
                    Preview links
                  </button>
                  <button
                    type="button"
                    className="m3-btn m3-btn--outlined m3-btn--sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="upload" size={14} />
                    Upload KML / GeoJSON / CSV
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".kml,.geojson,.json,.csv,.txt"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleBulkFileUpload(e)}
                  />
                </div>

                {bulkErrors.length > 0 && (
                  <div className="community-warn-box">
                    {bulkErrors.slice(0, 4).map((err, i) => (
                      <p key={i}>{err}</p>
                    ))}
                  </div>
                )}

                {bulkStaged.length > 0 && (
                  <>
                    <div className="community-staged-list">
                      {bulkStaged.map((item, idx) => (
                        <div
                          key={`${item.name}-${idx}`}
                          className={`community-staged-row${!item.inUmBounds ? ' is-disabled' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={item.selected && item.inUmBounds}
                            disabled={!item.inUmBounds}
                            onChange={(e) =>
                              setBulkStaged((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, selected: e.target.checked } : row,
                                ),
                              )
                            }
                            aria-label={`Include ${item.name}`}
                          />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p className="community-staged-row__title">{item.name}</p>
                            <p className="m3-mono m3-caption">
                              {item.lat.toFixed(4)}, {item.lng.toFixed(4)}
                              {!item.inUmBounds ? ' · Outside UM' : ''}
                            </p>
                          </div>
                          <select
                            className="community-select community-select--xs"
                            value={item.category}
                            disabled={!item.inUmBounds}
                            onChange={(e) =>
                              setBulkStaged((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx
                                    ? { ...row, category: e.target.value as CommunityPlaceCategory }
                                    : row,
                                ),
                              )
                            }
                            aria-label={`Category for ${item.name}`}
                          >
                            {PLACE_CATEGORY_LIST.map((cat) => (
                              <option key={cat} value={cat}>
                                {COMMUNITY_PLACE_CATEGORY_META[cat].label.split(' ')[0]}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>

                    {isAdmin && (
                      <label className="m3-switch" style={{ padding: '2px 0' }}>
                        <span style={{ fontSize: 12.5 }}>Auto-verify imported places (Admin)</span>
                        <input
                          type="checkbox"
                          checked={bulkAutoVerify}
                          onChange={(e) => setBulkAutoVerify(e.target.checked)}
                        />
                        <span className="m3-switch__track" />
                      </label>
                    )}

                    <button
                      type="button"
                      className="m3-btn m3-btn--filled"
                      disabled={bulkImporting || selectedBulkCount === 0}
                      onClick={() => void handleCommitBulkImport()}
                    >
                      {bulkImporting
                        ? 'Importing…'
                        : `Import ${selectedBulkCount} place${selectedBulkCount === 1 ? '' : 's'} to UM 3D Atlas`}
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}

        {/* ================= TAB 3: ADMIN MODERATION QUEUE ================= */}
        {tab === 'admin' && isAdmin && (
          <>
            <div className="section" style={{ gap: 8 }}>
              <div className="section__title">
                <span>Pending Unverified Places</span>
                <span className="m3-mono" style={{ fontWeight: 400 }}>
                  {pendingPlaces.length}
                </span>
              </div>
              {pendingPlaces.length === 0 ? (
                <p className="m3-caption">No unverified community places waiting for review.</p>
              ) : (
                pendingPlaces.map((place) => (
                  <div key={place.id} className="community-card">
                    <button
                      type="button"
                      className="community-card__main"
                      onClick={() => onSelectPlace(place)}
                    >
                      <div className="community-card__eyebrow">
                        <span>{COMMUNITY_PLACE_CATEGORY_META[place.category]?.label ?? 'Place'}</span>
                        <span aria-hidden="true">·</span>
                        <span>by {place.authorDisplayName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{place.confirmCount} confirms</span>
                      </div>
                      <p className="community-card__title">{place.name}</p>
                      {(place.floorNote || place.description) && (
                        <p className="community-card__desc">
                          {[place.floorNote, place.description].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </button>
                    <div className="community-card__actions">
                      <button
                        type="button"
                        className="m3-btn m3-btn--filled m3-btn--sm"
                        onClick={() => void handleModeratePlace(place.id, 'verified')}
                        disabled={busyId === `${place.id}:verified`}
                      >
                        <Icon name="check" size={13} />
                        Verify
                      </button>
                      <button
                        type="button"
                        className="m3-btn m3-btn--outlined m3-btn--sm"
                        onClick={() => void handleModeratePlace(place.id, 'rejected')}
                        disabled={busyId === `${place.id}:rejected`}
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        className="m3-icon-btn m3-icon-btn--sm"
                        onClick={() => void handleDeletePlace(place.id)}
                        disabled={busyId === `${place.id}:del`}
                        aria-label="Delete submission"
                        title="Delete permanently"
                        style={{ marginLeft: 'auto' }}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="section" style={{ gap: 8 }}>
              <div className="section__title">
                <span>Active Reports Moderation</span>
                <span className="m3-mono" style={{ fontWeight: 400 }}>
                  {activeReports.length}
                </span>
              </div>
              {activeReports.length === 0 ? (
                <p className="m3-caption">No active campus reports.</p>
              ) : (
                activeReports.map((rep) => (
                  <div key={rep.id} className="community-card">
                    <button
                      type="button"
                      className="community-card__main"
                      onClick={() => onFocusCoord([rep.lng, rep.lat])}
                    >
                      <div className="community-card__eyebrow">
                        <span>{REPORT_CATEGORIES[rep.category].shortLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRemainingDuration(rep.expiresAtMs)}</span>
                        <span aria-hidden="true">·</span>
                        <span>by {rep.authorDisplayName}</span>
                      </div>
                      <p className="community-card__title">{rep.title}</p>
                    </button>
                    <div className="community-card__actions">
                      <button
                        type="button"
                        className="m3-btn m3-btn--tonal m3-btn--sm"
                        onClick={() => void handleResolveReport(rep.id)}
                        disabled={busyId === `${rep.id}:close`}
                      >
                        Mark resolved
                      </button>
                      <button
                        type="button"
                        className="m3-icon-btn m3-icon-btn--sm"
                        onClick={() => void handleDeleteReport(rep.id)}
                        disabled={busyId === `${rep.id}:del`}
                        aria-label="Delete report"
                        title="Delete report"
                        style={{ marginLeft: 'auto' }}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
