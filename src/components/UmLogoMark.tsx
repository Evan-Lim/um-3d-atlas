import type { SVGProps } from 'react';

/**
 * Simplified Universiti Malaya campus administrative boundary outline
 * derived from public/data/um_boundary.geojson (projected with cos(3.12°) correction).
 */
export const UM_BOUNDARY_SVG_PATH =
  'M 8.7 12.5 L 10.1 12.9 L 10.5 16.1 L 8.9 15.2 L 8.8 17.1 L 10.6 18.3 L 10.6 19.9 L 8.9 20.4 L 10.3 20.5 L 10.5 22.1 L 13.3 24.0 L 11.0 26.1 L 11.5 27.5 L 16.8 27.0 L 18.0 27.6 L 22.0 25.2 L 23.3 23.3 L 21.2 20.8 L 21.6 14.2 L 19.7 8.7 L 22.0 4.4 L 19.0 4.2 L 19.2 5.3 L 17.3 6.7 L 13.4 7.5 L 8.7 12.5 Z';

interface UmLogoMarkProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

export function UmLogoMark({ size = 24, ...rest }: UmLogoMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      {...rest}
    >
      <path
        d={UM_BOUNDARY_SVG_PATH}
        fill="rgba(255, 255, 255, 0.14)"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
