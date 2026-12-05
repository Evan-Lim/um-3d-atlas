import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { TransitVehicleLogo } from './TransitVehicleLogo';
import { scoreFuzzyMatch } from '../utils/fuzzySearch';
import { getUmShuttleServiceStatus } from '../utils/liveTransitTracker';
import type {
  LiveTransitVehicle,
  TransitInterchange,
  TransitRoute,
  TransitServiceKind,
  TransitStop,
} from '../types/map';

interface TransitHubModalProps {
  open: boolean;
  routes: TransitRoute[];
  liveVehicles: LiveTransitVehicle[];
  liveTrackingEnabled: boolean;
  liveGpsCount: number;
  highlightedRouteId: string | null;
  onToggleLiveTracking: (enabled: boolean) => void;
  onHighlightRoute: (routeId: string | null) => void;
  onFocusRouteOnMap: (route: TransitRoute) => void;
  onSelectStop: (stop: TransitStop, route: TransitRoute) => void;
  onNavigateToStop: (stop: TransitStop, route: TransitRoute) => void;
  onFocusVehicle: (vehicle: LiveTransitVehicle) => void;
  onClose: () => void;
}

type ServiceFilter = 'all' | 'um-shuttle' | 'rapidkl-feeder' | 'rapidkl-rail';

function routeServiceKind(route: TransitRoute): TransitServiceKind {
  if (route.service_kind) return route.service_kind;
  const op = route.operator.toLowerCase();
  if (op.includes('rail') || op.includes('lrt') || op.includes('mrt')) return 'rapidkl-rail';
  if (op.includes('rapidkl')) return 'rapidkl-feeder';
  return 'um-shuttle';
}

function findStopInterchange(
  route: TransitRoute,
  stop: TransitStop,
): TransitInterchange | null {
  if (!route.interchanges || route.interchanges.length === 0) return null;
  const refUpper = (stop.ref || '').toUpperCase();
  const nameLower = stop.name.toLowerCase();
  for (const ic of route.interchanges) {
    if (refUpper && refUpper === ic.stopRef.toUpperCase()) return ic;
    if (ic.stopRef === 'KL1440' && nameLower.includes('lrt universiti')) return ic;
    if (ic.stopRef === 'PJ816' && nameLower.includes('phileo damansara')) return ic;
    if (ic.stopRef === 'KJ19' && nameLower.includes('lrt universiti')) return ic;
    if (ic.stopRef === 'KG12' && nameLower.includes('phileo damansara')) return ic;
    if (ic.stopRef === 'KJ15' && nameLower.includes('kl sentral')) return ic;
    if (ic.stopRef === 'KG15' && nameLower.includes('muzium negara')) return ic;
  }
  return null;
}

export function TransitHubModal({
  open,
  routes,
  liveVehicles,
  liveTrackingEnabled,
  liveGpsCount,
  highlightedRouteId,
  onToggleLiveTracking,
  onHighlightRoute,
  onFocusRouteOnMap,
  onSelectStop,
  onNavigateToStop,
  onFocusVehicle,
  onClose,
}: TransitHubModalProps) {
  const [filter, setFilter] = useState<ServiceFilter>('all');
  const [selectedRouteId, setSelectedRouteId] = useState<string>(routes[0]?.id ?? 'UM-AB');
  const [stopQuery, setStopQuery] = useState('');
  const [sheetExpanded, setSheetExpanded] = useState(false);

  const umStatus = useMemo(() => getUmShuttleServiceStatus(), []);

  useEffect(() => {
    if (routes.length > 0 && !routes.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId(routes[0].id);
    }
  }, [routes, selectedRouteId]);

  useEffect(() => {
    if (highlightedRouteId) {
      setSelectedRouteId(highlightedRouteId);
    }
  }, [highlightedRouteId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const counts = useMemo(
    () => ({
      all: routes.length,
      'um-shuttle': routes.filter((r) => routeServiceKind(r) === 'um-shuttle').length,
      'rapidkl-feeder': routes.filter((r) => routeServiceKind(r) === 'rapidkl-feeder').length,
      'rapidkl-rail': routes.filter((r) => routeServiceKind(r) === 'rapidkl-rail').length,
    }),
    [routes],
  );

  const filteredRoutes = useMemo(() => {
    return routes.filter((r) => filter === 'all' || routeServiceKind(r) === filter);
  }, [routes, filter]);

  const activeRoute = useMemo(() => {
    return (
      filteredRoutes.find((r) => r.id === selectedRouteId) ??
      filteredRoutes[0] ??
      routes[0] ??
      null
    );
  }, [filteredRoutes, selectedRouteId, routes]);

  const activeRouteVehicles = useMemo(() => {
    if (!activeRoute || !liveTrackingEnabled) return [];
    return liveVehicles.filter((v) => v.routeId === activeRoute.id);
  }, [activeRoute, liveVehicles, liveTrackingEnabled]);

  const totalRouteKm = useMemo(() => {
    if (!activeRoute) return '0.0';
    const sumM = activeRoute.leg_distances_m.reduce((acc, v) => acc + v, 0);
    return (sumM / 1000).toFixed(1);
  }, [activeRoute]);

  const filteredStops = useMemo(() => {
    if (!activeRoute) return [];
    const q = stopQuery.trim();
    const mapped = activeRoute.stops.map((s, idx) => ({ stop: s, idx }));
    if (!q) return mapped;
    return mapped
      .map((entry) => ({
        ...entry,
        score: scoreFuzzyMatch(q, {
          primary: entry.stop.name,
          code: entry.stop.ref,
        }),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .map(({ stop, idx }) => ({ stop, idx }));
  }, [activeRoute, stopQuery]);

  if (!open) return null;

  const handleSelectLine = (route: TransitRoute) => {
    setSelectedRouteId(route.id);
    onHighlightRoute(route.id);
    onFocusRouteOnMap(route);
  };

  const handleJumpInterchange = (targetRouteId: string) => {
    const target = routes.find((r) => r.id === targetRouteId);
    if (!target) return;
    setFilter('all');
    setStopQuery('');
    setSelectedRouteId(target.id);
    onHighlightRoute(target.id);
    onFocusRouteOnMap(target);
  };

  const activeKind = activeRoute ? routeServiceKind(activeRoute) : 'um-shuttle';

  return (
    <aside
      className={`atlas-drawer atlas-drawer--transit m3-panel${sheetExpanded ? ' is-sheet-expanded' : ''}`}
      role="dialog"
      aria-label="Campus and Corridor Transit Explorer"
    >
      <button
        type="button"
        className="atlas-drawer__drag-bar"
        onClick={() => setSheetExpanded((v) => !v)}
        aria-label={sheetExpanded ? 'Collapse transit drawer' : 'Expand transit drawer'}
      >
        <span className="atlas-drawer__drag-pill" />
      </button>

      <div className="atlas-drawer__head">
        <div style={{ minWidth: 0 }}>
          <h2 className="atlas-drawer__title">Transit & Rail</h2>
          <p className="atlas-drawer__sub">
            UM Shuttles · RapidKL Feeders · LRT & MRT to KL Sentral
          </p>
        </div>

        <div className="atlas-drawer__head-actions">
          <button
            type="button"
            className={`transit-live-toggle${liveTrackingEnabled ? ' is-on' : ''}`}
            onClick={() => onToggleLiveTracking(!liveTrackingEnabled)}
            title={
              liveTrackingEnabled
                ? 'Live bus & train markers visible on map'
                : 'Show live bus & train markers on map'
            }
          >
            <span className="transit-live-toggle__dot" aria-hidden="true" />
            <span>Live</span>
          </button>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={onClose}
            aria-label="Close transit drawer"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>

      <div className="atlas-drawer__tabs m3-hscroll" role="tablist" aria-label="Transit mode filter">
        {(
          [
            { id: 'all', label: 'All', count: counts.all },
            { id: 'um-shuttle', label: 'UM', count: counts['um-shuttle'] },
            { id: 'rapidkl-feeder', label: 'Feeders', count: counts['rapidkl-feeder'] },
            { id: 'rapidkl-rail', label: 'LRT / MRT', count: counts['rapidkl-rail'] },
          ] as const
        ).map((tab) => {
          const selected = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`atlas-tab${selected ? ' is-active' : ''}`}
              onClick={() => setFilter(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="atlas-tab__count m3-mono">{tab.count}</span>
            </button>
          );
        })}
      </div>

      <div className="transit-line-strip m3-hscroll" role="listbox" aria-label="Transit lines">
        {filteredRoutes.map((route) => {
          const isSelected = activeRoute?.id === route.id;
          const kind = routeServiceKind(route);
          return (
            <button
              key={route.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`transit-line-btn${isSelected ? ' is-selected' : ''}`}
              style={
                isSelected
                  ? {
                      borderColor: route.color,
                      background: `${route.color}16`,
                      color: route.color,
                    }
                  : undefined
              }
              onClick={() => handleSelectLine(route)}
              title={route.name}
            >
              <TransitVehicleLogo kind={kind} color={route.color} size={17} />
              <span className="transit-line-btn__code">{route.code}</span>
              {kind === 'rapidkl-rail' && <span className="transit-line-btn__rail">RAIL</span>}
            </button>
          );
        })}
      </div>

      <div className="transit-status-strip">
        <span
          className={`transit-status-strip__dot${umStatus.operating ? ' is-ok' : ' is-paused'}`}
          aria-hidden="true"
        />
        <span className="transit-status-strip__text">
          {activeKind === 'um-shuttle'
            ? `${umStatus.label} · Mon–Fri 07:30–18:30 (Fri break 12:30–14:30)`
            : liveTrackingEnabled
              ? liveGpsCount > 0
                ? `${liveGpsCount} RapidKL GPS live · Rail & UM schedule-synced`
                : 'RapidKL daily 06:00–23:55 · Live GPS & MYT schedule-synced'
              : 'Live map markers paused · Tap Live above to show moving vehicles'}
        </span>
      </div>

      <div className="atlas-drawer__search-row">
        <Icon name="search" size={15} />
        <input
          value={stopQuery}
          onChange={(e) => setStopQuery(e.target.value)}
          placeholder="Filter stops or station code (e.g. KJ15, KK12)"
          aria-label="Filter transit stops"
        />
        {stopQuery && (
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={() => setStopQuery('')}
            aria-label="Clear stop filter"
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>

      {activeRoute && (
        <div className="atlas-drawer__body m3-scroll">
          <div className="transit-icon-key" aria-label="Map vehicle icon examples">
            <span className="transit-icon-key__title">Map icons</span>
            <div className="transit-icon-key__items">
              <span className="transit-icon-key__item">
                <TransitVehicleLogo kind="rapidkl-rail" color="#e11d48" size={16} />
                <TransitVehicleLogo kind="rapidkl-rail" color="#059669" size={16} />
                <span>Rail train</span>
              </span>
              <span className="transit-icon-key__item">
                <TransitVehicleLogo kind="rapidkl-feeder" color="#ea580c" size={16} />
                <span>T789</span>
              </span>
              <span className="transit-icon-key__item">
                <TransitVehicleLogo kind="rapidkl-feeder" color="#4338ca" size={16} />
                <span>T815</span>
              </span>
              <span className="transit-icon-key__item">
                <TransitVehicleLogo kind="um-shuttle" color={activeKind === 'um-shuttle' ? activeRoute.color : '#2563eb'} size={16} />
                <span>UM shuttle (A–E colored)</span>
              </span>
            </div>
          </div>

          <div className="transit-active-head">
            <div className="transit-active-head__top">
              <span
                className="transit-line-tag"
                style={{ background: activeRoute.color }}
              >
                <Icon name={activeKind === 'rapidkl-rail' ? 'train' : 'bus'} size={12} />
                <span>{activeRoute.code}</span>
              </span>
              <span className="transit-active-head__op">{activeRoute.operator}</span>
              <button
                type="button"
                className="transit-inline-btn"
                onClick={() => {
                  if (highlightedRouteId === activeRoute.id) {
                    onHighlightRoute(null);
                  } else {
                    onHighlightRoute(activeRoute.id);
                    onFocusRouteOnMap(activeRoute);
                  }
                }}
              >
                {highlightedRouteId === activeRoute.id ? 'Clear focus' : 'Fit on map'}
              </button>
            </div>

            <div className="transit-active-head__preview">
              <TransitVehicleLogo
                kind={activeKind}
                color={activeRoute.color}
                size={24}
                title={`${activeRoute.code} map symbol`}
              />
              <span className="transit-active-head__preview-text">
                Map marker for <strong>{activeRoute.code}</strong> ·{' '}
                {activeKind === 'rapidkl-rail'
                  ? 'Elongated rail carriage'
                  : activeKind === 'rapidkl-feeder'
                    ? 'RapidKL feeder coach'
                    : 'Color-coded UM shuttle circle'}
              </span>
            </div>

            <h3 className="transit-active-head__name">{activeRoute.name}</h3>

            <div className="transit-active-head__meta">
              <span className="m3-mono">Every ~{activeRoute.headway_min}m</span>
              <span aria-hidden="true">·</span>
              <span className="m3-mono">{totalRouteKm} km</span>
              {activeRoute.fare && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeRoute.fare}</span>
                </>
              )}
            </div>

            <div className="transit-active-head__hours">{activeRoute.hours}</div>
            {activeRoute.schedule_note && (
              <p className="transit-active-head__note">{activeRoute.schedule_note}</p>
            )}
          </div>

          {activeRouteVehicles.length > 0 && (
            <div className="transit-live-list">
              <div className="transit-section-label">
                <span>Active on this line ({activeRouteVehicles.length})</span>
                <span>Tap to track</span>
              </div>
              {activeRouteVehicles.slice(0, 3).map((veh) => (
                <button
                  key={veh.id}
                  type="button"
                  className="transit-live-row"
                  onClick={() => onFocusVehicle(veh)}
                >
                  <TransitVehicleLogo
                    kind={activeKind}
                    color={veh.routeColor}
                    size={22}
                  />
                  <div className="transit-live-row__main">
                    <div className="transit-live-row__title">
                      <strong>{veh.vehicleLabel}</strong>
                      <span className="transit-live-row__mode">
                        {veh.telemetryMode === 'live-gps'
                          ? 'Live GPS'
                          : veh.telemetryMode === 'schedule-live'
                            ? 'Schedule Live'
                            : 'Schedule ETA'}
                      </span>
                    </div>
                    <div className="transit-live-row__sub">
                      Next: {veh.nextStopName} · <span className="m3-mono">~{veh.etaMin} min</span>
                      {veh.speedKmh > 0 ? ` · ${veh.speedKmh} km/h` : ''}
                    </div>
                  </div>
                  <Icon name="locate" size={14} />
                </button>
              ))}
            </div>
          )}

          <div className="transit-schematic-wrap">
            <div className="transit-section-label">
              <span>Stops & Interchanges ({filteredStops.length})</span>
              <span>Synced with 3D map</span>
            </div>

            <div className="transit-schematic">
              {filteredStops.map(({ stop, idx }) => {
                const nextDist = activeRoute.leg_distances_m[idx];
                const isTerminal = idx === 0 || idx === activeRoute.stops.length - 1;
                const interchange = findStopInterchange(activeRoute, stop);
                return (
                  <div key={`${stop.name}-${idx}`} className="transit-node">
                    <div className="transit-node__rail">
                      <span
                        className={`transit-node__dot${isTerminal || interchange ? ' is-major' : ''}`}
                        style={{
                          borderColor: activeRoute.color,
                          background: isTerminal ? activeRoute.color : undefined,
                        }}
                      />
                      {idx < activeRoute.stops.length - 1 && (
                        <span
                          className={`transit-node__line${activeKind === 'rapidkl-rail' ? ' is-rail' : ''}`}
                          style={{ background: activeRoute.color }}
                        />
                      )}
                    </div>

                    <div className="transit-node__body">
                      <div className="transit-node__head">
                        <button
                          type="button"
                          className="transit-node__name-btn"
                          onClick={() => onSelectStop(stop, activeRoute)}
                        >
                          {stop.ref && (
                            <span className="transit-node__ref m3-mono">{stop.ref}</span>
                          )}
                          <span>{stop.name}</span>
                        </button>
                        <button
                          type="button"
                          className="transit-node__go"
                          onClick={() => onNavigateToStop(stop, activeRoute)}
                          title={`Directions to ${stop.name}`}
                          aria-label={`Directions to ${stop.name}`}
                        >
                          <Icon name="directions" size={14} />
                        </button>
                      </div>

                      <div className="transit-node__meta">
                        {typeof nextDist === 'number' && nextDist > 0
                          ? `${nextDist >= 1000 ? `${(nextDist / 1000).toFixed(1)} km` : `${Math.round(nextDist)} m`} to next`
                          : isTerminal
                            ? 'Terminus'
                            : 'Stop'}
                      </div>

                      {interchange && (
                        <button
                          type="button"
                          className="transit-interchange-btn"
                          onClick={() => handleJumpInterchange(interchange.targetRouteId)}
                        >
                          <Icon name="swap" size={12} />
                          <span>{interchange.label}</span>
                          <Icon name="chevronRight" size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredStops.length === 0 && (
                <div className="search-empty">No stops match “{stopQuery}”.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
