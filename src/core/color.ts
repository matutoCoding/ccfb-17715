import { clamp } from './math';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

/** CCT -> CIE 1931 xy (Kim et al. 2002 cubic fit, 1667K..25000K). */
export function cctToXY(kelvin: number): { x: number; y: number } {
  const T = clamp(kelvin, 1667, 25000);
  const t1 = 1000 / T;
  const t2 = t1 * t1;
  const t3 = t2 * t1;
  let x: number;
  if (T <= 4000) {
    x = -0.2661239 * t3 - 0.2343589 * t2 + 0.8776956 * t1 + 0.17991;
  } else {
    x = -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t1 + 0.24039;
  }
  const x2 = x * x;
  const x3 = x2 * x;
  let y: number;
  if (T <= 2222) y = -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683;
  else if (T <= 4000) y = -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483;
  return { x, y };
}

/** CIE xy -> linear sRGB (D65 primaries, un-clamped). */
export function xyToLinearSRGB(x: number, y: number): RGB {
  const yy = y <= 1e-6 ? 1e-6 : y;
  const X = x / yy;
  const Y = 1;
  const Z = (1 - x - yy) / yy;
  // XYZ -> linear sRGB
  let r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  let g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  let b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return {
    r: Math.max(0, r),
    g: Math.max(0, g),
    b: Math.max(0, b),
  };
}

/** Chromaticity for a CCT, normalised so max channel = 1 (a tint, not an exposure). */
export function cctTint(kelvin: number): RGB {
  const { x, y } = cctToXY(kelvin);
  const c = xyToLinearSRGB(x, y);
  const m = Math.max(c.r, c.g, c.b) || 1;
  return { r: c.r / m, g: c.g / m, b: c.b / m };
}

/** Luminous efficiency of a chromaticity, relative to 683 lm/W at 555nm (approximate). */
export function luminanceFactor(c: RGB): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

export function rgbToHex(c: RGB): string {
  const to = (v: number) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${to(c.r)}${to(c.g)}${to(c.b)}`;
}

/** Mix two colours in linear space. */
export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

/** CMYK-ish approximation of the inverse: how strongly a hue saturates. Used for chip rendering. */
export function rgbToCss(c: RGB): string {
  const to = (v: number) => clamp(Math.round(v * 255), 0, 255);
  return `rgb(${to(c.r)}, ${to(c.g)}, ${to(c.b)})`;
}
