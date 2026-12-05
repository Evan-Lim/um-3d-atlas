import type { TransitServiceKind } from '../types/map';

interface TransitVehicleLogoProps {
  kind: TransitServiceKind;
  color: string;
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Exact SVG counterpart of the live transit markers drawn on the 3D map
 * so users can match Rail Trains, RapidKL Feeder Coaches (T789/T815),
 * and color-coded UM Shuttles inside the Transit drawer and Tour Guide.
 */
export function TransitVehicleLogo({
  kind,
  color,
  size = 22,
  className,
  title,
}: TransitVehicleLogoProps) {
  if (kind === 'rapidkl-rail') {
    const width = Math.round(size * 1.32);
    return (
      <svg
        width={width}
        height={size}
        viewBox="0 0 28 20"
        className={className}
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
        aria-label={title}
        style={{ flexShrink: 0, display: 'inline-block' }}
      >
        <rect
          x="2"
          y="2.5"
          width="24"
          height="15"
          rx="6.5"
          fill={color}
          stroke="#ffffff"
          strokeWidth="1.9"
        />
        <rect
          x="6.5"
          y="5.8"
          width="15"
          height="5.2"
          rx="1.8"
          fill="rgba(255, 255, 255, 0.94)"
        />
        <rect x="8.5" y="12.5" width="3" height="2" rx="0.5" fill="#ffffff" />
        <rect x="16.5" y="12.5" width="3" height="2" rx="0.5" fill="#ffffff" />
      </svg>
    );
  }

  if (kind === 'rapidkl-feeder') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={className}
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
        aria-label={title}
        style={{ flexShrink: 0, display: 'inline-block' }}
      >
        <rect
          x="2.5"
          y="2.2"
          width="19"
          height="19.6"
          rx="4.6"
          fill={color}
          stroke="#ffffff"
          strokeWidth="1.9"
        />
        <rect
          x="7"
          y="4.5"
          width="10"
          height="2.1"
          rx="1"
          fill="rgba(255, 255, 255, 0.85)"
        />
        <rect x="5.8" y="7.6" width="12.4" height="5.4" rx="1.4" fill="#ffffff" />
        <circle cx="7.6" cy="17.3" r="1.45" fill="#ffffff" />
        <circle cx="16.4" cy="17.3" r="1.45" fill="#ffffff" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 22 22"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
      style={{ flexShrink: 0, display: 'inline-block' }}
    >
      <circle
        cx="11"
        cy="11"
        r="9.2"
        fill={color}
        stroke="#ffffff"
        strokeWidth="1.9"
      />
      <rect x="7" y="6.4" width="8" height="7.6" rx="1.8" fill="#ffffff" />
      <rect x="8.1" y="7.6" width="5.8" height="2.9" rx="0.7" fill="#1e293b" />
      <rect x="8.2" y="14.2" width="1.6" height="1.2" rx="0.3" fill="#ffffff" />
      <rect x="12.2" y="14.2" width="1.6" height="1.2" rx="0.3" fill="#ffffff" />
    </svg>
  );
}
