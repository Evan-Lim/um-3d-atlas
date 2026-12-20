import { computeBikeMetrics, computeWalkMetrics } from './atlasUtils';
import {
  embedCanvasLsbWatermark,
  getAtlasIdentity,
  injectPngTextChunks,
} from './atlasProvenance';
import {
  savePngViaAndroidBridge,
  saveTextViaAndroidBridge,
} from './androidBridge';
import type {
  ComputedRoute,
  RouteElevationProfile,
  RouteExportStyle,
  RouteOnlyBg,
  RouteStep,
  RouteWaypoint,
} from '../types/map';

export type ExportTurnKind =
  | 'start'
  | 'left'
  | 'right'
  | 'slight-left'
  | 'slight-right'
  | 'uturn'
  | 'straight'
  | 'bus'
  | 'steps'
  | 'waypoint'
  | 'arrive';

export interface ExportTurnItem {
  index: number;
  kind: ExportTurnKind;
  instruction: string;
  detail: string;
  distanceM: number;
  cumDistanceM: number;
  coord: [number, number];
  routeCode?: string;
  routeColor?: string;
}

export interface RoutePngRenderOptions {
  route: ComputedRoute;
  elevationProfile: RouteElevationProfile | null;
  routeName: string;
  exportStyle: RouteExportStyle;
  routeOnlyBg: RouteOnlyBg;
  darkMode: boolean;
  showRoadGrid?: boolean;
  includeTurns?: boolean;
  roadFeatures?: GeoJSON.FeatureCollection | null;
  mapCanvas?: HTMLCanvasElement | null;
  waypoints?: RouteWaypoint[];
}

function formatDist(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatStepDist(meters: number): string {
  if (meters <= 0) return '';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function modeTitle(mode: ComputedRoute['mode']): string {
  if (mode === 'bike') return 'Cycling';
  if (mode === 'bus') return 'Transit & Walk';
  if (mode === 'drive') return 'Driving';
  return 'Walking';
}

function segmentColor(
  kind: ComputedRoute['segments'][number]['kind'],
  customColor?: string,
): string {
  if (kind === 'bus') return customColor || '#1a73e8';
  if (kind === 'shortcut') return '#137333';
  if (kind === 'steps') return '#d97706';
  return '#1a73e8';
}

export function classifyStepTurnKind(
  step: RouteStep,
  idx: number,
  totalSteps: number,
): ExportTurnKind {
  if (step.kind === 'bus') return 'bus';
  if (step.kind === 'steps') return 'steps';
  if (step.kind === 'waypoint') return 'waypoint';
  const text = step.instruction.trim();
  if (/^(arrive\b|reach\b|end of\b)/i.test(text) || (idx === totalSteps - 1 && step.kind === 'indoor')) {
    return 'arrive';
  }
  if (/\bu-?turn\b/i.test(text)) return 'uturn';
  if (/\b(?:slight|keep|bear)\s+left\b/i.test(text)) return 'slight-left';
  if (/\b(?:slight|keep|bear)\s+right\b/i.test(text)) return 'slight-right';
  if (/\b(?:turn|sharp)\s+left\b/i.test(text) || /^left\b/i.test(text)) return 'left';
  if (/\b(?:turn|sharp)\s+right\b/i.test(text) || /^right\b/i.test(text)) return 'right';
  if (idx === 0) return 'start';
  return 'straight';
}

/**
 * Extracts clean, numbered turns/steps from either a Directions route or a Custom Drawn route.
 */
export function buildExportableTurns(route: ComputedRoute | null): ExportTurnItem[] {
  if (!route || route.steps.length === 0) return [];
  let cum = 0;
  const items: ExportTurnItem[] = [];
  for (let i = 0; i < route.steps.length; i += 1) {
    const step = route.steps[i];
    const kind = classifyStepTurnKind(step, i, route.steps.length);
    const dist = Math.max(0, Math.round(step.distanceM || 0));
    const item: ExportTurnItem = {
      index: i + 1,
      kind,
      instruction: step.instruction,
      detail: step.detail || '',
      distanceM: dist,
      cumDistanceM: cum,
      coord: step.coord,
      routeCode: step.routeCode,
      routeColor: step.routeColor,
    };
    items.push(item);
    cum += dist;
  }
  return items;
}

/**
 * Selects the most readable subset of turns when a route has > `maxRows` steps,
 * prioritizing actual turns, transit transfers, stairs, waypoints, start, and arrival.
 */
export function selectTurnsForPngCard(
  turns: ExportTurnItem[],
  maxRows = 13,
): { rows: ExportTurnItem[]; omittedCount: number } {
  if (turns.length <= maxRows) {
    return { rows: turns, omittedCount: 0 };
  }
  const priorityScore = (t: ExportTurnItem): number => {
    if (t.kind === 'start' || t.kind === 'arrive') return 100;
    if (t.kind === 'bus' || t.kind === 'waypoint') return 90;
    if (t.kind === 'left' || t.kind === 'right' || t.kind === 'uturn') return 80;
    if (t.kind === 'steps') return 70;
    if (t.kind === 'slight-left' || t.kind === 'slight-right') return 60;
    return 10 + Math.min(40, Math.round(t.distanceM / 30));
  };

  const indexed = turns.map((t, pos) => ({ t, pos, score: priorityScore(t) }));
  indexed.sort((a, b) => b.score - a.score || a.pos - b.pos);
  const keptPos = new Set(indexed.slice(0, maxRows).map((x) => x.pos));
  const rows = turns.filter((_, pos) => keptPos.has(pos));
  return { rows, omittedCount: Math.max(0, turns.length - rows.length) };
}

/**
 * Formats a clean plain-text turn-by-turn itinerary for clipboard copy or .txt download.
 */
export function formatRouteTurnsText(
  route: ComputedRoute,
  routeName: string,
  elevationProfile?: RouteElevationProfile | null,
): string {
  const title =
    routeName.trim() || `${route.originLabel || 'Start'} → ${route.destLabel || 'Destination'}`;
  const mins = Math.max(1, Math.round(route.estimatedMinutes));
  const dist = formatDist(route.totalDistanceM);
  const elev = elevationProfile
    ? ` · +${elevationProfile.totalGainM}m / -${elevationProfile.totalDropM}m`
    : '';
  const header = `${title} (${modeTitle(route.mode)} · ${dist} · ~${mins} min${elev})`;
  const turns = buildExportableTurns(route);
  if (turns.length === 0) return header;

  const lines = [header, ''];
  for (const t of turns) {
    const distPart = t.distanceM > 0 ? ` (${formatStepDist(t.distanceM)})` : '';
    const detailPart =
      t.detail && !t.instruction.toLowerCase().includes(t.detail.toLowerCase())
        ? ` — ${t.detail}`
        : '';
    lines.push(`${t.index}. ${t.instruction}${distPart}${detailPart}`);
  }
  return lines.join('\n');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  bg: string,
  fg: string,
  ring: string,
  radius = 15,
) {
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = ring;
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.font = `600 ${Math.round(radius * 0.92)}px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 0.5);
}

function drawTurnGlyph(
  ctx: CanvasRenderingContext2D,
  kind: ExportTurnKind,
  cx: number,
  cy: number,
  color: string,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'left') {
    ctx.beginPath();
    ctx.moveTo(cx + 4, cy + 6);
    ctx.lineTo(cx + 4, cy - 1);
    ctx.quadraticCurveTo(cx + 4, cy - 4, cx + 1, cy - 4);
    ctx.lineTo(cx - 5, cy - 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 2, cy - 7);
    ctx.lineTo(cx - 6, cy - 4);
    ctx.lineTo(cx - 2, cy - 1);
    ctx.stroke();
  } else if (kind === 'right') {
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy + 6);
    ctx.lineTo(cx - 4, cy - 1);
    ctx.quadraticCurveTo(cx - 4, cy - 4, cx - 1, cy - 4);
    ctx.lineTo(cx + 5, cy - 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 2, cy - 7);
    ctx.lineTo(cx + 6, cy - 4);
    ctx.lineTo(cx + 2, cy - 1);
    ctx.stroke();
  } else if (kind === 'slight-left') {
    ctx.beginPath();
    ctx.moveTo(cx + 3, cy + 6);
    ctx.lineTo(cx + 3, cy + 1);
    ctx.lineTo(cx - 4, cy - 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy - 1);
    ctx.lineTo(cx - 4.5, cy - 5.5);
    ctx.lineTo(cx, cy - 5);
    ctx.stroke();
  } else if (kind === 'slight-right') {
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy + 6);
    ctx.lineTo(cx - 3, cy + 1);
    ctx.lineTo(cx + 4, cy - 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx + 4.5, cy - 5.5);
    ctx.lineTo(cx + 4, cy - 1);
    ctx.stroke();
  } else if (kind === 'uturn') {
    ctx.beginPath();
    ctx.moveTo(cx + 4, cy + 6);
    ctx.lineTo(cx + 4, cy - 2);
    ctx.arc(cx, cy - 2, 4, 0, Math.PI, true);
    ctx.lineTo(cx - 4, cy + 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy + 1);
    ctx.lineTo(cx - 4, cy + 5);
    ctx.lineTo(cx - 1, cy + 1);
    ctx.stroke();
  } else if (kind === 'steps') {
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 5);
    ctx.lineTo(cx - 2, cy + 5);
    ctx.lineTo(cx - 2, cy + 1);
    ctx.lineTo(cx + 2, cy + 1);
    ctx.lineTo(cx + 2, cy - 3);
    ctx.lineTo(cx + 6, cy - 3);
    ctx.stroke();
  } else if (kind === 'bus') {
    ctx.strokeRect(cx - 5, cy - 5.5, 10, 9.5);
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy);
    ctx.lineTo(cx + 5, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - 2.6, cy + 5.5, 1.1, 0, Math.PI * 2);
    ctx.arc(cx + 2.6, cy + 5.5, 1.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'arrive') {
    ctx.beginPath();
    ctx.arc(cx, cy - 1.5, 4.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 1.5, 1.7, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'waypoint') {
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // start or straight arrow up
    ctx.beginPath();
    ctx.moveTo(cx, cy + 6);
    ctx.lineTo(cx, cy - 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy - 1.5);
    ctx.lineTo(cx, cy - 6);
    ctx.lineTo(cx + 4, cy - 1.5);
    ctx.stroke();
  }
  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const test = current ? `${current} ${words[i]}` : words[i];
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else if (!current) {
      let clipped = words[i];
      while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
        clipped = clipped.slice(0, -1);
      }
      lines.push(`${clipped}…`);
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        // Clip ellipsis onto last line
        let last = lines[lines.length - 1];
        while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[lines.length - 1] = `${last}…`;
        return lines;
      }
      current = words[i];
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawMiniElevationSparkline(
  ctx: CanvasRenderingContext2D,
  profile: RouteElevationProfile,
  x: number,
  y: number,
  w: number,
  h: number,
  strokeColor: string,
  fillTop: string,
  fillBottom: string,
) {
  const samples = profile.samples;
  if (samples.length < 2) return;
  const maxD = Math.max(1, profile.totalDistanceM);
  const minE = profile.minElevationM - 2;
  const spanE = Math.max(8, profile.maxElevationM + 2 - minE);

  const pts = samples.map((s) => ({
    px: x + (s.distanceM / maxD) * w,
    py: y + h - ((s.elevationM - minE) / spanE) * h,
  }));

  const grad = ctx.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, fillTop);
  grad.addColorStop(1, fillBottom);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].px, y + h);
  for (const p of pts) ctx.lineTo(p.px, p.py);
  ctx.lineTo(pts[pts.length - 1].px, y + h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(pts[0].px, pts[0].py);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].px, pts[i].py);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

interface ProjectionFrame {
  cosLat: number;
  minX: number;
  minY: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  drawH: number;
  project: (coord: [number, number]) => [number, number];
}

function buildRouteProjection(
  coords: [number, number][],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): ProjectionFrame {
  let sumLat = 0;
  for (const [, lat] of coords) sumLat += lat;
  const cosLat = Math.cos(((sumLat / Math.max(1, coords.length)) * Math.PI) / 180);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [lng, lat] of coords) {
    const px = lng * cosLat;
    const py = lat;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  const spanX = Math.max(1e-5, maxX - minX);
  const spanY = Math.max(1e-5, maxY - minY);
  const scale = Math.min(boxW / spanX, boxH / spanY);
  const drawW = spanX * scale;
  const drawH = spanY * scale;
  const offsetX = boxX + (boxW - drawW) / 2;
  const offsetY = boxY + (boxH - drawH) / 2;

  return {
    cosLat,
    minX,
    minY,
    scale,
    offsetX,
    offsetY,
    drawH,
    project: ([lng, lat]: [number, number]): [number, number] => [
      offsetX + (lng * cosLat - minX) * scale,
      offsetY + drawH - (lat - minY) * scale,
    ],
  };
}

function drawFadedRoadGrid(
  targetCtx: CanvasRenderingContext2D,
  proj: ProjectionFrame,
  roadFeatures: GeoJSON.FeatureCollection,
  areaW: number,
  areaH: number,
  darkPalette: boolean,
  isTransparent: boolean,
) {
  if (typeof document === 'undefined' || !roadFeatures.features.length) return;
  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.round(areaW));
  off.height = Math.max(1, Math.round(areaH));
  const octx = off.getContext('2d');
  if (!octx) return;

  // Compute geographic bounds matching the entire (0..areaW, 0..areaH) canvas
  const invLngMin = (proj.minX + (0 - proj.offsetX) / proj.scale) / proj.cosLat - 0.002;
  const invLngMax = (proj.minX + (areaW - proj.offsetX) / proj.scale) / proj.cosLat + 0.002;
  const invLatMax = proj.minY + (proj.drawH - (0 - proj.offsetY)) / proj.scale + 0.002;
  const invLatMin = proj.minY + (proj.drawH - (areaH - proj.offsetY)) / proj.scale - 0.002;

  const drawPass = (wantKind: 'path' | 'road') => {
    octx.beginPath();
    for (let i = 0; i < roadFeatures.features.length; i += 1) {
      const feat = roadFeatures.features[i];
      if (!feat.geometry || feat.geometry.type !== 'LineString') continue;
      const props = (feat.properties ?? {}) as Record<string, unknown>;
      const kind = String(props.kind || 'road');
      const isRoad = kind === 'road';
      if (wantKind === 'road' && !isRoad) continue;
      if (wantKind === 'path' && isRoad) continue;

      const line = feat.geometry.coordinates as [number, number][];
      if (line.length < 2) continue;

      let touchesBox = false;
      for (let j = 0; j < line.length; j += 1) {
        const [lng, lat] = line[j];
        if (lng >= invLngMin && lng <= invLngMax && lat >= invLatMin && lat <= invLatMax) {
          touchesBox = true;
          break;
        }
      }
      if (!touchesBox) continue;

      const p0 = proj.project(line[0]);
      octx.moveTo(p0[0], p0[1]);
      for (let j = 1; j < line.length; j += 1) {
        const p = proj.project(line[j]);
        octx.lineTo(p[0], p[1]);
      }
    }

    octx.lineCap = 'round';
    octx.lineJoin = 'round';
    if (wantKind === 'path') {
      octx.lineWidth = 1.05;
      octx.strokeStyle = isTransparent
        ? 'rgba(148, 163, 184, 0.24)'
        : darkPalette
          ? 'rgba(148, 163, 184, 0.16)'
          : 'rgba(100, 116, 139, 0.18)';
    } else {
      octx.lineWidth = 2.0;
      octx.strokeStyle = isTransparent
        ? 'rgba(148, 163, 184, 0.36)'
        : darkPalette
          ? 'rgba(148, 163, 184, 0.28)'
          : 'rgba(71, 85, 105, 0.26)';
    }
    octx.stroke();
  };

  drawPass('path');
  drawPass('road');

  // Elliptical vignette fade so outer roads softly dissolve instead of cutting off hard
  octx.save();
  octx.globalCompositeOperation = 'destination-in';
  const cx = areaW * 0.5;
  const cy = areaH * 0.5;
  const maxR = Math.max(areaW, areaH) * 0.52;
  const mask = octx.createRadialGradient(cx, cy, maxR * 0.18, cx, cy, maxR);
  mask.addColorStop(0, 'rgba(0, 0, 0, 1)');
  mask.addColorStop(0.62, 'rgba(0, 0, 0, 0.68)');
  mask.addColorStop(0.88, 'rgba(0, 0, 0, 0.16)');
  mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
  octx.fillStyle = mask;
  octx.fillRect(0, 0, areaW, areaH);
  octx.restore();

  targetCtx.drawImage(off, 0, 0);
}

/**
 * Renders a high-resolution route export PNG onto `canvas`.
 * Supports:
 *  - `whole-map`: Captures the live MapLibre WebGL 3D campus map + crisp route summary overlay.
 *  - `route-only`: Renders ONLY the clean route silhouette + markers + stats strip
 *                  on either a true alpha-transparent canvas or a themed Light/Dark card,
 *                  with an optional faded campus road grid outline behind it.
 *  - `includeTurns`: Appends a crisp "Turns to take" maneuver itinerary sidebar.
 */
export function renderRouteCardToCanvas(
  canvas: HTMLCanvasElement,
  opts: RoutePngRenderOptions,
): void {
  const {
    route,
    elevationProfile,
    routeName,
    exportStyle,
    routeOnlyBg,
    darkMode,
    showRoadGrid = false,
    includeTurns = false,
    roadFeatures = null,
    mapCanvas,
    waypoints = route.waypoints ?? [],
  } = opts;

  const W = includeTurns ? 1480 : 1200;
  const H = 920;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, W, H);

  const isDarkPalette =
    exportStyle === 'whole-map'
      ? darkMode
      : routeOnlyBg === 'dark' || (routeOnlyBg === 'transparent' && darkMode);
  const isTransparent = exportStyle === 'route-only' && routeOnlyBg === 'transparent';

  const titleText =
    routeName.trim() || `${route.originLabel || 'Start'} → ${route.destLabel || 'Destination'}`;

  const walkMetrics = computeWalkMetrics(route);
  const bikeMetrics = computeBikeMetrics(route);
  const stepsCountEst = walkMetrics.stepsEstimate;
  const activeKcal = route.mode === 'bike' ? bikeMetrics.kcalEstimate : walkMetrics.kcalEstimate;

  const allTurns = buildExportableTurns(route);
  const maneuverCount = Math.max(
    1,
    allTurns.filter((t) => t.kind !== 'arrive').length,
  );

  const turnsPanelW = includeTurns ? 364 : 0;
  const turnsPanelGap = includeTurns ? 16 : 0;
  const mapAreaW = includeTurns ? W - turnsPanelW - turnsPanelGap - 28 : W;
  const footerH = 212;
  const visualH = H - footerH;

  if (exportStyle === 'whole-map') {
    ctx.fillStyle = isDarkPalette ? '#1b2029' : '#f1f3f4';
    ctx.fillRect(0, 0, W, H);

    // Draw live WebGL map snapshot cropped cleanly (cover fit) into the map area (or full W behind sidebar card)
    const snapW = includeTurns ? mapAreaW + 12 : W;
    let capturedMap = false;
    if (mapCanvas && mapCanvas.width > 0 && mapCanvas.height > 0) {
      try {
        const srcAspect = mapCanvas.width / mapCanvas.height;
        const dstAspect = snapW / H;
        let sx = 0;
        let sy = 0;
        let sw = mapCanvas.width;
        let sh = mapCanvas.height;
        if (srcAspect > dstAspect) {
          sw = mapCanvas.height * dstAspect;
          sx = (mapCanvas.width - sw) / 2;
        } else {
          sh = mapCanvas.width / dstAspect;
          sy = (mapCanvas.height - sh) / 2;
        }
        ctx.drawImage(mapCanvas, sx, sy, sw, sh, 0, 0, snapW, H);
        capturedMap = true;
      } catch {
        capturedMap = false;
      }
    }

    if (!capturedMap) {
      drawNormalizedRouteSilhouette(
        ctx,
        route,
        waypoints,
        72,
        58,
        snapW - 144,
        visualH - 96,
        isDarkPalette,
        false,
        true,
        roadFeatures,
        includeTurns ? allTurns : null,
      );
    }

    // Soft side fade when Turns sidebar sits beside Whole Map
    if (includeTurns) {
      ctx.fillStyle = isDarkPalette ? '#161b22' : '#f4f6f8';
      ctx.fillRect(mapAreaW, 0, W - mapAreaW, H);
      const edgeFade = ctx.createLinearGradient(mapAreaW - 28, 0, mapAreaW + 2, 0);
      edgeFade.addColorStop(0, isDarkPalette ? 'rgba(22, 27, 34, 0)' : 'rgba(244, 246, 248, 0)');
      edgeFade.addColorStop(1, isDarkPalette ? '#161b22' : '#f4f6f8');
      ctx.fillStyle = edgeFade;
      ctx.fillRect(mapAreaW - 28, 0, 30, H);
    }

    // Bottom contrast gradient scrim over map
    const scrim = ctx.createLinearGradient(0, visualH - 90, 0, H);
    scrim.addColorStop(0, 'rgba(15, 23, 42, 0)');
    scrim.addColorStop(0.35, isDarkPalette ? 'rgba(17, 21, 28, 0.72)' : 'rgba(15, 23, 42, 0.22)');
    scrim.addColorStop(1, isDarkPalette ? 'rgba(17, 21, 28, 0.92)' : 'rgba(15, 23, 42, 0.42)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, visualH - 90, mapAreaW, footerH + 90);
  } else {
    // Route-only mode: Transparent OR Solid Light/Dark Card
    if (!isTransparent) {
      ctx.fillStyle = routeOnlyBg === 'dark' ? '#161b22' : '#ffffff';
      drawRoundedRect(ctx, 0, 0, W, H, 32);
      ctx.fill();

      ctx.strokeStyle = routeOnlyBg === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)';
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, 1, 1, W - 2, H - 2, 31);
      ctx.stroke();
    }

    drawNormalizedRouteSilhouette(
      ctx,
      route,
      waypoints,
      78,
      58,
      mapAreaW - 156,
      visualH - 86,
      isDarkPalette,
      isTransparent,
      showRoadGrid,
      roadFeatures,
      includeTurns ? allTurns : null,
      mapAreaW,
      visualH,
    );
  }

  // Stats Footer Card
  const padX = 32;
  const cardY = H - footerH + 14;
  const cardW = mapAreaW - padX * 2;
  const cardH = footerH - 42;

  ctx.save();
  if (isTransparent) {
    drawRoundedRect(ctx, padX, cardY, cardW, cardH, 24);
    ctx.fillStyle = 'rgba(18, 22, 30, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    ctx.shadowColor = isDarkPalette ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.14)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    drawRoundedRect(ctx, padX, cardY, cardW, cardH, 24);
    ctx.fillStyle = isDarkPalette ? 'rgba(28, 33, 42, 0.95)' : 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    ctx.restore();
    ctx.save();
    drawRoundedRect(ctx, padX, cardY, cardW, cardH, 24);
    ctx.strokeStyle = isDarkPalette ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.09)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();

  const textPrimary = isTransparent || isDarkPalette ? '#f8fafc' : '#181c22';
  const textMuted = isTransparent || isDarkPalette ? '#a5b0c2' : '#5f6368';
  const accentColor = isTransparent || isDarkPalette ? '#8ab4f8' : '#1a73e8';

  const innerX = padX + 26;
  const innerRight = padX + cardW - 26;
  const titleY = cardY + 38;

  ctx.fillStyle = textPrimary;
  ctx.font = '600 25px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const maxTitleW = Math.max(220, cardW - 310);
  let clippedTitle = titleText;
  while (clippedTitle.length > 4 && ctx.measureText(clippedTitle).width > maxTitleW) {
    clippedTitle = `${clippedTitle.slice(0, -2)}…`;
  }
  ctx.fillText(clippedTitle, innerX, titleY);

  const atlasId = getAtlasIdentity();
  ctx.fillStyle = textMuted;
  ctx.font = '500 13.5px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'right';
  const stopsLabel = waypoints.length > 0 ? ` · ${waypoints.length} stop${waypoints.length > 1 ? 's' : ''}` : '';
  ctx.fillText(`${modeTitle(route.mode)}${stopsLabel}  ·  ${atlasId.byline}`, innerRight, titleY);

  ctx.beginPath();
  ctx.moveTo(innerX, cardY + 64);
  ctx.lineTo(innerRight, cardY + 64);
  ctx.strokeStyle = isTransparent || isDarkPalette ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const hasSparkline = Boolean(elevationProfile && elevationProfile.samples.length >= 2);
  const sparkW = hasSparkline ? (includeTurns ? 175 : 200) : 0;
  const metricsW = innerRight - innerX - (hasSparkline ? sparkW + 24 : 0);

  const metrics: { label: string; value: string; accent?: boolean }[] = [
    { label: 'DISTANCE', value: formatDist(route.totalDistanceM), accent: true },
    { label: 'EST. TIME', value: `${Math.max(1, Math.round(route.estimatedMinutes))} min` },
    {
      label: 'ELEVATION',
      value: elevationProfile
        ? `+${elevationProfile.totalGainM}m / −${elevationProfile.totalDropM}m`
        : '—',
    },
    {
      label: route.mode === 'walk' || route.mode === 'bus' ? 'EST. STEPS' : 'ACTIVE BURN',
      value:
        route.mode === 'walk' || route.mode === 'bus'
          ? `~${stepsCountEst.toLocaleString()}`
          : `${activeKcal} kcal`,
    },
    {
      label: 'TURNS',
      value: `${maneuverCount} leg${maneuverCount > 1 ? 's' : ''}`,
    },
  ];

  const colW = metricsW / metrics.length;
  const valY = cardY + 104;
  const lblY = cardY + 136;

  for (let i = 0; i < metrics.length; i += 1) {
    const m = metrics[i];
    const cx = innerX + i * colW;
    ctx.textAlign = 'left';
    ctx.fillStyle = m.accent ? accentColor : textPrimary;
    ctx.font = `600 ${includeTurns ? 20 : 22}px "JetBrains Mono", "Roboto Mono", ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(m.value, cx, valY);

    ctx.fillStyle = textMuted;
    ctx.font = '500 11px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(m.label, cx, lblY);
  }

  if (hasSparkline && elevationProfile) {
    const sx = innerRight - sparkW;
    const sy = cardY + 78;
    const sh = 52;
    drawMiniElevationSparkline(
      ctx,
      elevationProfile,
      sx,
      sy,
      sparkW,
      sh,
      accentColor,
      isTransparent || isDarkPalette ? 'rgba(138, 180, 248, 0.32)' : 'rgba(26, 115, 232, 0.24)',
      'rgba(26, 115, 232, 0.0)',
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = textMuted;
    ctx.font = '500 10.5px "JetBrains Mono", "Roboto Mono", ui-monospace, monospace';
    ctx.fillText(
      `${Math.round(elevationProfile.minElevationM)}m – ${Math.round(elevationProfile.maxElevationM)}m ASL`,
      innerRight,
      lblY,
    );
  }

  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = isTransparent || isDarkPalette ? 'rgba(165, 176, 194, 0.52)' : 'rgba(95, 99, 104, 0.56)';
  ctx.font = '500 10.5px "JetBrains Mono", "Roboto Mono", ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(atlasId.host, innerRight, cardY + cardH - 10);
  ctx.restore();

  // Right-hand "Turns to take" itinerary card when enabled
  if (includeTurns) {
    const tx = mapAreaW + turnsPanelGap;
    const ty = 26;
    const tw = turnsPanelW;
    const th = H - 54;

    ctx.save();
    if (isTransparent) {
      drawRoundedRect(ctx, tx, ty, tw, th, 24);
      ctx.fillStyle = 'rgba(18, 22, 30, 0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      ctx.shadowColor = isDarkPalette ? 'rgba(0,0,0,0.34)' : 'rgba(15,23,42,0.10)';
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 6;
      drawRoundedRect(ctx, tx, ty, tw, th, 24);
      ctx.fillStyle = isDarkPalette ? 'rgba(28, 33, 42, 0.96)' : 'rgba(255, 255, 255, 0.97)';
      ctx.fill();
      ctx.restore();
      ctx.save();
      drawRoundedRect(ctx, tx, ty, tw, th, 24);
      ctx.strokeStyle = isDarkPalette ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.09)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();

    const tPadX = tx + 22;
    const tRight = tx + tw - 22;

    ctx.fillStyle = textPrimary;
    ctx.font = '600 18px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Turns to take', tPadX, ty + 32);

    ctx.fillStyle = textMuted;
    ctx.font = '500 12px "JetBrains Mono", "Roboto Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${allTurns.length} step${allTurns.length === 1 ? '' : 's'}`, tRight, ty + 32);

    ctx.beginPath();
    ctx.moveTo(tPadX, ty + 54);
    ctx.lineTo(tRight, ty + 54);
    ctx.strokeStyle = isTransparent || isDarkPalette ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const { rows, omittedCount } = selectTurnsForPngCard(allTurns, 13);
    const listTop = ty + 66;
    const listBottom = ty + th - (omittedCount > 0 ? 38 : 18);
    const rowGap = Math.min(58, Math.max(44, Math.floor((listBottom - listTop) / Math.max(1, rows.length))));

    for (let i = 0; i < rows.length; i += 1) {
      const turn = rows[i];
      const ry = listTop + i * rowGap;
      const badgeCx = tPadX + 14;
      const badgeCy = ry + 18;

      const isArrive = turn.kind === 'arrive';
      const isBus = turn.kind === 'bus';
      const badgeBg = isArrive
        ? 'rgba(217, 48, 37, 0.16)'
        : isBus
          ? 'rgba(26, 115, 232, 0.16)'
          : isTransparent || isDarkPalette
            ? 'rgba(255, 255, 255, 0.08)'
            : 'rgba(15, 23, 42, 0.06)';
      const badgeStroke = isArrive ? '#d93025' : isBus ? (turn.routeColor || accentColor) : accentColor;

      drawRoundedRect(ctx, tPadX, ry + 4, 28, 28, 9);
      ctx.fillStyle = badgeBg;
      ctx.fill();
      drawTurnGlyph(ctx, turn.kind, badgeCx, badgeCy, badgeStroke);

      // Step number micro tag right next to text
      const textX = tPadX + 38;
      const distText = turn.distanceM > 0 ? formatStepDist(turn.distanceM) : '';
      ctx.font = '500 11.5px "JetBrains Mono", "Roboto Mono", ui-monospace, monospace';
      const distW = distText ? ctx.measureText(distText).width + 10 : 0;
      const instrMaxW = tRight - textX - distW;

      ctx.fillStyle = textPrimary;
      ctx.font = '500 13px "Plus Jakarta Sans", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const lines = wrapTextLines(ctx, `${turn.index}. ${turn.instruction}`, instrMaxW, 2);

      if (lines.length === 1) {
        ctx.fillText(lines[0], textX, ry + 18);
      } else {
        ctx.fillText(lines[0], textX, ry + 11);
        ctx.fillText(lines[1], textX, ry + 26);
      }

      if (distText) {
        ctx.fillStyle = textMuted;
        ctx.font = '500 11.5px "JetBrains Mono", "Roboto Mono", ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(distText, tRight, ry + 18);
      }

      if (i < rows.length - 1) {
        ctx.beginPath();
        ctx.moveTo(textX, ry + rowGap - 3);
        ctx.lineTo(tRight, ry + rowGap - 3);
        ctx.strokeStyle = isTransparent || isDarkPalette ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.055)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (omittedCount > 0) {
      ctx.fillStyle = textMuted;
      ctx.font = '500 11.5px "Plus Jakarta Sans", Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        `+ ${omittedCount} straight continuation step${omittedCount > 1 ? 's' : ''} (use Copy turns for full list)`,
        tx + tw / 2,
        ty + th - 20,
      );
    }
  }

  embedCanvasLsbWatermark(ctx, {
    x: padX + 20,
    y: cardY + 8,
    width: cardW - 40,
    height: cardH - 16,
  });
}

function drawNormalizedRouteSilhouette(
  ctx: CanvasRenderingContext2D,
  route: ComputedRoute,
  waypoints: RouteWaypoint[],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  darkMode: boolean,
  isTransparent: boolean,
  showRoadGrid = false,
  roadFeatures: GeoJSON.FeatureCollection | null = null,
  turns: ExportTurnItem[] | null = null,
  fullAreaW = boxX * 2 + boxW,
  fullAreaH = boxY * 2 + boxH,
) {
  const coords = route.coordinates;
  if (coords.length < 2) return;

  const proj = buildRouteProjection(coords, boxX, boxY, boxW, boxH);
  const { project } = proj;

  // Optional faded campus & corridor road grid behind isolated route
  if (showRoadGrid && roadFeatures) {
    drawFadedRoadGrid(ctx, proj, roadFeatures, fullAreaW, fullAreaH, darkMode, isTransparent);
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft outer halo
  ctx.beginPath();
  const firstPt = project(coords[0]);
  ctx.moveTo(firstPt[0], firstPt[1]);
  for (let i = 1; i < coords.length; i += 1) {
    const pt = project(coords[i]);
    ctx.lineTo(pt[0], pt[1]);
  }
  ctx.strokeStyle = isTransparent
    ? 'rgba(26, 115, 232, 0.34)'
    : darkMode
      ? 'rgba(138, 180, 248, 0.25)'
      : 'rgba(26, 115, 232, 0.2)';
  ctx.lineWidth = 24;
  ctx.stroke();

  ctx.strokeStyle = isTransparent ? '#ffffff' : darkMode ? '#0f131a' : '#ffffff';
  ctx.lineWidth = 15;
  ctx.stroke();

  // Colored route segments
  for (const seg of route.segments) {
    if (seg.coordinates.length < 2) continue;
    ctx.beginPath();
    const s0 = project(seg.coordinates[0]);
    ctx.moveTo(s0[0], s0[1]);
    for (let i = 1; i < seg.coordinates.length; i += 1) {
      const sp = project(seg.coordinates[i]);
      ctx.lineTo(sp[0], sp[1]);
    }
    ctx.strokeStyle = segmentColor(seg.kind, seg.color);
    ctx.lineWidth = 9;
    ctx.stroke();
  }

  // Directional flow chevrons along route
  let accumPx = 0;
  const spacingPx = 88;
  for (let i = 1; i < coords.length; i += 1) {
    const a = project(coords[i - 1]);
    const b = project(coords[i]);
    const segPx = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (segPx < 1) continue;
    accumPx += segPx;
    if (accumPx >= spacingPx) {
      accumPx = 0;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-4, -4.2);
      ctx.lineTo(3.2, 0);
      ctx.lineTo(-4, 4.2);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();

  const startPt = project(coords[0]);
  const endPt = project(coords[coords.length - 1]);

  // Subtle numbered turn callouts along route bends when "Turns to take" is included
  if (turns && turns.length > 2) {
    const placed: [number, number][] = [startPt, endPt];
    for (const wp of waypoints) placed.push(project(wp.coord));
    for (const t of turns) {
      if (t.kind === 'start' || t.kind === 'arrive' || t.kind === 'waypoint') continue;
      if (t.kind === 'straight') continue;
      const pt = project(t.coord);
      const tooClose = placed.some(([px, py]) => Math.hypot(px - pt[0], py - pt[1]) < 28);
      if (tooClose) continue;
      placed.push(pt);
      drawPin(
        ctx,
        pt[0],
        pt[1],
        String(t.index),
        darkMode ? '#1e293b' : '#ffffff',
        darkMode ? '#f8fafc' : '#1e293b',
        '#1a73e8',
        11,
      );
    }
  }

  for (const wp of waypoints) {
    const wpPt = project(wp.coord);
    drawPin(ctx, wpPt[0], wpPt[1], String(wp.index), '#ffffff', '#1a73e8', '#1a73e8', 14);
  }
  drawPin(ctx, startPt[0], startPt[1], 'A', '#1a73e8', '#ffffff', '#ffffff', 17);
  drawPin(ctx, endPt[0], endPt[1], 'B', '#d93025', '#ffffff', '#ffffff', 17);
}

async function canvasToTaggedPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const rawBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!rawBlob) return null;
  try {
    const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
    const taggedBytes = injectPngTextChunks(rawBytes);
    const copy = new Uint8Array(taggedBytes.byteLength);
    copy.set(taggedBytes);
    return new Blob([copy.buffer], { type: 'image/png' });
  } catch {
    return rawBlob;
  }
}

export async function copyCanvasPng(canvas: HTMLCanvasElement): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return false;
  }
  const blob = await canvasToTaggedPngBlob(canvas);
  if (!blob) return false;
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

export async function downloadCanvasPng(
  canvas: HTMLCanvasElement,
  filename: string,
): Promise<boolean> {
  const blob = await canvasToTaggedPngBlob(canvas);
  if (!blob) return false;
  if (await savePngViaAndroidBridge(blob, filename)) {
    return true;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function downloadTurnsTextFile(text: string, filename: string): void {
  if (saveTextViaAndroidBridge(text, filename)) {
    return;
  }
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
