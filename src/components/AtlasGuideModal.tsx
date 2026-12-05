import { useEffect, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { TransitVehicleLogo } from './TransitVehicleLogo';
import type { EnvironmentalOverlayMode } from '../types/community';

export interface GuideAction {
  id: string;
  label: string;
  icon: IconName;
  primary?: boolean;
  /** Keep guide minimized/peeking instead of closing if user wants to watch the map change */
  peekAfter?: boolean;
}

interface GuideStepDef {
  id: string;
  tabLabel: string;
  kicker: string;
  title: string;
  summary: string;
  icon: IconName;
  accent: string;
  highlights: { label: string; detail: string }[];
  tip: string;
  showVehiclePreview?: boolean;
  actions: GuideAction[];
}

const GUIDE_STEPS: GuideStepDef[] = [
  {
    id: 'explore-3d',
    tabLabel: '3D Map',
    kicker: 'Step 1 of 8 · Campus & Corridor',
    title: 'Explore UM & KL Sentral in 3D',
    summary:
      'Orbit, tilt, and inspect every Universiti Malaya faculty, residential college, PPUM, UMSC, Wisma R&D, plus 3D rail and bus stations stretching to Mid Valley, Bangsar, and KL Sentral.',
    icon: 'box',
    accent: '#1a73e8',
    highlights: [
      {
        label: '3D Extruded Buildings & Stations',
        detail: 'Tap any building or rail station to open its height, wheelchair access, hours, and instant navigation card.',
      },
      {
        label: 'Google Maps & Street View Links',
        detail: 'Every inspected building or place includes direct Google Maps and Street View launch links.',
      },
      {
        label: 'Quick 2D / 3D & Compass Controls',
        detail: 'Right toolbar toggles 3D tilt, zooms smoothly, centers GPS, and resets map bearing north.',
      },
    ],
    tip: 'Drag with two fingers (or right-drag on desktop) to tilt and orbit the 3D campus skyline.',
    actions: [
      { id: 'toggle-3d', label: 'Toggle 2D / 3D', icon: 'box', primary: true, peekAfter: true },
      { id: 'reset-campus', label: 'Center on UM', icon: 'reset', peekAfter: true },
    ],
  },
  {
    id: 'search-discovery',
    tabLabel: 'Search',
    kicker: 'Step 2 of 8 · Instant Discovery',
    title: 'Smart Search, Categories & Nearby Picks',
    summary:
      'Find any lecture hall, faculty, residential college, campus gate, rapidKL station, or student spot in milliseconds using the top search bar and category filters.',
    icon: 'search',
    accent: '#0f766e',
    highlights: [
      {
        label: 'Buildings, Rooms & Transit Stops',
        detail: 'Search by room code (e.g. DK1, BK2), faculty acronym (FSKTM, FK, UM Central), or station code (KJ15, KG12).',
      },
      {
        label: 'Category Filter Chips',
        detail: 'Narrow results cleanly to Faculties, Colleges, Libraries, Medical, Transit, or Food & Cafes.',
      },
      {
        label: 'Nearby Recommendations',
        detail: 'Empty search displays nearby campus essentials and scenic jogging loops sorted by distance.',
      },
    ],
    tip: 'Click any item in the left Explore drawer to sync the 3D camera straight to that campus zone.',
    actions: [
      { id: 'open-explore', label: 'Open Explore Zones', icon: 'zones', primary: true },
      { id: 'focus-search', label: 'Jump to Search', icon: 'search' },
    ],
  },
  {
    id: 'indoor-xray',
    tabLabel: 'Indoor 3D',
    kicker: 'Step 3 of 8 · Cutaway & Floors',
    title: 'Indoor 3D Rooms & X-Ray Floor Switcher',
    summary:
      'Step inside major campus buildings with floor-by-floor 3D room layouts and X-Ray roof cutaway mode so you can locate specific lecture halls and labs.',
    icon: 'door',
    accent: '#7c3aed',
    highlights: [
      {
        label: 'Floor-by-Floor Selector',
        detail: 'Pick Ground (G), Level 1, Level 2, or All Floors to isolate rooms on your target storey.',
      },
      {
        label: 'X-Ray Cutaway Mode',
        detail: 'Turns the exterior shell translucent so interior 3D rooms glow clearly from above.',
      },
      {
        label: 'Room-Level Navigation',
        detail: 'Tap any indoor hall or lab to route right to that building entrance and floor.',
      },
    ],
    tip: 'Look for the "Indoor 3D" tag on buildings like DTC, FSKTM, Faculty of Engineering, and Perpustakaan Utama.',
    actions: [
      { id: 'inspect-indoor', label: 'Inspect Indoor 3D Example', icon: 'door', primary: true },
      { id: 'open-explore', label: 'Browse All Zones', icon: 'zones' },
    ],
  },
  {
    id: 'routing-traffic',
    tabLabel: 'Directions',
    kicker: 'Step 4 of 8 · Routing & KL Traffic',
    title: 'Walk, Bike, Transit, Scenic & Drive Routing',
    summary:
      'Plan trips across UM paths and Kuala Lumpur roads with multi-stop waypoints, step-free paths, extra green scenic routes, clickable ghost alternatives, and live traffic ETAs.',
    icon: 'directions',
    accent: '#ea580c',
    highlights: [
      {
        label: '4 Modes + Multi-Stop Optimizer',
        detail: 'Compare Walk, Bike, Transit, and Drive times side by side. Add extra stops and auto-optimize order.',
      },
      {
        label: 'Scenic Green & Step-Free Toggles',
        detail: 'Scenic mode adds extra shaded tree-canopy and lakeside alternatives; Step-Free avoids stairs.',
      },
      {
        label: 'Live KL Corridor Traffic',
        detail: 'Color-coded congestion flow along Federal Hwy, Jalan Universiti & Sprint adjusts driving ETAs.',
      },
    ],
    tip: 'Tap faded ghost alternative lines directly on the map or pick route cards to switch paths.',
    actions: [
      { id: 'open-directions', label: 'Open Route Planner', icon: 'directions', primary: true },
      { id: 'toggle-traffic', label: 'Toggle Traffic Layer', icon: 'car', peekAfter: true },
    ],
  },
  {
    id: 'draw-nav',
    tabLabel: 'Draw & Nav',
    kicker: 'Step 5 of 8 · Custom Loops & Live GPS',
    title: 'Draw Routes, Fly-Throughs & Live Turn-by-Turn',
    summary:
      'Sketch your own walking, cycling, or jogging route right on the 3D map, preview every turn with interactive elevation charts, or run live turn-by-turn navigation.',
    icon: 'draw',
    accent: '#0284c7',
    highlights: [
      {
        label: 'Custom Route Sketching',
        detail: 'Tap anywhere to place anchors with Snap-to-Paths, Undo, Reverse, or Close Loop into a jogging circuit.',
      },
      {
        label: 'Route Overview & Elevation Chart',
        detail: 'Scrub along the terrain profile (1× or 3× speed) to inspect hills and steep climbs beforehand.',
      },
      {
        label: 'Live Turn-by-Turn + Share / PNG',
        detail: 'Follow real-time GPS (or simulate step-by-step), auto-reroute off-path, or export PNG cards & share links.',
      },
    ],
    tip: 'Tap "Overview" on any planned or drawn route to preview turns with 3D camera tracking.',
    actions: [
      { id: 'open-draw', label: 'Open Draw Route Tool', icon: 'draw', primary: true },
    ],
  },
  {
    id: 'live-transit',
    tabLabel: 'Transit',
    kicker: 'Step 6 of 8 · Shuttles, RapidKL & Rail',
    title: 'Live UM Shuttles, RapidKL Feeders & Rail',
    summary:
      'Track all 7 color-coded UM free shuttles, RapidKL feeders T789 & T815, plus LRT Kelana Jaya and MRT Kajang trains live along exact OpenStreetMap tracks and roads.',
    icon: 'bus',
    accent: '#d97706',
    highlights: [
      {
        label: 'Color-Coded Fleet Symbols',
        detail: 'UM Shuttles A–E each carry a unique circle color; T789 (orange) & T815 (indigo) use feeder coach badges; LRT/MRT use sleek rail carriages.',
      },
      {
        label: 'Live GPS + MYT Operating Hours',
        detail: 'Syncs with Malaysia open-data RapidKL GPS and follows UM Mon–Fri hours including Friday 12:30–14:30 prayer breaks.',
      },
      {
        label: 'One-Tap Interchange Jumps',
        detail: 'Tap interchanges at LRT Universiti, MRT Phileo Damansara, or KL Sentral to switch lines and inspect stops.',
      },
    ],
    tip: 'Tap any moving vehicle on the map (or in the Transit drawer) to lock onto its next stop and ETA.',
    showVehiclePreview: true,
    actions: [
      { id: 'open-transit', label: 'Open Transit & Rail', icon: 'bus', primary: true },
    ],
  },
  {
    id: 'env-maps',
    tabLabel: 'Weather & Topo',
    kicker: 'Step 7 of 8 · Environmental Maps',
    title: 'Weather, Air Quality, Topography & Elevation',
    summary:
      'Switch basemaps from the bottom-right Map Type button or top Conditions Bar to view live rain & heat islands, US AQI air quality, or slope grades and contours.',
    icon: 'mountain',
    accent: '#059669',
    highlights: [
      {
        label: 'Weather (Rain Radar & Urban Heat)',
        detail: 'Switch sub-views between rain clouds/wind and canopy-cooled vs sun-exposed heat maps across UM.',
      },
      {
        label: 'Topography & Elevation Relief',
        detail: 'View 5m/10m contour lines, named campus ridge peaks, and color-graded hill steepness.',
      },
      {
        label: 'Air Quality + Tap-Anywhere Probe',
        detail: 'Explore 9-station US AQI & PM2.5 readings and tap anywhere on the map to read exact elevation, slope %, or local weather.',
      },
    ],
    tip: 'Tap anywhere on the 3D map while Weather, Topography, or Air Quality is open to drop an instant probe pin.',
    actions: [
      { id: 'env-weather', label: 'Weather Map', icon: 'cloudRain', primary: true, peekAfter: true },
      { id: 'env-topo', label: 'Topography', icon: 'layers', peekAfter: true },
      { id: 'env-aqi', label: 'Air Quality', icon: 'wind', peekAfter: true },
      { id: 'env-standard', label: 'Standard', icon: 'mapType', peekAfter: true },
    ],
  },
  {
    id: 'community-layers',
    tabLabel: 'Community',
    kicker: 'Step 8 of 8 · Reports, Places & Settings',
    title: 'Community Hub, Map Layers, Theme & Saved',
    summary:
      'Report live campus hazards, contribute everyday UM spots from Google Maps links or KML/CSV, customize visible map layers, switch Light/Dark themes, and save favorite stops.',
    icon: 'community',
    accent: '#dc2626',
    highlights: [
      {
        label: 'Live Campus Reports',
        detail: 'Post or confirm shuttle delays, blocked footpaths, road closures, and rain/crowd alerts directly on the map.',
      },
      {
        label: 'Verified Places & Google Maps Import',
        detail: 'Add campus cafes, shortcuts, or ATMs via map tap, Google Maps URL, KML, GeoJSON, or CSV; optionally sign in with Google to sync.',
      },
      {
        label: 'Map Layers, Dark Mode & Saved Places',
        detail: 'Toggle buildings, jogging loops, parks, transit, or traffic in Map Layers; bookmark go-to places in Saved.',
      },
    ],
    tip: 'Use the Light/Dark moon button on the right dock anytime for night-friendly campus cartography.',
    actions: [
      { id: 'open-community', label: 'Open Community', icon: 'community', primary: true },
      { id: 'open-layers', label: 'Map Layers', icon: 'layers' },
      { id: 'open-saved', label: 'Saved Places', icon: 'bookmark' },
      { id: 'toggle-dark', label: 'Light / Dark', icon: 'moon', peekAfter: true },
    ],
  },
];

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
  const [viewMode, setViewMode] = useState<'tour' | 'index'>('tour');
  const [peeking, setPeeking] = useState(false);

  useEffect(() => {
    if (!open) {
      setPeeking(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (peeking) {
          setPeeking(false);
        } else {
          onClose();
        }
      } else if (viewMode === 'tour' && !peeking) {
        if (e.key === 'ArrowRight') {
          setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          setStepIdx((i) => Math.max(0, i - 1));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, peeking, viewMode, onClose]);

  if (!open) return null;

  const currentStep = GUIDE_STEPS[stepIdx] ?? GUIDE_STEPS[0];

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
      <div className="guide-peek-bar m3-panel" role="region" aria-label="Interactive guide minimized">
        <div className="guide-peek-bar__info">
          <span className="guide-peek-bar__step m3-mono">
            {stepIdx + 1}/{GUIDE_STEPS.length}
          </span>
          <span className="guide-peek-bar__title">{currentStep.tabLabel}</span>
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
            Resume guide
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

  return (
    <div
      className="guide-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive UM 3D Atlas Guide"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="guide-modal m3-panel">
        <div className="guide-modal__head">
          <div className="guide-modal__title-wrap">
            <span className="guide-modal__brand-icon" style={{ color: currentStep.accent }}>
              <Icon name="help" size={18} />
            </span>
            <div>
              <h2 className="guide-modal__title">Interactive Atlas Guide</h2>
              <p className="guide-modal__sub">
                Walk through every tool on UM 3D Atlas or try features live
              </p>
            </div>
          </div>

          <div className="guide-modal__head-controls">
            <div className="guide-mode-switch" role="tablist" aria-label="Guide view mode">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'tour'}
                className={`guide-mode-btn${viewMode === 'tour' ? ' is-active' : ''}`}
                onClick={() => setViewMode('tour')}
              >
                Guided tour
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'index'}
                className={`guide-mode-btn${viewMode === 'index' ? ' is-active' : ''}`}
                onClick={() => setViewMode('index')}
              >
                All features
              </button>
            </div>

            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={() => setPeeking(true)}
              aria-label="Minimize guide to view map"
              title="Peek at live map"
            >
              <Icon name="eye" size={16} />
            </button>

            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={onClose}
              aria-label="Close interactive guide"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>

        {viewMode === 'tour' ? (
          <>
            <div className="guide-step-strip" role="tablist" aria-label="Tour chapters">
              {GUIDE_STEPS.map((s, idx) => {
                const active = idx === stepIdx;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`guide-step-tab${active ? ' is-active' : ''}`}
                    style={
                      active
                        ? {
                            borderColor: s.accent,
                            background: `${s.accent}14`,
                            color: s.accent,
                          }
                        : undefined
                    }
                    onClick={() => setStepIdx(idx)}
                  >
                    <span className="guide-step-tab__num m3-mono">{idx + 1}</span>
                    <span>{s.tabLabel}</span>
                  </button>
                );
              })}
            </div>

            <div className="guide-modal__body m3-scroll">
              <div className="guide-hero">
                <div
                  className="guide-hero__icon"
                  style={{
                    background: `${currentStep.accent}16`,
                    color: currentStep.accent,
                  }}
                >
                  <Icon name={currentStep.icon} size={22} />
                </div>
                <div className="guide-hero__text">
                  <div className="guide-hero__kicker" style={{ color: currentStep.accent }}>
                    {currentStep.kicker}
                  </div>
                  <h3 className="guide-hero__title">{currentStep.title}</h3>
                  <p className="guide-hero__summary">{currentStep.summary}</p>
                </div>
              </div>

              {currentStep.showVehiclePreview && (
                <div className="guide-vehicle-showcase" aria-label="Live vehicle symbol legend">
                  <div className="guide-vehicle-showcase__head">
                    Map vehicle markers &amp; distinct route colors
                  </div>
                  <div className="guide-vehicle-showcase__grid">
                    <div className="guide-vehicle-item">
                      <TransitVehicleLogo kind="rapidkl-rail" color="#e11d48" size={20} />
                      <div>
                        <strong>LRT KJ</strong>
                        <span>Rail carriage</span>
                      </div>
                    </div>
                    <div className="guide-vehicle-item">
                      <TransitVehicleLogo kind="rapidkl-rail" color="#059669" size={20} />
                      <div>
                        <strong>MRT KG</strong>
                        <span>Rail carriage</span>
                      </div>
                    </div>
                    <div className="guide-vehicle-item">
                      <TransitVehicleLogo kind="rapidkl-feeder" color="#ea580c" size={20} />
                      <div>
                        <strong>T789</strong>
                        <span>Orange coach</span>
                      </div>
                    </div>
                    <div className="guide-vehicle-item">
                      <TransitVehicleLogo kind="rapidkl-feeder" color="#4338ca" size={20} />
                      <div>
                        <strong>T815</strong>
                        <span>Indigo coach</span>
                      </div>
                    </div>
                  </div>
                  <div className="guide-shuttle-swatches">
                    {[
                      { code: 'A', color: '#2563eb' },
                      { code: 'B', color: '#ca8a04' },
                      { code: 'AB', color: '#9333ea' },
                      { code: 'BA', color: '#db2777' },
                      { code: 'C', color: '#16a34a' },
                      { code: 'D', color: '#0891b2' },
                      { code: 'E', color: '#dc2626' },
                    ].map((sh) => (
                      <span key={sh.code} className="guide-shuttle-swatch">
                        <TransitVehicleLogo kind="um-shuttle" color={sh.color} size={18} />
                        <span className="m3-mono">{sh.code}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="guide-highlights">
                {currentStep.highlights.map((item) => (
                  <div key={item.label} className="guide-highlight-item">
                    <div className="guide-highlight-item__title">{item.label}</div>
                    <div className="guide-highlight-item__detail">{item.detail}</div>
                  </div>
                ))}
              </div>

              <div className="guide-tip">
                <Icon name="compass" size={15} />
                <span>{currentStep.tip}</span>
              </div>

              {currentStep.actions.length > 0 && (
                <div className="guide-try-row">
                  <span className="guide-try-row__label">Try it live</span>
                  <div className="guide-try-row__btns">
                    {currentStep.actions.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        className={`m3-btn m3-btn--sm ${act.primary ? 'm3-btn--filled' : 'm3-btn--tonal'}`}
                        onClick={() => handleActionClick(act)}
                      >
                        <Icon name={act.icon} size={14} />
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="guide-modal__foot">
              <button
                type="button"
                className="m3-btn m3-btn--tonal guide-foot-btn"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                disabled={stepIdx === 0}
              >
                <Icon name="chevronLeft" size={15} />
                <span>Previous</span>
              </button>

              <span className="guide-foot-progress m3-mono">
                {stepIdx + 1} / {GUIDE_STEPS.length}
              </span>

              {stepIdx < GUIDE_STEPS.length - 1 ? (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled guide-foot-btn"
                  onClick={() => setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))}
                >
                  <span>Next</span>
                  <Icon name="chevronRight" size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  className="m3-btn m3-btn--filled guide-foot-btn"
                  onClick={onClose}
                >
                  <Icon name="check" size={15} />
                  <span>Done</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="guide-modal__body guide-index-body m3-scroll">
            <div className="guide-index-grid">
              {GUIDE_STEPS.map((s, idx) => (
                <div key={s.id} className="guide-index-card">
                  <div className="guide-index-card__head">
                    <span
                      className="guide-index-card__icon"
                      style={{ background: `${s.accent}16`, color: s.accent }}
                    >
                      <Icon name={s.icon} size={16} />
                    </span>
                    <div className="guide-index-card__titles">
                      <span className="guide-index-card__num m3-mono">0{idx + 1}</span>
                      <h4>{s.tabLabel}</h4>
                    </div>
                  </div>
                  <p className="guide-index-card__desc">{s.summary}</p>
                  <div className="guide-index-card__foot">
                    <button
                      type="button"
                      className="m3-btn m3-btn--text m3-btn--sm"
                      onClick={() => {
                        setStepIdx(idx);
                        setViewMode('tour');
                      }}
                    >
                      View guide
                    </button>
                    {s.actions[0] && (
                      <button
                        type="button"
                        className="m3-btn m3-btn--tonal m3-btn--sm"
                        onClick={() => handleActionClick(s.actions[0])}
                      >
                        <Icon name={s.actions[0].icon} size={13} />
                        <span>{s.actions[0].label}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
