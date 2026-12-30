// QR codes without a library: text in, a square of dark and light modules out.
// Byte mode, error correction level M, sizes 1 to 10 (up to 213 bytes: plenty for a link).

/** Per version: error correction bytes per block, and how many blocks of which size hold the data. */
const BLOCKS: { ec: number; groups: [blocks: number, size: number][] }[] = [
  { ec: 10, groups: [[1, 16]] }, { ec: 16, groups: [[1, 28]] }, { ec: 26, groups: [[1, 44]] }, { ec: 18, groups: [[2, 32]] }, { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] }, { ec: 18, groups: [[4, 31]] }, { ec: 22, groups: [[2, 38], [2, 39]] }, { ec: 22, groups: [[3, 36], [2, 37]] }, { ec: 26, groups: [[4, 43], [1, 44]] },
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x = x & 128 ? (x << 1) ^ 0x11d : x << 1;
}
const mul = (a: number, b: number): number => (a && b ? EXP[(LOG[a]! + LOG[b]!) % 255]! : 0);

function errorBytes(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next: number[] = Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => {
      next[j]! ^= g;
      next[j + 1]! ^= mul(g, EXP[i]!);
    });
    gen = next;
  }
  const rem: number[] = [...data, ...Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i]!;
    if (f) gen.forEach((g, j) => (rem[i + j]! ^= mul(g, f)));
  }
  return rem.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** How hard a pattern is to scan; the mask with the lowest number wins. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const lines = [...m, ...m.map((_, c) => m.map((row) => row[c]!))];
  for (const line of lines) {
    let len = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) len++;
      else {
        if (len >= 5) p += len - 2;
        len = 1;
      }
    }
    const s = line.map((d) => (d ? 1 : 0)).join("");
    for (const bad of ["10111010000", "00001011101"]) for (let at = s.indexOf(bad); at >= 0; at = s.indexOf(bad, at + 1)) p += 40;
  }
  for (let r = 1; r < n; r++) for (let c = 1; c < n; c++) if (m[r]![c] === m[r - 1]![c] && m[r]![c] === m[r]![c - 1] && m[r]![c] === m[r - 1]![c - 1]) p += 3;
  const dark = m.flat().filter(Boolean).length / (n * n);
  return p + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

/** The modules of a QR code, row by row; true is dark. */
export function qrCode(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const capacity = (v: number): number => BLOCKS[v - 1]!.groups.reduce((s, [n, size]) => s + n * size, 0);
  let v = 1;
  while (v <= 10 && bytes.length + (v > 9 ? 3 : 2) > capacity(v)) v++;
  if (v > 10) throw new Error("This text is too long for a QR code");

  // Data bits: mode, length, bytes, padding.
  const bits: number[] = [];
  const push = (value: number, n: number): void => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(4, 4);
  push(bytes.length, v > 9 ? 16 : 8);
  bytes.forEach((b) => push(b, 8));
  const total = capacity(v) * 8;
  push(0, Math.min(4, total - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let i = 0; bits.length < total; i++) push(i % 2 ? 0x11 : 0xec, 8);
  const data = Array.from({ length: total / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((s, b) => s * 2 + b, 0));

  // Split into blocks, add error correction, then weave the blocks together.
  const { ec, groups } = BLOCKS[v - 1]!;
  const blocks: number[][] = [];
  let at = 0;
  for (const [n, size] of groups) for (let i = 0; i < n; i++) blocks.push(data.slice(at, (at += size)));
  const errors = blocks.map((b) => errorBytes(b, ec));
  const out: number[] = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ec; i++) for (const e of errors) out.push(e[i]!);

  const n = 17 + v * 4;
  const m: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const set = (r: number, c: number, dark: boolean): void => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    m[r]![c] = dark;
    fixed[r]![c] = true;
  };
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]] as const)
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const d = Math.max(Math.abs(x), Math.abs(y));
      set(r + y, c + x, d !== 2 && d !== 4);
    }
  const spots = ALIGN[v - 1]!;
  for (const r of spots) for (const c of spots) {
    const last = spots.at(-1);
    if ((r === 6 && c === 6) || (r === 6 && c === last) || (r === last && c === 6)) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(r + y, c + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }
  const format = (mask: number): void => {
    let rem = mask; // level M is 00, so the five data bits are just the mask
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number): boolean => ((f >> i) & 1) === 1;
    for (let i = 0; i < 6; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
    set(n - 8, 8, true);
  };
  format(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    const info = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((info >> i) & 1) === 1;
      set(n - 11 + (i % 3), Math.floor(i / 3), dark);
      set(Math.floor(i / 3), n - 11 + (i % 3), dark);
    }
  }
  // Data runs up and down in pairs of columns, from the bottom right.
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const c = right - j;
      const r = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (!fixed[r]![c] && i < out.length * 8) {
        m[r]![c] = ((out[i >> 3]! >> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
  const flip = (mask: number): void => { for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fixed[r]![c] && MASKS[mask]!(r, c)) m[r]![c] = !m[r]![c]; };
  let best = 0;
  let low = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const p = penalty(m);
    if (p < low) [low, best] = [p, mask];
    flip(mask);
  }
  flip(best);
  format(best);
  return m;
}

/** A QR code as an SVG picture, with the quiet border scanners need. */
export function qrSvg(text: string, color = "#000000"): string {
  const m = qrCode(text);
  const size = m.length + 8;
  const path = m.flatMap((row, r) => row.flatMap((dark, c) => (dark ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="${/^#[0-9a-f]{6}$/i.test(color) ? color : "#000000"}" d="${path}"/></svg>`;
}
