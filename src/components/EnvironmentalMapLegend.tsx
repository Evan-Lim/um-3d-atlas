import { Icon } from './Icon';
import type { CampusWeatherReport, MapProbeReading } from '../types/map';
import type {
  CampusAirQualityReport,
  EnvironmentalOverlayMode,
  WeatherMapSubMode,
} from '../types/community';

interface EnvironmentalMapLegendProps {
  mode: EnvironmentalOverlayMode;
  weatherSubMode: WeatherMapSubMode;
  minElevationM: number;
  maxElevationM: number;
  weather: CampusWeatherReport | null;
  airQuality: CampusAirQualityReport | null;
  probeReading: MapProbeReading | null;
  hidden?: boolean;
  onChangeWeatherSubMode: (sub: WeatherMapSubMode) => void;
  onClearProbe: () => void;
  onClose: () => void;
}

export function EnvironmentalMapLegend({
  mode,
  weatherSubMode,
  minElevationM,
  maxElevationM,
  weather,
  airQuality,
  probeReading,
  hidden = false,
  onChangeWeatherSubMode,
  onClearProbe,
  onClose,
}: EnvironmentalMapLegendProps) {
  if (mode === 'none' || mode === 'satellite' || hidden) return null;

  const midElevationM = Math.round((minElevationM + maxElevationM) / 2);

  return (
    <div className="env-legend-stack">
      {probeReading && (
        <div className="env-probe-card m3-panel" role="status" aria-live="polite">
          <div className="env-probe-card__head">
            <span className="env-probe-card__dot" style={{ background: probeReading.accentColor }} />
            <span className="env-probe-card__title">{probeReading.title}</span>
            <strong className="env-probe-card__val m3-mono" style={{ color: probeReading.accentColor }}>
              {probeReading.primaryValue}
            </strong>
            <button
              type="button"
              className="m3-icon-btn m3-icon-btn--sm"
              onClick={onClearProbe}
              aria-label="Clear map probe"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
          {probeReading.metrics.length > 0 && (
            <div className="env-probe-card__metrics">
              {probeReading.metrics.map((m) => (
                <span key={m.label} className="env-probe-card__metric">
                  <span className="env-probe-card__mlabel">{m.label}</span>{' '}
                  <strong className="m3-mono">{m.value}</strong>
                </span>
              ))}
            </div>
          )}
          <p className="env-probe-card__note">{probeReading.note}</p>
        </div>
      )}

      <div className="env-legend m3-panel" role="region" aria-label="Active map overlay legend">
        <div className="env-legend__head">
          <span className="env-legend__title">
            <Icon
              name={
                mode === 'air-quality'
                  ? 'wind'
                  : mode === 'weather'
                    ? weatherSubMode === 'rain-clouds'
                      ? 'cloudRain'
                      : 'thermometer'
                    : 'mountain'
              }
              size={14}
            />
            {mode === 'elevation'
              ? 'Campus Elevation'
              : mode === 'topography'
                ? 'Topography & Slope Grades'
                : mode === 'weather'
                  ? 'Campus Weather Map'
                  : 'Corridor Air Quality'}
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

        {mode === 'weather' && (
          <>
            <div className="env-legend__seg" role="tablist" aria-label="Weather overlay layer">
              <button
                type="button"
                role="tab"
                aria-selected={weatherSubMode === 'rain-clouds'}
                className={`env-legend__seg-btn${weatherSubMode === 'rain-clouds' ? ' is-active' : ''}`}
                onClick={() => onChangeWeatherSubMode('rain-clouds')}
              >
                Rain & Clouds
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={weatherSubMode === 'heat-shade'}
                className={`env-legend__seg-btn${weatherSubMode === 'heat-shade' ? ' is-active' : ''}`}
                onClick={() => onChangeWeatherSubMode('heat-shade')}
              >
                Heat & Shade
              </button>
            </div>

            {weatherSubMode === 'rain-clouds' ? (
              <>
                <div className="env-legend__bar env-legend__bar--rain" />
                <div className="env-legend__ticks m3-mono">
                  <span>Dry</span>
                  <span>Showers</span>
                  <span>Heavy rain</span>
                </div>
              </>
            ) : (
              <>
                <div className="env-legend__bar env-legend__bar--heat" />
                <div className="env-legend__ticks m3-mono">
                  <span>26° Cool</span>
                  <span>32° Warm</span>
                  <span>38°+ Hot</span>
                </div>
              </>
            )}

            <p className="env-legend__note">
              {weather
                ? `${weather.conditionLabel} · Wind ${weather.windDirectionLabel ?? 'SW'} ${weather.windKmh} km/h · Tap map for local reading`
                : 'Tap anywhere on the map for local feels-like & rain risk'}
            </p>
          </>
        )}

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
            <div className="env-legend__slope-row">
              <span className="env-legend__swatch" style={{ background: '#1e8e3e' }} />
              <span>Flat &lt;4%</span>
              <span className="env-legend__swatch" style={{ background: '#e37400' }} />
              <span>Hill 4–8%</span>
              <span className="env-legend__swatch" style={{ background: '#d93025' }} />
              <span>Steep 8%+</span>
            </div>
            <div className="env-legend__topo-row">
              <span className="env-legend__line env-legend__line--minor" />
              <span>5m contour</span>
              <span className="env-legend__line env-legend__line--major" />
              <span>10m index</span>
            </div>
            <p className="env-legend__note">
              Tap anywhere inside UM for spot elevation & slope grade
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
                {airQuality.trendLabel ? ` · ${airQuality.trendLabel}` : ''}
                {' · '}PM2.5 {airQuality.pm25.toFixed(1)} · Tap map for spot AQI
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
