/**
 * IES LM-63 photometric file parser (Type C, TILT=NONE).
 * Supports LM-63-1986 / 1991 / 1995 / 2002.
 */

export interface IesFile {
  meta: Record<string, string>;
  numLamps: number;
  lumensPerLamp: number;
  multiplier: number;
  photometricType: number;
  unitsType: number;
  width: number;
  length: number;
  height: number;
  ballastFactor: number;
  inputWatts?: number;
  /** vertical angles, degrees, ascending, 0 = nadir */
  vertical: number[];
  /** horizontal angles, degrees, ascending */
  horizontal: number[];
  /** candela[hIndex][vIndex] as written in the file (multiplier NOT applied) */
  candela: number[][];
  tiltIncluded: boolean;
}

function lineOf(lines: string[], i: number) {
  return lines[i] ?? '';
}

/** Tokenize everything after the TILT line as one numeric stream. */
function tokens(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .split(/[\s,]+/)
    .filter((t) => t.length > 0);
}

export function parseIes(text: string): IesFile {
  const raw = text.replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');

  const meta: Record<string, string> = {};
  let tiltIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^TILT\s*=/.test(t)) {
      tiltIdx = i;
      break;
    }
    const m = /^\[([^\]]+)\]\s*(.*)$/.exec(t);
    if (m) meta[m[1].toUpperCase()] = m[2].trim();
  }
  if (tiltIdx < 0) throw new Error('IES: missing TILT line (not an LM-63 file)');

  const tiltLine = lineOf(lines, tiltIdx);
  const tiltIncluded = /TILT\s*=\s*INCLUDE/i.test(tiltLine);
  if (tiltIncluded) {
    // Tilt data changes the photometric interpretation; refuse rather than mis-report.
    throw new Error('IES: TILT=INCLUDE files are not supported (TILT=NONE required)');
  }
  const rest = lines.slice(tiltIdx + 1).join('\n');
  const tk = tokens(rest);
  let p = 0;
  const next = () => {
    if (p >= tk.length) throw new Error('IES: unexpected end of photometric data');
    const v = Number(tk[p++]);
    if (!Number.isFinite(v)) throw new Error(`IES: bad number "${tk[p - 1]}" at token ${p}`);
    return v;
  };

  const numLamps = next();
  const lumensPerLamp = next();
  const multiplier = next();
  const nV = next();
  const nH = next();
  const photometricType = next();
  const unitsType = next();
  const width = next();
  const length = next();
  const height = next();
  const ballastFactor = next();
  next(); // future use / "generic" placeholder

  if (!Number.isInteger(nV) || !Number.isInteger(nH) || nV < 1 || nH < 1) {
    throw new Error(`IES: invalid grid size ${nV} x ${nH}`);
  }
  if (nV * nH > 2_000_000) throw new Error('IES: grid too large');

  // LM-63-2002 adds input watts; decide by remaining token count.
  const remain = tk.length - p;
  let inputWatts: number | undefined;
  if (remain === nV + nH + nV * nH + 1) inputWatts = next();

  const vertical: number[] = [];
  for (let i = 0; i < nV; i++) vertical.push(next());
  const horizontal: number[] = [];
  for (let i = 0; i < nH; i++) horizontal.push(next());

  const candela: number[][] = [];
  for (let h = 0; h < nH; h++) {
    const row: number[] = [];
    for (let v = 0; v < nV; v++) row.push(next());
    candela.push(row);
  }

  return {
    meta,
    numLamps,
    lumensPerLamp,
    multiplier,
    photometricType,
    unitsType,
    width,
    length,
    height,
    ballastFactor: ballastFactor > 0 ? ballastFactor : 1,
    inputWatts,
    vertical,
    horizontal,
    candela,
    tiltIncluded,
  };
}

/** Serialize a photometric grid back to LM-63-2002 text (used by the catalog generator). */
export function writeIes(f: Omit<IesFile, 'tiltIncluded'>): string {
  const out: string[] = [];
  out.push('IESNA:LM-63-2002');
  for (const [k, v] of Object.entries(f.meta)) out.push(`[${k}] ${v}`);
  out.push('TILT=NONE');
  out.push(String(f.numLamps));
  out.push(String(f.lumensPerLamp));
  out.push(String(f.multiplier));
  out.push(String(f.vertical.length));
  out.push(String(f.horizontal.length));
  out.push(String(f.photometricType));
  out.push(String(f.unitsType));
  out.push(String(f.width));
  out.push(String(f.length));
  out.push(String(f.height));
  out.push(String(f.ballastFactor));
  out.push('1');
  out.push(String(f.inputWatts ?? 0));
  const fmt = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : n.toFixed(4));
  for (const a of f.vertical) out.push(fmt(a));
  for (const a of f.horizontal) out.push(fmt(a));
  for (const row of f.candela) for (const c of row) out.push(fmt(c));
  return out.join('\n') + '\n';
}
