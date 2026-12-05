import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { CampusWeatherReport, HeatLevel, RainLevel } from '../types/map';
import type { CampusAirQualityReport } from '../types/community';

interface CampusConditionsBarProps {
  elevationM: number | null;
  elevationSource: 'gps' | 'place' | 'map';
  weather: CampusWeatherReport | null;
  airQuality: CampusAirQualityReport | null;
  weatherLoading: boolean;
  hasRightBanner: boolean;
  onRefreshWeather: () => void;
  onShowWeatherMap?: () => void;
  onShowAirQualityMap?: () => void;
  onShowTopographyMap?: () => void;
}

function heatToneClass(level: HeatLevel): string {
  if (level === 'extreme' || level === 'very-hot') return 'is-heat-high';
  if (level === 'hot') return 'is-heat-mid';
  if (level === 'warm') return 'is-heat-warm';
  return 'is-heat-cool';
}

function rainToneClass(level: RainLevel): string {
  if (level === 'raining' || level === 'likely') return 'is-rain-high';
  if (level === 'possible') return 'is-rain-mid';
  return 'is-rain-low';
}

function sourceLabel(src: 'gps' | 'place' | 'map'): string {
  if (src === 'gps') return 'Your GPS';
  if (src === 'place') return 'Selected place';
  return 'Map centre';
}

export function CampusConditionsBar({
  elevationM,
  elevationSource,
  weather,
  airQuality,
  weatherLoading,
  hasRightBanner,
  onRefreshWeather,
  onShowWeatherMap,
  onShowAirQualityMap,
  onShowTopographyMap,
}: CampusConditionsBarProps) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  if (elevationM === null && !weather) return null;

  const rainCompact =
    weather?.rainLevel === 'raining'
      ? 'Rain'
      : weather
        ? `${weather.rainChancePct}%`
        : '—';

  return (
    <div
      ref={rootRef}
      className={`conditions-dock${hasRightBanner ? ' has-banner-above' : ''}${expanded ? ' is-open' : ''}`}
      aria-label="Campus elevation, weather and air quality"
    >
      <button
        type="button"
        data-tour="conditions"
        className={`conditions-bar${expanded ? ' is-open' : ''}`}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label="Toggle live elevation, weather and air quality"
      >
        {elevationM !== null && (
          <span className="conditions-bar__item conditions-bar__item--elev">
            <Icon name="mountain" size={13} />
            <span className="m3-mono">{Math.round(elevationM)}m</span>
          </span>
        )}

        {weather && (
          <>
            {elevationM !== null && <span className="conditions-bar__sep" aria-hidden="true">·</span>}
            <span className={`conditions-bar__item ${heatToneClass(weather.heatLevel)}`}>
              <Icon name={weather.isDay ? 'sun' : 'moon'} size={13} />
              <span className="m3-mono">{Math.round(weather.feelsLikeC)}°</span>
            </span>

            <span className="conditions-bar__sep" aria-hidden="true">·</span>

            <span className={`conditions-bar__item ${rainToneClass(weather.rainLevel)}`}>
              <Icon
                name={weather.rainLevel === 'raining' || weather.rainLevel === 'likely' ? 'cloudRain' : 'droplet'}
                size={13}
              />
              <span className="m3-mono">{rainCompact}</span>
            </span>
          </>
        )}

        {airQuality && (
          <>
            <span className="conditions-bar__sep" aria-hidden="true">·</span>
            <span className="conditions-bar__item" style={{ color: airQuality.color }}>
              <Icon name="wind" size={13} />
              <span className="m3-mono">AQI {airQuality.usAqi}</span>
            </span>
          </>
        )}

        <Icon
          name="chevronDown"
          size={12}
          className={`conditions-bar__chev${expanded ? ' is-rotated' : ''}`}
        />
      </button>

      {expanded && (
        <>
          <div
            className="conditions-mobile-scrim"
            onClick={() => setExpanded(false)}
            aria-hidden="true"
          />
          <div
            className="conditions-popover m3-panel m3-scroll"
            role="dialog"
            aria-label="UM Campus live conditions"
          >
            <div className="conditions-popover__head">
              <div style={{ minWidth: 0 }}>
                <p className="conditions-popover__title">Campus Conditions</p>
                <p className="conditions-popover__sub">
                  {weather ? `${weather.localTimeLabel} · ${weather.conditionLabel}` : 'Universiti Malaya'}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                <button
                  type="button"
                  className="m3-icon-btn m3-icon-btn--sm"
                  onClick={onRefreshWeather}
                  disabled={weatherLoading}
                  title="Refresh live weather and AQI"
                  aria-label="Refresh live weather and AQI"
                >
                  <Icon name="reset" size={14} />
                </button>
                <button
                  type="button"
                  className="m3-icon-btn m3-icon-btn--sm"
                  onClick={() => setExpanded(false)}
                  aria-label="Close conditions"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            </div>

            {elevationM !== null && (
              <div className="conditions-popover__elev">
                <div className="conditions-popover__elev-main">
                  <Icon name="mountain" size={14} />
                  <span>Elevation</span>
                  <span className="conditions-popover__elev-val m3-mono">{elevationM.toFixed(1)} m</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="conditions-popover__elev-src">{sourceLabel(elevationSource)}</span>
                  {onShowTopographyMap && (
                    <button
                      type="button"
                      className="conditions-inline-link"
                      onClick={() => {
                        onShowTopographyMap();
                        setExpanded(false);
                      }}
                    >
                      Topo map
                    </button>
                  )}
                </div>
              </div>
            )}

            {weather && (
              <>
                <div className="conditions-section-head">
                  <span className="conditions-metric__eyebrow">
                    <Icon name="cloudRain" size={12} />
                    <span>Weather & Comfort</span>
                  </span>
                  {onShowWeatherMap && (
                    <button
                      type="button"
                      className="conditions-inline-link"
                      onClick={() => {
                        onShowWeatherMap();
                        setExpanded(false);
                      }}
                    >
                      Weather map
                    </button>
                  )}
                </div>

                <div className="conditions-popover__grid">
                  <div className="conditions-metric">
                    <div className={`conditions-metric__val ${heatToneClass(weather.heatLevel)}`}>
                      {Math.round(weather.feelsLikeC)}° · {weather.heatLabel}
                    </div>
                    <div className="conditions-metric__sub m3-mono">
                      Air {weather.temperatureC.toFixed(0)}° · Dew {(weather.dewPointC ?? weather.temperatureC - 4).toFixed(0)}°
                    </div>
                    <div className="conditions-metric__sub">
                      Humidity {weather.humidityPct}% · UV {weather.uvIndex.toFixed(0)}
                    </div>
                  </div>

                  <div className="conditions-metric">
                    <div className={`conditions-metric__val ${rainToneClass(weather.rainLevel)}`}>
                      {weather.rainLabel}
                    </div>
                    <div className="conditions-metric__sub m3-mono">
                      {weather.rainChancePct}% chance
                      {weather.precipitationMm > 0 ? ` · ${weather.precipitationMm} mm` : ''}
                    </div>
                    <div className="conditions-metric__sub">
                      Wind {weather.windDirectionLabel ?? 'SW'} {weather.windKmh}
                      {weather.windGustsKmh ? `–${weather.windGustsKmh}` : ''} km/h
                    </div>
                  </div>
                </div>

                <p className="conditions-popover__advice">{weather.routeAdvisory}</p>

                {weather.hourlyOutlook.length > 0 && (
                  <div className="conditions-hourly conditions-hourly--scroll m3-hscroll" aria-label="Next 8 hours outlook">
                    {weather.hourlyOutlook.map((slot) => (
                      <div key={slot.hourLabel} className="conditions-hourly__cell">
                        <span className="conditions-hourly__time m3-mono">{slot.hourLabel}</span>
                        <span className={`conditions-hourly__temp m3-mono ${heatToneClass(slot.heatLevel)}`}>
                          {Math.round(slot.feelsLikeC)}°
                        </span>
                        <div className="conditions-hourly__bar-track" aria-hidden="true">
                          <div
                            className="conditions-hourly__bar-fill"
                            style={{ height: `${Math.max(12, slot.rainChancePct)}%` }}
                          />
                        </div>
                        <span className={`conditions-hourly__rain m3-mono ${rainToneClass(slot.rainLevel)}`}>
                          {slot.rainChancePct}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {airQuality && (
                  <div className="conditions-aqi-card">
                    <div className="conditions-aqi-card__head">
                      <div className="conditions-metric__eyebrow">
                        <Icon name="wind" size={12} />
                        <span>Air Quality · 9-Zone Corridor</span>
                      </div>
                      {onShowAirQualityMap && (
                        <button
                          type="button"
                          className="conditions-inline-link"
                          onClick={() => {
                            onShowAirQualityMap();
                            setExpanded(false);
                          }}
                        >
                          AQI map
                        </button>
                      )}
                    </div>
                    <div className="conditions-aqi-card__row">
                      <span className="conditions-metric__val" style={{ color: airQuality.color }}>
                        US AQI {airQuality.usAqi} · {airQuality.label}
                      </span>
                      {airQuality.trendLabel && (
                        <span className="conditions-aqi-trend m3-mono">
                          6h {airQuality.trendLabel}
                        </span>
                      )}
                    </div>
                    <div className="conditions-metric__sub m3-mono">
                      PM2.5 {airQuality.pm25.toFixed(1)} · PM10 {airQuality.pm10.toFixed(0)} · NO₂{' '}
                      {airQuality.no2.toFixed(0)} · O₃ {airQuality.ozone.toFixed(0)} µg/m³
                    </div>
                    {airQuality.hourlyAqi && airQuality.hourlyAqi.length > 0 && (
                      <div className="conditions-aqi-strip" aria-label="6-hour AQI forecast">
                        {airQuality.hourlyAqi.map((pt) => (
                          <span key={pt.hourLabel} className="conditions-aqi-strip__pt m3-mono">
                            <span>{pt.hourLabel}</span>
                            <strong>{pt.usAqi}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="conditions-popover__advice" style={{ marginTop: 4 }}>
                      {airQuality.advice}
                    </p>
                  </div>
                )}

                <div className="conditions-popover__foot">
                  <span>
                    {weather.source === 'live'
                      ? 'Open-Meteo live · UM → KL Sentral corridor'
                      : 'KL equatorial estimate (offline fallback)'}
                  </span>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
