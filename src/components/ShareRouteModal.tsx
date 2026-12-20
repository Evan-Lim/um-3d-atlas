import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import {
  buildExportableTurns,
  copyCanvasPng,
  downloadCanvasPng,
  downloadTurnsTextFile,
  formatRouteTurnsText,
  renderRouteCardToCanvas,
} from '../utils/routeImageExport';
import { slugifyRouteFilename } from '../utils/routeTools';
import { copyTextViaAndroidBridge } from '../utils/androidBridge';
import type {
  ComputedRoute,
  RouteElevationProfile,
  RouteExportStyle,
  RouteOnlyBg,
  RouteWaypoint,
} from '../types/map';

interface ShareRouteModalProps {
  open: boolean;
  route: ComputedRoute | null;
  routeSource: 'directions' | 'custom';
  elevationProfile: RouteElevationProfile | null;
  waypoints: RouteWaypoint[];
  routeName: string;
  shareUrl: string;
  darkMode: boolean;
  roadFeatures?: GeoJSON.FeatureCollection | null;
  getMapCanvas: () => HTMLCanvasElement | null;
  onChangeRouteName: (name: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

function formatMetaDist(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatModeLabel(mode: ComputedRoute['mode']): string {
  if (mode === 'bike') return 'Cycling';
  if (mode === 'bus') return 'Transit & Walk';
  if (mode === 'drive') return 'Driving';
  return 'Walking';
}

export function ShareRouteModal({
  open,
  route,
  routeSource,
  elevationProfile,
  waypoints,
  routeName,
  shareUrl,
  darkMode,
  roadFeatures = null,
  getMapCanvas,
  onChangeRouteName,
  onNotify,
  onClose,
}: ShareRouteModalProps) {
  const [exportStyle, setExportStyle] = useState<RouteExportStyle>('whole-map');
  const [routeOnlyBg, setRouteOnlyBg] = useState<RouteOnlyBg>('transparent');
  const [showRoadGrid, setShowRoadGrid] = useState(true);
  const [includeTurns, setIncludeTurns] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPng, setCopiedPng] = useState(false);
  const [copiedTurns, setCopiedTurns] = useState(false);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const turns = useMemo(() => buildExportableTurns(route), [route]);

  const drawPreview = useCallback(() => {
    if (!open || !route || !canvasRef.current) return;
    renderRouteCardToCanvas(canvasRef.current, {
      route,
      elevationProfile,
      routeName,
      exportStyle,
      routeOnlyBg,
      darkMode,
      showRoadGrid,
      includeTurns,
      roadFeatures,
      mapCanvas: exportStyle === 'whole-map' ? getMapCanvas() : null,
      waypoints,
    });
  }, [
    open,
    route,
    elevationProfile,
    routeName,
    exportStyle,
    routeOnlyBg,
    darkMode,
    showRoadGrid,
    includeTurns,
    roadFeatures,
    waypoints,
    getMapCanvas,
  ]);

  useEffect(() => {
    if (!open || !route) return;
    drawPreview();
    const raf = window.requestAnimationFrame(() => drawPreview());
    return () => window.cancelAnimationFrame(raf);
  }, [open, route, drawPreview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !route) return null;

  const baseName = routeName.trim() || `${route.originLabel}-to-${route.destLabel}`;

  const handleCopyLink = async () => {
    try {
      if (shareUrl.startsWith(window.location.origin)) {
        window.history.replaceState(null, '', shareUrl);
      }
      if (!copyTextViaAndroidBridge('UM 3D Atlas Route Link', shareUrl)) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setCopiedLink(true);
      onNotify('Route link copied to clipboard');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onNotify('Link ready — select and copy from the field');
    }
  };

  const handleCopyTurns = async () => {
    const text = formatRouteTurnsText(route, routeName, elevationProfile);
    try {
      if (!copyTextViaAndroidBridge('UM 3D Atlas Turns', text)) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedTurns(true);
      onNotify('Turns to take copied to clipboard');
      window.setTimeout(() => setCopiedTurns(false), 2000);
    } catch {
      const pngName = slugifyRouteFilename(baseName).replace(/\.png$/i, '-turns.txt');
      downloadTurnsTextFile(text, pngName);
      onNotify(`Downloaded ${pngName}`);
    }
  };

  const handleDownloadTurns = () => {
    const text = formatRouteTurnsText(route, routeName, elevationProfile);
    const filename = slugifyRouteFilename(baseName).replace(/\.png$/i, '-turns.txt');
    downloadTurnsTextFile(text, filename);
    onNotify(`Downloaded ${filename}`);
  };

  const handleCopyPng = async () => {
    if (!canvasRef.current || busy) return;
    setBusy(true);
    try {
      drawPreview();
      const ok = await copyCanvasPng(canvasRef.current);
      if (ok) {
        setCopiedPng(true);
        onNotify('Route PNG copied to clipboard');
        window.setTimeout(() => setCopiedPng(false), 2200);
      } else {
        const filename = slugifyRouteFilename(baseName);
        await downloadCanvasPng(canvasRef.current, filename);
        onNotify('Clipboard image copy unavailable here — downloaded PNG instead');
      }
    } catch {
      onNotify('Could not copy PNG to clipboard — try Download PNG');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!canvasRef.current || busy) return;
    setBusy(true);
    try {
      drawPreview();
      const filename = slugifyRouteFilename(baseName);
      await downloadCanvasPng(canvasRef.current, filename);
      onNotify(`Downloaded ${filename}`);
    } finally {
      setBusy(false);
    }
  };

  const sourceLabel = routeSource === 'custom' ? 'Custom Route' : 'Directions';
  const modeLabel = formatModeLabel(route.mode);
  const etaMins = Math.max(1, Math.round(route.estimatedMinutes));

  return (
    <div
      className="directory-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Export and share route"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="directory share-modal">
        <div className="share-modal__head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2 className="m3-title" style={{ fontSize: 18 }}>
              Export &amp; Share Route
            </h2>
            <p className="share-modal__meta">
              <span>{sourceLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{modeLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="m3-mono">{formatMetaDist(route.totalDistanceM)}</span>
              <span aria-hidden="true">·</span>
              <span className="m3-mono">{etaMins} min</span>
              {turns.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="m3-mono">{turns.length} steps</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={onClose}
            aria-label="Close export dialog"
          >
            <Icon name="close" size={17} />
          </button>
        </div>

        <div className="share-modal__body m3-scroll">
          <div className="share-top-grid">
            <div className="share-field">
              <label className="share-field__label" htmlFor="share-route-name">
                Route name
              </label>
              <input
                id="share-route-name"
                type="text"
                className="share-name-input"
                value={routeName}
                maxLength={64}
                onChange={(e) => onChangeRouteName(e.target.value)}
                placeholder={`${route.originLabel} → ${route.destLabel}`}
              />
            </div>

            <div className="share-field">
              <label className="share-field__label" htmlFor="share-route-url">
                Share link
              </label>
              <div className="share-url-row">
                <input
                  id="share-route-url"
                  type="text"
                  readOnly
                  className="share-url-input m3-mono"
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="m3-btn m3-btn--tonal m3-btn--sm"
                  onClick={handleCopyLink}
                >
                  <Icon name={copiedLink ? 'check' : 'copy'} size={14} />
                  {copiedLink ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>

          <div className="share-export-controls">
            <div className="share-export-controls__row">
              <div className="m3-segmented" role="tablist" aria-label="Image layout">
                <button
                  type="button"
                  role="tab"
                  aria-selected={exportStyle === 'whole-map'}
                  className={`m3-segmented__item${exportStyle === 'whole-map' ? ' is-active' : ''}`}
                  onClick={() => setExportStyle('whole-map')}
                >
                  <Icon name="overview" size={14} />
                  <span>Whole map</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={exportStyle === 'route-only'}
                  className={`m3-segmented__item${exportStyle === 'route-only' ? ' is-active' : ''}`}
                  onClick={() => setExportStyle('route-only')}
                >
                  <Icon name="draw" size={14} />
                  <span>Route only</span>
                </button>
              </div>

              {exportStyle === 'route-only' ? (
                <div className="m3-segmented" role="tablist" aria-label="Route-only canvas style">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={routeOnlyBg === 'transparent'}
                    className={`m3-segmented__item${routeOnlyBg === 'transparent' ? ' is-active' : ''}`}
                    onClick={() => setRouteOnlyBg('transparent')}
                  >
                    Transparent
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={routeOnlyBg === 'light'}
                    className={`m3-segmented__item${routeOnlyBg === 'light' ? ' is-active' : ''}`}
                    onClick={() => setRouteOnlyBg('light')}
                  >
                    Light
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={routeOnlyBg === 'dark'}
                    className={`m3-segmented__item${routeOnlyBg === 'dark' ? ' is-active' : ''}`}
                    onClick={() => setRouteOnlyBg('dark')}
                  >
                    Dark
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="m3-btn m3-btn--outlined m3-btn--sm"
                  onClick={drawPreview}
                  title="Re-capture current 3D map camera view"
                >
                  <Icon name="reset" size={13} />
                  Re-capture map
                </button>
              )}
            </div>

            <div className="share-export-toggles">
              <button
                type="button"
                className={`share-option-toggle${includeTurns ? ' is-active' : ''}`}
                aria-pressed={includeTurns}
                onClick={() => setIncludeTurns((v) => !v)}
              >
                <Icon name={includeTurns ? 'check' : 'directions'} size={13} />
                <span>Include turns to take</span>
              </button>

              {exportStyle === 'route-only' && (
                <button
                  type="button"
                  className={`share-option-toggle${showRoadGrid ? ' is-active' : ''}`}
                  aria-pressed={showRoadGrid}
                  onClick={() => setShowRoadGrid((v) => !v)}
                >
                  <Icon name={showRoadGrid ? 'check' : 'layers'} size={13} />
                  <span>Faded road grid outline</span>
                </button>
              )}
            </div>
          </div>

          <div
            className={`share-preview-frame${
              exportStyle === 'route-only' && routeOnlyBg === 'transparent'
                ? ' is-checkerboard'
                : ''
            }`}
          >
            <canvas
              ref={canvasRef}
              className="share-preview-canvas"
              aria-label="Route PNG export preview"
            />
          </div>
        </div>

        <div className="share-modal__foot">
          <div className="share-modal__turns-actions">
            <button
              type="button"
              className="m3-btn m3-btn--outlined m3-btn--sm"
              onClick={handleCopyTurns}
              disabled={turns.length === 0}
              title="Copy numbered turn-by-turn directions to clipboard"
            >
              <Icon name={copiedTurns ? 'check' : 'copy'} size={13} />
              {copiedTurns ? 'Copied turns' : 'Copy turns'}
            </button>
            <button
              type="button"
              className="m3-btn m3-btn--outlined m3-btn--sm"
              onClick={handleDownloadTurns}
              disabled={turns.length === 0}
              title="Download numbered turns as a plain text guide"
            >
              <Icon name="download" size={13} />
              Turns .txt
            </button>
          </div>

          <div className="share-modal__png-actions">
            <button
              type="button"
              className="m3-btn m3-btn--tonal m3-btn--sm"
              onClick={handleCopyPng}
              disabled={busy}
            >
              <Icon name={copiedPng ? 'check' : 'copy'} size={14} />
              {copiedPng ? 'Copied PNG' : 'Copy PNG'}
            </button>
            <button
              type="button"
              className="m3-btn m3-btn--filled m3-btn--sm"
              onClick={handleDownloadPng}
              disabled={busy}
            >
              <Icon name="download" size={14} />
              Download PNG
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
