import { Icon } from './Icon';
import type { CampusAirQualityReport, EnvironmentalOverlayMode } from '../types/community';

interface EnvironmentalMapLegendProps {
  mode: EnvironmentalOverlayMode;
  minElevationM: number;
  maxElevationM: number;
  airQuality: CampusAirQualityReport | null;
  hidden?: boolean;
  onClose: () => void;
}

export function EnvironmentalMapLegend({
  mode,
  minElevationM,
  maxElevationM,
  airQuality,
  hidden = false,
  onClose,
}: EnvironmentalMapLegendProps) {
  if (mode === 'none' || mode === 'satellite' || hidden) return null;

  const midElevationM = Math.round((minElevationM + maxElevationM) / 2);

  return (
    <div className="env-legend m3-panel" role="region" aria-label="Active map overlay legend">
      <div className="env-legend__head">
        <span className="env-legend__title">
          <Icon
            name={mode === 'air-quality' ? 'wind' : 'mountain'}
            size={14}
          />
          {mode === 'elevation'
            ? 'Campus Elevation'
            : mode === 'topography'
              ? 'Topography & Contours'
              : 'Air Quality (US AQI)'}
        </span>
        <button
          type="button"
          className="m3-icon-btn m3-icon-btn--sm"
          onClick={onClose}
          aria-label="Hide map overlay"
          title="Return to standard map"
        >
          <Icon name="close" size={13} />
        </button>
      </div>

      {mode === 'elevation' && (
        <>
          <div className="env-legend__bar env-legend__bar--elevation" />
          <div className="env-legend__ticks m3-mono">
            <span>{Math.round(minElevationM)}m</span>
            <span>{midElevationM}m</span>
            <span>{Math.round(maxElevationM)}m ASL</span>
          </div>
          <p className="env-legend__note">UM digital elevation model · low valley to Rimba Ilmu ridge</p>
        </>
      )}

      {mode === 'topography' && (
        <>
          <div className="env-legend__topo-row">
            <span className="env-legend__line env-legend__line--minor" />
            <span>5m contour</span>
            <span className="env-legend__line env-legend__line--major" />
            <span>10m index</span>
          </div>
          <p className="env-legend__note">
            Shaded relief · {Math.round(minElevationM)}m – {Math.round(maxElevationM)}m ASL
          </p>
        </>
      )}

      {mode === 'air-quality' && (
        <>
          <div className="env-legend__bar env-legend__bar--aqi" />
          <div className="env-legend__ticks m3-mono">
            <span>0 Good</span>
            <span>75 Mod</span>
            <span>150+ Unhealthy</span>
          </div>
          {airQuality && (
            <p className="env-legend__note">
              <strong style={{ color: airQuality.color }}>
                AQI {airQuality.usAqi} ({airQuality.label})
              </strong>
              {' · '}
              PM2.5 {airQuality.pm25.toFixed(1)} µg/m³ ·{' '}
              {airQuality.source === 'live' ? 'Open-Meteo live' : 'KL estimate'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
