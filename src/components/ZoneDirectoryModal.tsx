import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { zoneKindLabel } from '../theme';
import { sampleElevation } from '../utils/elevationUtils';
import { scoreFuzzyMatch } from '../utils/fuzzySearch';
import type { ElevationGridData, FacultyProps } from '../types/map';

interface ZoneDirectoryModalProps {
  open: boolean;
  zones: FacultyProps[];
  activeZoneId?: string;
  elevationGrid?: ElevationGridData | null;
  onSelectZone: (zone: FacultyProps) => void;
  onPreviewZone?: (zone: FacultyProps) => void;
  onNavigateZone?: (zone: FacultyProps) => void;
  onClose: () => void;
}

type CategoryTab = 'all' | 'faculty' | 'college' | 'institute' | 'central';

const TABS: { id: CategoryTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'faculty', label: 'Faculties' },
  { id: 'college', label: 'Colleges' },
  { id: 'institute', label: 'Institutes' },
  { id: 'central', label: 'Landmarks' },
];

function zoneVisualGradient(kind: FacultyProps['zone_kind'], accent?: string): string {
  if (kind === 'medical') {
    return 'linear-gradient(135deg, #b91c1c 0%, #dc2626 52%, #f97316 100%)';
  }
  if (kind === 'college') {
    return 'linear-gradient(135deg, #0f766e 0%, #0284c7 55%, #1a73e8 100%)';
  }
  if (kind === 'landmark') {
    return 'linear-gradient(135deg, #1d4ed8 0%, #1a73e8 50%, #0ea5e9 100%)';
  }
  if (kind === 'institute') {
    return 'linear-gradient(135deg, #4338ca 0%, #6d28d9 55%, #0284c7 100%)';
  }
  const base = accent || '#1a73e8';
  return `linear-gradient(135deg, ${base} 0%, #1a73e8 60%, #0f766e 100%)`;
}

export function ZoneDirectoryModal({
  open,
  zones,
  activeZoneId,
  elevationGrid = null,
  onSelectZone,
  onPreviewZone,
  onNavigateZone,
  onClose,
}: ZoneDirectoryModalProps) {
  const [activeTab, setActiveTab] = useState<CategoryTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewZoneId, setPreviewZoneId] = useState<string | null>(activeZoneId ?? null);
  const [sheetExpanded, setSheetExpanded] = useState(false);

  useEffect(() => {
    if (activeZoneId) setPreviewZoneId(activeZoneId);
  }, [activeZoneId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filteredZones = useMemo(() => {
    const tabFiltered = zones.filter((z) => {
      if (activeTab === 'faculty' && z.zone_kind !== 'faculty') return false;
      if (activeTab === 'college' && z.zone_kind !== 'college') return false;
      if (
        activeTab === 'institute' &&
        z.zone_kind !== 'institute' &&
        z.zone_kind !== 'medical'
      ) {
        return false;
      }
      if (activeTab === 'central' && z.zone_kind !== 'landmark') return false;
      return true;
    });

    const q = searchQuery.trim();
    if (!q) return tabFiltered;

    return tabFiltered
      .map((z) => ({
        zone: z,
        score: scoreFuzzyMatch(q, {
          primary: z.name,
          code: z.code,
          secondary: [z.name_ms, z.short_label, z.category].filter(Boolean).join(' '),
          keywords: [z.description, z.history].filter(Boolean).join(' '),
        }),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.zone.name.localeCompare(b.zone.name))
      .map((entry) => entry.zone);
  }, [zones, activeTab, searchQuery]);

  const counts = useMemo(
    () => ({
      all: zones.length,
      faculty: zones.filter((z) => z.zone_kind === 'faculty').length,
      college: zones.filter((z) => z.zone_kind === 'college').length,
      institute: zones.filter(
        (z) => z.zone_kind === 'institute' || z.zone_kind === 'medical',
      ).length,
      central: zones.filter((z) => z.zone_kind === 'landmark').length,
    }),
    [zones],
  );

  const featuredZone = useMemo(() => {
    if (previewZoneId) {
      const found = filteredZones.find((z) => z.id === previewZoneId);
      if (found) return found;
    }
    return filteredZones[0] ?? null;
  }, [filteredZones, previewZoneId]);

  if (!open) return null;

  const featuredElev =
    featuredZone && elevationGrid
      ? sampleElevation(featuredZone.center, elevationGrid)
      : null;

  return (
    <aside
      className={`atlas-drawer atlas-drawer--explore m3-panel${sheetExpanded ? ' is-sheet-expanded' : ''}`}
      role="dialog"
      aria-label="Explore UM Campus Zones"
    >
      <button
        type="button"
        className="atlas-drawer__drag-bar"
        onClick={() => setSheetExpanded((v) => !v)}
        aria-label={sheetExpanded ? 'Collapse explore drawer' : 'Expand explore drawer'}
      >
        <span className="atlas-drawer__drag-pill" />
      </button>

      <div className="atlas-drawer__head">
        <div style={{ minWidth: 0 }}>
          <h2 className="atlas-drawer__title">Explore Campus</h2>
          <p className="atlas-drawer__sub">
            {zones.length} faculties, colleges, medical hubs & landmarks
          </p>
        </div>
        <button
          type="button"
          className="m3-icon-btn m3-icon-btn--sm"
          onClick={onClose}
          aria-label="Close explore drawer"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="atlas-drawer__tabs m3-hscroll" role="tablist" aria-label="Campus zone categories">
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`atlas-tab${selected ? ' is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="atlas-tab__count m3-mono">{counts[tab.id]}</span>
            </button>
          );
        })}
      </div>

      <div className="atlas-drawer__search-row">
        <Icon name="search" size={15} />
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search faculties, KK1–KK13, DTC, UMSC..."
          aria-label="Search campus zones"
        />
        {searchQuery && (
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn--sm"
            onClick={() => setSearchQuery('')}
            aria-label="Clear zone search"
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>

      <div className="atlas-drawer__body m3-scroll">
        {featuredZone && (
          <div className="explore-hero-card">
            <div
              className="explore-hero-card__visual"
              style={{ background: zoneVisualGradient(featuredZone.zone_kind, featuredZone.accent) }}
            >
              <svg
                className="explore-hero-card__pattern"
                viewBox="0 0 320 96"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M0 78 Q 80 44, 160 64 T 320 48 L 320 96 L 0 96 Z"
                  fill="rgba(255,255,255,0.12)"
                />
                <path
                  d="M0 86 Q 100 62, 200 76 T 320 62 L 320 96 L 0 96 Z"
                  fill="rgba(255,255,255,0.09)"
                />
              </svg>
              <div className="explore-hero-card__top">
                <span className="explore-hero-card__code m3-mono">{featuredZone.code}</span>
                <span className="explore-hero-card__kind">
                  {zoneKindLabel(featuredZone.zone_kind)}
                  {featuredElev !== null ? ` · ${Math.round(featuredElev)}m ASL` : ''}
                </span>
              </div>
              <div className="explore-hero-card__title">{featuredZone.name}</div>
              {featuredZone.name_ms && featuredZone.name_ms !== featuredZone.name && (
                <div className="explore-hero-card__ms">{featuredZone.name_ms}</div>
              )}
            </div>

            <div className="explore-hero-card__body">
              <p className="explore-hero-card__desc">
                {featuredZone.description || featuredZone.history}
              </p>
              <div className="explore-hero-card__meta">
                {featuredZone.established && <span>Est. {featuredZone.established}</span>}
                {featuredZone.facilities && featuredZone.facilities.length > 0 && (
                  <>
                    {featuredZone.established && <span aria-hidden="true">·</span>}
                    <span>{featuredZone.facilities.slice(0, 2).join(', ')}</span>
                  </>
                )}
              </div>
              <div className="explore-hero-card__actions">
                <button
                  type="button"
                  className="m3-btn m3-btn--filled m3-btn--sm"
                  onClick={() => onSelectZone(featuredZone)}
                >
                  <Icon name="building" size={14} />
                  <span>Inspect 3D</span>
                </button>
                {onNavigateZone && (
                  <button
                    type="button"
                    className="m3-btn m3-btn--tonal m3-btn--sm"
                    onClick={() => onNavigateZone(featuredZone)}
                  >
                    <Icon name="directions" size={14} />
                    <span>Directions</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="transit-section-label" style={{ padding: '8px 14px 4px' }}>
          <span>
            {filteredZones.length} {filteredZones.length === 1 ? 'zone' : 'zones'}
          </span>
          <span>Tap to fly on 3D map</span>
        </div>

        <div className="explore-zone-list" role="listbox" aria-label="Campus zones">
          {filteredZones.map((z) => {
            const isSelected = featuredZone?.id === z.id;
            const zElev = elevationGrid ? sampleElevation(z.center, elevationGrid) : null;
            return (
              <div
                key={z.id}
                className={`explore-zone-row${isSelected ? ' is-active' : ''}`}
                onClick={() => {
                  setPreviewZoneId(z.id);
                  if (onPreviewZone) {
                    onPreviewZone(z);
                  } else {
                    onSelectZone(z);
                  }
                }}
                role="option"
                aria-selected={isSelected}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPreviewZoneId(z.id);
                    onPreviewZone?.(z);
                  }
                }}
              >
                <span
                  className="explore-zone-row__code m3-mono"
                  style={{
                    background: z.color,
                    color: z.accent ?? 'var(--on-primary-container)',
                  }}
                >
                  {z.code}
                </span>

                <div className="explore-zone-row__main">
                  <div className="explore-zone-row__name">{z.name}</div>
                  <div className="explore-zone-row__meta">
                    <span>{zoneKindLabel(z.zone_kind)}</span>
                    {z.established && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Est. {z.established}</span>
                      </>
                    )}
                    {zElev !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="m3-mono">{Math.round(zElev)}m</span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="explore-zone-row__inspect"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectZone(z);
                  }}
                  title={`Open full 3D details for ${z.name}`}
                  aria-label={`Open full 3D details for ${z.name}`}
                >
                  <Icon name="chevronRight" size={15} />
                </button>
              </div>
            );
          })}

          {filteredZones.length === 0 && (
            <div className="search-empty">No campus zones match “{searchQuery}”.</div>
          )}
        </div>
      </div>
    </aside>
  );
}
