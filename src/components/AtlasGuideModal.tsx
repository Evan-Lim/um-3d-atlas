import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { TransitVehicleLogo } from './TransitVehicleLogo';
import type { EnvironmentalOverlayMode } from '../types/community';

export interface GuideAction {
  id: string;
  label: string;
  icon: IconName;
  primary?: boolean;
  peekAfter?: boolean;
}

interface TourStepDef {
  id: string;
  tourKey: string;
  fallbackTourKey?: string;
  shortLabel: string;
  title: string;
  body: string;
  interactHint: string;
  preferredSide: 'right' | 'left' | 'bottom' | 'top';
  showVehiclePreview?: boolean;
  actions: GuideAction[];
}

const TOUR_STEPS: TourStepDef[] = [
  {
    id: 'search',
    tourKey: 'search-bar',
    shortLabel: 'Search',
    title: 'Instant campus search',
    body: 'Find any faculty, room (DK1, BK2), residential college, gate, or LRT/MRT station. Filter chips right below narrow results fast.',
    interactHint: 'Tap the highlighted search bar to try searching.',
    preferredSide: 'bottom',
    actions: [{ id: 'focus-search', label: 'Focus search', icon: 'search', primary: true }],
  },
  {
    id: 'explore',
    tourKey: 'explore',
    shortLabel: 'Explore',
    title: 'Campus zones & Indoor 3D',
    body: 'Browse faculties, colleges, and institutes sorted by campus zone. Select any building with rooms to inspect floors and X-Ray cutaway.',
    interactHint: 'Click Explore here or preview an Indoor 3D building directly.',
    preferredSide: 'right',
    actions: [
      { id: 'inspect-indoor', label: 'Try Indoor 3D', icon: 'door', primary: true },
      { id: 'open-explore', label: 'Open Explore', icon: 'zones' },
    ],
  },
  {
    id: 'view-3d',
    tourKey: 'tool-3d',
    shortLabel: '2D / 3D',
    title: '3D campus & station skyline',
    body: 'Switch between tilted 3D campus extrusions (including LRT/MRT and bus hubs) and a flat top-down 2D view. Right-drag or two-finger drag to orbit.',
    interactHint: 'Click the highlighted 3D/2D button on the toolbar to toggle.',
    preferredSide: 'left',
    actions: [
      { id: 'toggle-3d', label: 'Switch 2D / 3D', icon: 'box', primary: true, peekAfter: true },
      { id: 'reset-campus', label: 'Reset view', icon: 'reset', peekAfter: true },
    ],
  },
  {
    id: 'routes',
    tourKey: 'routes',
    shortLabel: 'Routes',
    title: 'Directions, Scenic & KL Traffic',
    body: 'Plan Walk, Bike, Bus, or Drive routes with multi-stop waypoints, step-free paths, live traffic ETAs, elevation hills, and scenic sights along steps.',
    interactHint: 'Click Routes to open the planner and compare modes.',
    preferredSide: 'right',
    actions: [
      { id: 'open-directions', label: 'Open planner', icon: 'directions', primary: true },
      { id: 'toggle-traffic', label: 'Traffic layer', icon: 'car', peekAfter: true },
    ],
  },
  {
    id: 'draw',
    tourKey: 'tool-draw',
    shortLabel: 'Draw',
    title: 'Draw custom loops & overview',
    body: 'Tap points on the map to sketch walking, cycling, or jogging loops snapped to UM paths, then inspect the elevation curve or run live navigation.',
    interactHint: 'Click the highlighted pen tool to start sketching.',
    preferredSide: 'left',
    actions: [{ id: 'open-draw', label: 'Open Draw tool', icon: 'draw', primary: true }],
  },
  {
    id: 'transit',
    tourKey: 'transit',
    shortLabel: 'Transit',
    title: 'Live Shuttles, RapidKL & Rail',
    body: 'Track color-coded UM Shuttles (A–E), RapidKL T789 (orange) & T815 (indigo), and Kelana Jaya / Kajang trains synced with MYT timetables.',
    interactHint: 'Click Transit to browse lines, interchanges, and live vehicles.',
    preferredSide: 'right',
    showVehiclePreview: true,
    actions: [{ id: 'open-transit', label: 'Open Transit', icon: 'bus', primary: true }],
  },
  {
    id: 'overlays',
    tourKey: 'tool-map-type',
    fallbackTourKey: 'conditions',
    shortLabel: 'Overlays',
    title: 'Weather, Topo, AQI & Satellite',
    body: 'Open Map Type (or tap the live Conditions bar) to switch to Weather rain/heat maps, Topography slopes & contours, Elevation DEM, or US AQI.',
    interactHint: 'Click Map Type here, then tap anywhere on the map to probe.',
    preferredSide: 'left',
    actions: [
      { id: 'env-weather', label: 'Weather', icon: 'cloudRain', primary: true, peekAfter: true },
      { id: 'env-topo', label: 'Topo', icon: 'layers', peekAfter: true },
      { id: 'env-aqi', label: 'AQI', icon: 'wind', peekAfter: true },
      { id: 'env-standard', label: 'Standard', icon: 'mapType', peekAfter: true },
    ],
  },
  {
    id: 'community',
    tourKey: 'community',
    shortLabel: 'Community',
    title: 'Community Hub, Layers & Theme',
    body: 'Post or confirm live shuttle and path reports, add campus spots from Google Maps links, toggle Map Layers, or switch Light/Dark cartography.',
    interactHint: 'Click Community here, or toggle Dark mode from the right dock.',
    preferredSide: 'right',
    actions: [
      { id: 'open-community', label: 'Open Hub', icon: 'community', primary: true },
      { id: 'open-layers', label: 'Layers', icon: 'layers' },
      { id: 'toggle-dark', label: 'Light / Dark', icon: 'moon', peekAfter: true },
    ],
  },
];

interface TargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  cx: number;
  cy: number;
}

interface PopoverGeometry {
  left: number;
  top: number;
  arrowSide: 'left' | 'right' | 'top' | 'bottom' | 'none';
  arrowOffsetPx: number;
}

function findVisibleTarget(tourKey: string, fallbackKey?: string): TargetRect | null {
  const tryFind = (key: string): TargetRect | null => {
    const els = document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`);
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 8 && r.height >= 8) {
        return {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          right: r.right,
          bottom: r.bottom,
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
        };
      }
    }
    return null;
  };
  return tryFind(tourKey) ?? (fallbackKey ? tryFind(fallbackKey) : null);
}

function computePopoverGeometry(
  rect: TargetRect | null,
  preferredSide: TourStepDef['preferredSide'],
  popWidth: number,
  popHeight: number,
): PopoverGeometry {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 12;
  const gap = 14;

  if (!rect) {
    return {
      left: Math.max(pad, Math.round((vw - popWidth) / 2)),
      top: Math.max(pad, Math.round((vh - popHeight) / 2)),
      arrowSide: 'none',
      arrowOffsetPx: 0,
    };
  }

  const clampX = (x: number) => Math.max(pad, Math.min(vw - popWidth - pad, x));
  const clampY = (y: number) => Math.max(pad, Math.min(vh - popHeight - pad, y));

  const tryPlace = (side: 'right' | 'left' | 'bottom' | 'top'): PopoverGeometry | null => {
    if (side === 'right' && rect.right + gap + popWidth + pad <= vw) {
      const top = clampY(rect.cy - Math.min(popHeight * 0.4, 110));
      return {
        left: Math.round(rect.right + gap),
        top: Math.round(top),
        arrowSide: 'left',
        arrowOffsetPx: Math.round(Math.max(18, Math.min(popHeight - 18, rect.cy - top))),
      };
    }
    if (side === 'left' && rect.left - gap - popWidth >= pad) {
      const top = clampY(rect.cy - Math.min(popHeight * 0.45, 120));
      return {
        left: Math.round(rect.left - gap - popWidth),
        top: Math.round(top),
        arrowSide: 'right',
        arrowOffsetPx: Math.round(Math.max(18, Math.min(popHeight - 18, rect.cy - top))),
      };
    }
    if (side === 'bottom' && rect.bottom + gap + popHeight + pad <= vh) {
      const left = clampX(rect.cx - popWidth / 2);
      return {
        left: Math.round(left),
        top: Math.round(rect.bottom + gap),
        arrowSide: 'top',
        arrowOffsetPx: Math.round(Math.max(20, Math.min(popWidth - 20, rect.cx - left))),
      };
    }
    if (side === 'top' && rect.top - gap - popHeight >= pad) {
      const left = clampX(rect.cx - popWidth / 2);
      return {
        left: Math.round(left),
        top: Math.round(rect.top - gap - popHeight),
        arrowSide: 'bottom',
        arrowOffsetPx: Math.round(Math.max(20, Math.min(popWidth - 20, rect.cx - left))),
      };
    }
    return null;
  };

  // On narrow viewports prefer top/bottom before left/right so popover fits cleanly
  const order: ('right' | 'left' | 'bottom' | 'top')[] =
    vw <= 640
      ? [
          rect.cy > vh * 0.5 ? 'top' : 'bottom',
          rect.cy > vh * 0.5 ? 'bottom' : 'top',
          preferredSide === 'left' ? 'left' : 'right',
        ]
      : [preferredSide, 'bottom', 'top', 'left', 'right'];

  for (const s of order) {
    const res = tryPlace(s);
    if (res) return res;
  }

  // Fallback inside viewport, pointing top/bottom toward target
  const placeAbove = rect.cy > vh * 0.55;
  const left = clampX(rect.cx - popWidth / 2);
  const top = placeAbove
    ? Math.max(pad, rect.top - gap - popHeight)
    : Math.min(vh - popHeight - pad, rect.bottom + gap);

  return {
    left: Math.round(left),
    top: Math.round(top),
    arrowSide: placeAbove ? 'bottom' : 'top',
    arrowOffsetPx: Math.round(Math.max(20, Math.min(popWidth - 20, rect.cx - left))),
  };
}

interface AtlasGuideModalProps {
  open: boolean;
  is3D: boolean;
  darkMode: boolean;
  envOverlay: EnvironmentalOverlayMode;
  onExecuteAction: (actionId: string) => void;
  onClose: () => void;
}

export function AtlasGuideModal({
  open,
  is3D,
  darkMode,
  envOverlay,
  onExecuteAction,
  onClose,
}: AtlasGuideModalProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [peeking, setPeeking] = useState(false);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [popGeom, setPopGeom] = useState<PopoverGeometry>({
    left: 24,
    top: 84,
    arrowSide: 'none',
    arrowOffsetPx: 24,
  });

  const currentStep = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0];

  const refreshMeasurement = useCallback(() => {
    if (!open || peeking || typeof window === 'undefined') return;
    const rect = findVisibleTarget(currentStep.tourKey, currentStep.fallbackTourKey);
    setTargetRect(rect);

    const vw = window.innerWidth;
    const popWidth = Math.min(312, Math.max(250, vw - 24));
    const estimatedHeight = currentStep.showVehiclePreview ? 320 : 252;
    setPopGeom(computePopoverGeometry(rect, currentStep.preferredSide, popWidth, estimatedHeight));
  }, [open, peeking, currentStep]);

  useLayoutEffect(() => {
    refreshMeasurement();
  }, [refreshMeasurement]);

  useEffect(() => {
    if (!open || peeking) return;
    const onResize = () => refreshMeasurement();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    const id = window.setTimeout(refreshMeasurement, 60);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      window.clearTimeout(id);
    };
  }, [open, peeking, refreshMeasurement]);

  useEffect(() => {
    if (!open || peeking) return;
    const PANEL_OPENING_KEYS = new Set(['explore', 'routes', 'transit', 'community', 'tool-draw']);
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('.tour-popover')) return;
      if (
        PANEL_OPENING_KEYS.has(currentStep.tourKey) &&
        target.closest(`[data-tour="${currentStep.tourKey}"]`)
      ) {
        window.setTimeout(() => setPeeking(true), 60);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [open, peeking, currentStep.tourKey]);

  useEffect(() => {
    if (!open) {
      setPeeking(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (peeking) setPeeking(false);
        else onClose();
      } else if (!peeking) {
        if (e.key === 'ArrowRight') {
          setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          setStepIdx((i) => Math.max(0, i - 1));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, peeking, onClose]);

  if (!open) return null;

  const handleActionClick = (action: GuideAction) => {
    onExecuteAction(action.id);
    if (action.peekAfter) {
      setPeeking(true);
    } else {
      onClose();
    }
  };

  if (peeking) {
    return (
      <div className="guide-peek-bar m3-panel" role="region" aria-label="Tour minimized">
        <div className="guide-peek-bar__info">
          <span className="guide-peek-bar__step m3-mono">
            {stepIdx + 1}/{TOUR_STEPS.length}
          </span>
          <span className="guide-peek-bar__title">{currentStep.shortLabel}</span>
          <span className="guide-peek-bar__state">
            {is3D ? '3D' : '2D'} · {darkMode ? 'Dark' : 'Light'}
            {envOverlay !== 'none' ? ` · ${envOverlay}` : ''}
          </span>
        </div>
        <div className="guide-peek-bar__actions">
          <button
            type="button"
            className="m3-btn m3-btn--tonal m3-btn--sm"
            onClick={() => setPeeking(false)}
          >
            Back to tour
          </button>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={onClose}
            aria-label="Close guide"
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>
    );
  }

  // Spotlight cutout padding around the real UI control
  const haloPad = 6;
  const cut = targetRect
    ? {
        left: Math.max(0, Math.round(targetRect.left - haloPad)),
        top: Math.max(0, Math.round(targetRect.top - haloPad)),
        right: Math.min(window.innerWidth, Math.round(targetRect.right + haloPad)),
        bottom: Math.min(window.innerHeight, Math.round(targetRect.bottom + haloPad)),
      }
    : null;

  return (
    <div className="tour-overlay" role="dialog" aria-label="Interactive feature tour">
      {/* 4 non-overlapping backdrop panels leave the highlighted live button unobstructed */}
      {cut ? (
        <>
          <div
            className="tour-backdrop"
            style={{ left: 0, top: 0, right: 0, height: cut.top }}
            aria-hidden="true"
          />
          <div
            className="tour-backdrop"
            style={{ left: 0, top: cut.bottom, right: 0, bottom: 0 }}
            aria-hidden="true"
          />
          <div
            className="tour-backdrop"
            style={{ left: 0, top: cut.top, width: cut.left, height: Math.max(0, cut.bottom - cut.top) }}
            aria-hidden="true"
          />
          <div
            className="tour-backdrop"
            style={{
              left: cut.right,
              top: cut.top,
              right: 0,
              height: Math.max(0, cut.bottom - cut.top),
            }}
            aria-hidden="true"
          />
          <div
            className="tour-cutout-ring"
            style={{
              left: cut.left,
              top: cut.top,
              width: Math.max(0, cut.right - cut.left),
              height: Math.max(0, cut.bottom - cut.top),
            }}
            aria-hidden="true"
          />
        </>
      ) : (
        <div className="tour-backdrop tour-backdrop--full" aria-hidden="true" />
      )}

      <div
        className={`tour-popover m3-panel tour-popover--arrow-${popGeom.arrowSide}`}
        style={{
          left: popGeom.left,
          top: popGeom.top,
          width: Math.min(312, Math.max(250, window.innerWidth - 24)),
        }}
      >
        {popGeom.arrowSide !== 'none' && (
          <span
            className={`tour-popover__arrow is-${popGeom.arrowSide}`}
            style={
              popGeom.arrowSide === 'left' || popGeom.arrowSide === 'right'
                ? { top: popGeom.arrowOffsetPx }
                : { left: popGeom.arrowOffsetPx }
            }
            aria-hidden="true"
          />
        )}

        <div className="tour-popover__head">
          <div className="tour-popover__step-dots" aria-label={`Step ${stepIdx + 1} of ${TOUR_STEPS.length}`}>
            <span className="tour-popover__counter m3-mono">
              {stepIdx + 1}/{TOUR_STEPS.length} · {currentStep.shortLabel}
            </span>
          </div>
          <div className="tour-popover__head-btns">
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={() => setPeeking(true)}
              aria-label="Minimize tour"
              title="Minimize tour"
            >
              <Icon name="eye" size={14} />
            </button>
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={onClose}
              aria-label="Close tour"
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        </div>

        <h3 className="tour-popover__title">{currentStep.title}</h3>
        <p className="tour-popover__body">{currentStep.body}</p>
        <p className="tour-popover__hint">{currentStep.interactHint}</p>

        {currentStep.showVehiclePreview && (
          <div className="tour-vehicle-key" aria-label="Vehicle marker key">
            <span className="tour-vehicle-key__item">
              <TransitVehicleLogo kind="rapidkl-rail" color="#e11d48" size={16} />
              <span>LRT KJ</span>
            </span>
            <span className="tour-vehicle-key__item">
              <TransitVehicleLogo kind="rapidkl-rail" color="#059669" size={16} />
              <span>MRT KG</span>
            </span>
            <span className="tour-vehicle-key__item">
              <TransitVehicleLogo kind="rapidkl-feeder" color="#ea580c" size={16} />
              <span>T789</span>
            </span>
            <span className="tour-vehicle-key__item">
              <TransitVehicleLogo kind="rapidkl-feeder" color="#4338ca" size={16} />
              <span>T815</span>
            </span>
            <span className="tour-vehicle-key__item">
              <TransitVehicleLogo kind="um-shuttle" color="#2563eb" size={16} />
              <span>UM A–E</span>
            </span>
          </div>
        )}

        {currentStep.actions.length > 0 && (
          <div className="tour-popover__actions">
            {currentStep.actions.map((act) => (
              <button
                key={act.id}
                type="button"
                className={`m3-btn m3-btn--sm ${act.primary ? 'm3-btn--tonal' : 'm3-btn--outlined'}`}
                onClick={() => handleActionClick(act)}
              >
                <Icon name={act.icon} size={13} />
                <span>{act.label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="tour-popover__foot">
          <button
            type="button"
            className="m3-btn m3-btn--text m3-btn--sm"
            onClick={onClose}
          >
            Skip
          </button>

          <div className="tour-popover__nav">
            <button
              type="button"
              className="m3-btn m3-btn--outlined m3-btn--sm"
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              disabled={stepIdx === 0}
            >
              Back
            </button>
            {stepIdx < TOUR_STEPS.length - 1 ? (
              <button
                type="button"
                className="m3-btn m3-btn--filled m3-btn--sm"
                onClick={() => setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                className="m3-btn m3-btn--filled m3-btn--sm"
                onClick={onClose}
              >
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
