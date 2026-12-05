import { useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { RouteElevationProfile } from '../types/map';

interface ElevationProfileChartProps {
  profile: RouteElevationProfile;
  selectedStepIndex?: number | null;
  onFocusCoord?: (coord: [number, number]) => void;
}

const CHART_W = 340;
const CHART_H = 92;
const PAD_L = 34;
const PAD_R = 10;
const PAD_T = 14;
const PAD_B = 18;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

function formatDistShort(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function classifyGradeEffort(gradePct: number): { label: string; toneClass: string } {
  if (gradePct >= 4.5) return { label: 'Steep uphill', toneClass: 'is-steep-up' };
  if (gradePct >= 1.8) return { label: 'Gentle climb', toneClass: 'is-up' };
  if (gradePct <= -4.5) return { label: 'Steep descent', toneClass: 'is-steep-down' };
  if (gradePct <= -1.8) return { label: 'Downhill', toneClass: 'is-down' };
  return { label: 'Level', toneClass: 'is-flat' };
}

export function ElevationProfileChart({
  profile,
  onFocusCoord,
}: ElevationProfileChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const geometry = useMemo(() => {
    const { samples, minElevationM, maxElevationM, totalDistanceM } = profile;
    const spanElev = Math.max(8, maxElevationM - minElevationM);
    const yMin = Math.floor(minElevationM - spanElev * 0.14);
    const yMax = Math.ceil(maxElevationM + spanElev * 0.18);
    const ySpan = Math.max(1, yMax - yMin);
    const safeDist = Math.max(1, totalDistanceM);

    const xOf = (distM: number) => PAD_L + (distM / safeDist) * PLOT_W;
    const yOf = (elevM: number) => PAD_T + PLOT_H - ((elevM - yMin) / ySpan) * PLOT_H;

    const pts = samples.map((s) => ({
      ...s,
      x: xOf(s.distanceM),
      y: yOf(s.elevationM),
    }));

    const linePath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      pts.length > 1
        ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(PAD_T + PLOT_H).toFixed(1)} L${pts[0].x.toFixed(1)},${(PAD_T + PLOT_H).toFixed(1)} Z`
        : '';

    let peakIdx = 0;
    let maxUpGrade = 0;
    const steepClimbs: string[] = [];
    const steepDescents: string[] = [];
    for (let i = 0; i < pts.length; i += 1) {
      if (pts[i].elevationM > pts[peakIdx].elevationM) peakIdx = i;
      if (pts[i].gradePct > maxUpGrade) maxUpGrade = pts[i].gradePct;
      if (i === 0) continue;
      const prev = pts[i - 1];
      const cur = pts[i];
      const segDist = Math.max(1, cur.distanceM - prev.distanceM);
      const segGrade = ((cur.elevationM - prev.elevationM) / segDist) * 100;
      const segD = `M${prev.x.toFixed(1)},${prev.y.toFixed(1)} L${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
      if (segGrade >= 4.5) steepClimbs.push(segD);
      else if (segGrade <= -4.5) steepDescents.push(segD);
    }

    const waypoints = profile.waypointOffsets.map((wp) => ({
      ...wp,
      x: xOf(wp.distanceM),
      y: yOf(wp.elevationM),
    }));

    return {
      pts,
      peakIdx,
      peakPoint: pts[peakIdx] ?? null,
      maxUpGrade: Number(maxUpGrade.toFixed(1)),
      linePath,
      areaPath,
      steepClimbs,
      steepDescents,
      waypoints,
      yMinLine: yOf(minElevationM),
      yMaxLine: yOf(maxElevationM),
    };
  }, [profile]);

  const activePoint = activeIdx !== null ? geometry.pts[activeIdx] ?? null : null;
  const activeEffort = activePoint ? classifyGradeEffort(activePoint.gradePct) : null;

  const updatePointer = (clientX: number, focusMap: boolean) => {
    const svg = svgRef.current;
    if (!svg || geometry.pts.length < 2) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * CHART_W;
    const frac = Math.max(0, Math.min(1, (svgX - PAD_L) / PLOT_W));
    const idx = Math.round(frac * (geometry.pts.length - 1));
    setActiveIdx(idx);
    if (focusMap && onFocusCoord && geometry.pts[idx]) {
      onFocusCoord(geometry.pts[idx].coord);
    }
  };

  const netSign = profile.netChangeM > 0 ? '+' : profile.netChangeM < 0 ? '−' : '';

  return (
    <div className="elev-card" aria-label="Route elevation profile">
      <div className="elev-card__head">
        <span className="elev-card__label">
          <Icon name="mountain" size={13} />
          <span>Elevation profile</span>
        </span>
        <span className="elev-card__totals m3-mono">
          <span className="elev-card__gain">+{profile.totalGainM} m</span>
          <span aria-hidden="true"> · </span>
          <span className="elev-card__drop">−{profile.totalDropM} m</span>
          <span aria-hidden="true"> · </span>
          <span>Net {netSign}{Math.abs(Math.round(profile.netChangeM))} m</span>
        </span>
      </div>

      <div className="elev-card__stats-bar m3-mono">
        <span>
          Start {Math.round(profile.startElevationM)}m → End {Math.round(profile.endElevationM)}m
        </span>
        {geometry.maxUpGrade >= 2 && (
          <span>Max climb {geometry.maxUpGrade.toFixed(0)}%</span>
        )}
        {geometry.peakPoint && (
          <button
            type="button"
            className="elev-peak-btn"
            onClick={() => {
              setActiveIdx(geometry.peakIdx);
              onFocusCoord?.(geometry.peakPoint!.coord);
            }}
            title={`Jump 3D camera to highest point (${Math.round(profile.maxElevationM)} m)`}
          >
            Peak {Math.round(profile.maxElevationM)} m
          </button>
        )}
      </div>

      <svg
        ref={svgRef}
        className="elev-chart"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="img"
        aria-label={`Elevation from ${Math.round(profile.startElevationM)} to ${Math.round(profile.endElevationM)} metres, total gain ${profile.totalGainM} metres, drop ${profile.totalDropM} metres`}
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          setScrubbing(true);
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          updatePointer(e.clientX, true);
        }}
        onPointerMove={(e) => updatePointer(e.clientX, scrubbing)}
        onPointerUp={() => setScrubbing(false)}
        onPointerCancel={() => setScrubbing(false)}
        onPointerLeave={() => {
          if (!scrubbing) setActiveIdx(null);
        }}
      >
        <defs>
          <linearGradient id="umElevAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        <line
          x1={PAD_L}
          x2={CHART_W - PAD_R}
          y1={geometry.yMaxLine}
          y2={geometry.yMaxLine}
          className="elev-chart__grid"
        />
        <line
          x1={PAD_L}
          x2={CHART_W - PAD_R}
          y1={geometry.yMinLine}
          y2={geometry.yMinLine}
          className="elev-chart__grid"
        />

        <text x={PAD_L - 5} y={geometry.yMaxLine + 3} textAnchor="end" className="elev-chart__axis">
          {Math.round(profile.maxElevationM)}m
        </text>
        <text x={PAD_L - 5} y={geometry.yMinLine + 3} textAnchor="end" className="elev-chart__axis">
          {Math.round(profile.minElevationM)}m
        </text>

        <text x={PAD_L} y={CHART_H - 3} textAnchor="start" className="elev-chart__axis">
          0 m
        </text>
        <text x={PAD_L + PLOT_W / 2} y={CHART_H - 3} textAnchor="middle" className="elev-chart__axis">
          {formatDistShort(profile.totalDistanceM / 2)}
        </text>
        <text x={CHART_W - PAD_R} y={CHART_H - 3} textAnchor="end" className="elev-chart__axis">
          {formatDistShort(profile.totalDistanceM)}
        </text>

        {geometry.areaPath && <path d={geometry.areaPath} fill="url(#umElevAreaGrad)" />}
        {geometry.linePath && <path d={geometry.linePath} className="elev-chart__line" />}

        {geometry.steepClimbs.map((d, idx) => (
          <path key={`c-${idx}`} d={d} className="elev-chart__steep-up" />
        ))}
        {geometry.steepDescents.map((d, idx) => (
          <path key={`d-${idx}`} d={d} className="elev-chart__steep-down" />
        ))}

        {/* Start & End elevation anchors */}
        {geometry.pts.length >= 2 && (
          <>
            <circle cx={geometry.pts[0].x} cy={geometry.pts[0].y} r={3} className="elev-chart__end-dot" />
            <circle
              cx={geometry.pts[geometry.pts.length - 1].x}
              cy={geometry.pts[geometry.pts.length - 1].y}
              r={3}
              className="elev-chart__end-dot is-dest"
            />
          </>
        )}

        {/* Peak pin on curve */}
        {geometry.peakPoint && (
          <circle
            cx={geometry.peakPoint.x}
            cy={geometry.peakPoint.y}
            r={3.2}
            className="elev-chart__peak-dot"
          />
        )}

        {geometry.waypoints.map((wp) => (
          <g key={`wp-${wp.index}`}>
            <line
              x1={wp.x}
              x2={wp.x}
              y1={wp.y}
              y2={PAD_T + PLOT_H}
              className="elev-chart__wp-line"
            />
            <circle cx={wp.x} cy={wp.y} r={3.2} className="elev-chart__wp-dot" />
          </g>
        ))}

        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              x2={activePoint.x}
              y1={PAD_T}
              y2={PAD_T + PLOT_H}
              className="elev-chart__cursor"
            />
            <circle cx={activePoint.x} cy={activePoint.y} r={4.2} className="elev-chart__cursor-dot" />
          </g>
        )}
      </svg>

      <div className="elev-card__foot">
        {activePoint && activeEffort ? (
          <div className="elev-card__scrub-row">
            <span className="m3-mono">
              {formatDistShort(activePoint.distanceM)} · {activePoint.elevationM.toFixed(1)} m ·{' '}
              {activePoint.gradePct >= 0 ? '+' : ''}
              {activePoint.gradePct.toFixed(1)}% ({activeEffort.label})
            </span>
            {onFocusCoord && (
              <button
                type="button"
                className="elev-peak-btn"
                onClick={() => onFocusCoord(activePoint.coord)}
              >
                Locate on 3D map
              </button>
            )}
          </div>
        ) : (
          <span>
            {profile.steepClimbCount > 0 || profile.steepDescentCount > 0
              ? [
                  profile.steepClimbCount > 0
                    ? `${profile.steepClimbCount} steep climb${profile.steepClimbCount > 1 ? 's' : ''}`
                    : null,
                  profile.steepDescentCount > 0
                    ? `${profile.steepDescentCount} steep descent${profile.steepDescentCount > 1 ? 's' : ''}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Gentle campus terrain'}
            {' · '}
            Drag curve to inspect hills on map
          </span>
        )}
      </div>
    </div>
  );
}
