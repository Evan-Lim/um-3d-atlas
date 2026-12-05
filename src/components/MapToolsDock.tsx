import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';
import type { EnvironmentalOverlayMode } from '../types/community';

interface MapToolsDockProps {
  mapType: EnvironmentalOverlayMode;
  layersOpen: boolean;
  drawOpen: boolean;
  guideOpen?: boolean;
  is3D: boolean;
  darkMode: boolean;
  locating: boolean;
  hasUserLocation: boolean;
  mapBearing: number;
  hidden?: boolean;
  hideOnMobileSheet?: boolean;
  onChangeMapType: (mode: EnvironmentalOverlayMode) => void;
  onToggleLayers: () => void;
  onToggleDraw: () => void;
  onOpenGuide: () => void;
  onLocate: () => void;
  onToggle3D: () => void;
  onToggleDarkMode: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetNorth: () => void;
}

const MAP_TYPE_ITEMS: {
  id: EnvironmentalOverlayMode;
  label: string;
  hint: string;
  icon: IconName;
  swatchClass: string;
}[] = [
  {
    id: 'none',
    label: 'Standard',
    hint: 'Clean 3D campus vector',
    icon: 'mapType',
    swatchClass: 'map-type-tile__swatch--standard',
  },
  {
    id: 'satellite',
    label: 'Satellite',
    hint: 'Aerial imagery + 3D overlay',
    icon: 'satellite',
    swatchClass: 'map-type-tile__swatch--satellite',
  },
  {
    id: 'weather',
    label: 'Weather',
    hint: 'Live rain, clouds & heat map',
    icon: 'cloudRain',
    swatchClass: 'map-type-tile__swatch--weather',
  },
  {
    id: 'topography',
    label: 'Topography',
    hint: 'Slope grades, peaks & contours',
    icon: 'layers',
    swatchClass: 'map-type-tile__swatch--topo',
  },
  {
    id: 'elevation',
    label: 'Elevation',
    hint: 'Campus DEM height relief',
    icon: 'mountain',
    swatchClass: 'map-type-tile__swatch--elevation',
  },
  {
    id: 'air-quality',
    label: 'Air Quality',
    hint: 'Live US AQI & PM2.5 corridor map',
    icon: 'wind',
    swatchClass: 'map-type-tile__swatch--aqi',
  },
];

export function MapToolsDock({
  mapType,
  layersOpen,
  drawOpen,
  guideOpen = false,
  is3D,
  darkMode,
  locating,
  hasUserLocation,
  mapBearing,
  hidden = false,
  hideOnMobileSheet = false,
  onChangeMapType,
  onToggleLayers,
  onToggleDraw,
  onOpenGuide,
  onLocate,
  onToggle3D,
  onToggleDarkMode,
  onZoomIn,
  onZoomOut,
  onResetNorth,
}: MapToolsDockProps) {
  const [mapTypeOpen, setMapTypeOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mapTypeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMapTypeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMapTypeOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [mapTypeOpen]);

  useEffect(() => {
    if (hidden) setMapTypeOpen(false);
  }, [hidden]);

  if (hidden) return null;

  const isNonStandardMap = mapType !== 'none';
  const activeMapMeta = MAP_TYPE_ITEMS.find((m) => m.id === mapType) ?? MAP_TYPE_ITEMS[0];
  const compassAngle = -mapBearing;

  return (
    <div
      ref={wrapRef}
      className={`map-tools-dock${hideOnMobileSheet ? ' is-mobile-sheet-open' : ''}${mapTypeOpen ? ' is-popover-open' : ''}`}
      aria-label="Map tools"
    >
      {mapTypeOpen && (
        <div
          className="map-type-popover"
          role="dialog"
          aria-label="Choose map type"
        >
          <div className="map-type-popover__head">
            <span className="map-type-popover__title">Map type</span>
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={() => setMapTypeOpen(false)}
              aria-label="Close map type switcher"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
          <div className="map-type-grid" role="radiogroup" aria-label="Map styles">
            {MAP_TYPE_ITEMS.map((item) => {
              const selected = mapType === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`map-type-tile${selected ? ' is-selected' : ''}`}
                  onClick={() => onChangeMapType(item.id)}
                  title={item.hint}
                >
                  <span className={`map-type-tile__swatch ${item.swatchClass}`}>
                    <Icon name={item.icon} size={15} />
                  </span>
                  <span className="map-type-tile__label">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="map-tools-bar" role="toolbar" aria-label="Map controls">
        <button
          type="button"
          data-tour="tool-map-type"
          className={`map-tool-btn map-tool-btn--green${mapTypeOpen || isNonStandardMap ? ' is-active' : ''}`}
          onClick={() => setMapTypeOpen((v) => !v)}
          aria-expanded={mapTypeOpen}
          aria-label={`Map type: ${activeMapMeta.label}`}
          title={`Map type (${activeMapMeta.label})`}
        >
          <Icon name={mapType === 'satellite' ? 'satellite' : 'mapType'} size={16} />
          {isNonStandardMap && <span className="map-tool-btn__dot" aria-hidden="true" />}
        </button>

        <button
          type="button"
          data-tour="tool-layers"
          className={`map-tool-btn map-tool-btn--blue${layersOpen ? ' is-active' : ''}`}
          onClick={() => {
            setMapTypeOpen(false);
            onToggleLayers();
          }}
          aria-label="Map data layers"
          title="Map data layers"
        >
          <Icon name="layers" size={16} />
        </button>

        <button
          type="button"
          data-tour="tool-draw"
          className={`map-tool-btn map-tool-btn--amber${drawOpen ? ' is-active' : ''}`}
          onClick={() => {
            setMapTypeOpen(false);
            onToggleDraw();
          }}
          aria-label="Draw custom route"
          title="Draw custom route"
        >
          <Icon name="draw" size={16} />
        </button>

        <span className="map-tools-bar__sep" aria-hidden="true" />

        <button
          type="button"
          className={`map-tool-btn map-tool-btn--blue${hasUserLocation ? ' is-accent' : ''}`}
          onClick={onLocate}
          disabled={locating}
          aria-label={locating ? 'Locating your position' : 'Find my location'}
          title={locating ? 'Locating…' : 'My location'}
        >
          <Icon name="locate" size={16} />
        </button>

        <button
          type="button"
          data-tour="tool-3d"
          className={`map-tool-btn map-tool-btn--text map-tool-btn--green${is3D ? ' is-active' : ''}`}
          onClick={onToggle3D}
          aria-label={is3D ? 'Switch to 2D flat view' : 'Switch to 3D extruded view'}
          title={is3D ? '3D view (switch to 2D)' : '2D view (switch to 3D)'}
        >
          <span>{is3D ? '3D' : '2D'}</span>
        </button>

        <button
          type="button"
          data-tour="tool-theme"
          className="map-tool-btn"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          title={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <Icon name={darkMode ? 'sun' : 'moon'} size={16} />
        </button>

        <span className="map-tools-bar__sep" aria-hidden="true" />

        <button
          type="button"
          className="map-tool-btn"
          onClick={onZoomIn}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Icon name="plus" size={16} />
        </button>

        <button
          type="button"
          className="map-tool-btn"
          onClick={onZoomOut}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Icon name="minus" size={16} />
        </button>

        <button
          type="button"
          className="map-tool-btn"
          onClick={onResetNorth}
          aria-label="Reset bearing to north"
          title="Reset bearing to north"
        >
          <svg
            className="map-tool-north"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            aria-hidden="true"
            style={{ transform: `rotate(${compassAngle}deg)` }}
          >
            <polygon points="12,3 15.6,12 12,10.2 8.4,12" fill="#d93025" />
            <polygon points="12,21 8.4,12 12,13.8 15.6,12" fill="currentColor" opacity="0.52" />
          </svg>
        </button>

        <span className="map-tools-bar__sep" aria-hidden="true" />

        <button
          type="button"
          className={`map-tool-btn map-tool-btn--blue${guideOpen ? ' is-active' : ''}`}
          onClick={() => {
            setMapTypeOpen(false);
            onOpenGuide();
          }}
          aria-expanded={guideOpen}
          aria-label="Open interactive website guide"
          title="Interactive feature guide"
        >
          <Icon name="help" size={16} />
        </button>
      </div>
    </div>
  );
}
