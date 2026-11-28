/**
 * Hairline isometric drawings, generated from 3D coordinates so they stay true to scale.
 * One frame builder serves the sign-in print, the dashboard title block and each project card:
 * the building stands as far as the work has gone, the rest is dashed in as planned, and a tower
 * crane keeps lifting while the job is still running.
 */
import type { CSSProperties } from 'react';

const COS = Math.cos(Math.PI / 6), SIN = 0.5;
type P = [number, number, number];
type XY = readonly [number, number];
/** Isometric projection: x runs down-right, y down-left, z straight up. */
const iso = (s: number, ox = 0, oy = 0) => ([x, y, z]: P): XY => [ox + (x - y) * COS * s, oy + (x + y) * SIN * s - z * s];
const d = (pts: XY[], close = false) => `M${pts.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join('L')}${close ? 'Z' : ''}`;
const css = (o: Record<string, string | number>) => o as CSSProperties;

export interface DraftProps {
  /** How much of the building stands, 0 to 1. */
  progress: number;
  floors?: number;
  bx?: number;
  by?: number;
  crane?: boolean;
  grid?: boolean;
  dim?: boolean;
  /** A level line at the height reached, with this text beside it. */
  level?: string;
  /** Milliseconds between one line and the next as the drawing draws itself. */
  step?: number;
  scale?: number;
  className?: string;
}

/** A reinforced-concrete frame as far as it has been built, the rest dashed in, and a crane at work. */
export function SiteDraft({ progress, floors = 5, bx = 4, by = 3, crane = true, grid = false, dim = false, level, step = 16, scale = 13, className = '' }: DraftProps) {
  const s = scale, BAY = 4.2, FLOOR = 3.3;
  const W = bx * BAY, D = by * BAY, TOP = floors * FLOOR;
  const built = Math.max(0, Math.min(floors, (progress || 0) * floors));
  const full = Math.floor(built + 1e-6), part = built - full;
  const P0 = iso(s);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const fit = ([x, y]: XY) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  const P = (p: P) => { const q = P0(p); fit(q); return q; };

  const lines: { d: string; k: string }[] = [];
  const ghost: string[] = [];
  const pours: { d: string; f: number }[] = [];
  const add = (k: string, ...pts: P[]) => lines.push({ k, d: d(pts.map(P)) });

  // setting-out grid on the ground, a little wider than the building
  if (grid) {
    const G = 2.5;
    for (let i = 0; i <= bx; i++) add('grid', [i * BAY, -G, 0], [i * BAY, D + G, 0]);
    for (let j = 0; j <= by; j++) add('grid', [-G, j * BAY, 0], [W + G, j * BAY, 0]);
  } else {
    add('grid', [0, 0, 0], [W, 0, 0], [W, D, 0], [0, D, 0], [0, 0, 0]);
  }

  for (let f = 0; f < full; f++) {
    const z0 = f * FLOOR, z1 = (f + 1) * FLOOR;
    for (let i = 0; i <= bx; i++) for (let j = 0; j <= by; j++) add('col', [i * BAY, j * BAY, z0], [i * BAY, j * BAY, z1]);
    add('slab', [0, 0, z1], [W, 0, z1], [W, D, z1], [0, D, z1], [0, 0, z1]);
    add('edge', [0, D, z1 - 0.35], [W, D, z1 - 0.35], [W, 0, z1 - 0.35]);
    for (let i = 1; i < bx; i++) add('beam', [i * BAY, 0, z1], [i * BAY, D, z1]);
    for (let j = 1; j < by; j++) add('beam', [0, j * BAY, z1], [W, j * BAY, z1]);
    pours.push({ f, d: d([P([0, 0, z1]), P([W, 0, z1]), P([W, D, z1]), P([0, D, z1])], true) });
  }
  // the floor going up now: columns rise from the back corner forward, props under the next slab
  if (full < floors && part > 0.05) {
    const z0 = full * FLOOR, z1 = z0 + FLOOR;
    const cols: [number, number][] = [];
    for (let i = 0; i <= bx; i++) for (let j = 0; j <= by; j++) cols.push([i, j]);
    cols.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
    const n = Math.max(1, Math.round(part * cols.length));
    cols.slice(0, n).forEach(([i, j]) => add('col', [i * BAY, j * BAY, z0], [i * BAY, j * BAY, z1]));
    if (part > 0.4) { add('slab', [0, 0, z1], [Math.min(bx, 2) * BAY, 0, z1]); add('slab', [0, 0, z1], [0, D, z1]); }
    cols.slice(n, n + bx).forEach(([i, j]) => add('prop', [i * BAY, j * BAY, z0], [i * BAY, j * BAY, z0 + 1.4]));
  }
  // what is still to come, dashed in as the drawing shows it
  if (full < floors) {
    const zg = full * FLOOR;
    for (const [x, y] of [[0, D], [W, D], [W, 0]] as [number, number][]) ghost.push(d([P([x, y, zg]), P([x, y, TOP])]));
    for (let f = full + 1; f <= floors; f++) ghost.push(d([P([0, D, f * FLOOR]), P([W, D, f * FLOOR]), P([W, 0, f * FLOOR])]));
    ghost.push(d([P([0, 0, TOP]), P([W, 0, TOP]), P([W, D, TOP]), P([0, D, TOP])], true));
    ghost.push(d([P([0, 0, zg]), P([0, 0, TOP])]));
  }

  // tower crane beside the building, with a trolley that runs along the jib and a load that rises and falls
  let rig: null | { tx: number; ty: number; at: XY; cable: number; beacon: XY; tip: XY } = null;
  if (crane && progress < 1) {
    const cx = W + 3.2, cy = -2.6, mast = TOP + 6, jy = cy + 0.5;
    add('crane', [cx, cy, 0], [cx, cy, mast]);
    add('crane', [cx + 1, cy, 0], [cx + 1, cy, mast]);
    for (let z = 0; z < mast - 1; z += 2) add('crane', [cx, cy, z], [cx + 1, cy, z + 2]);
    add('crane', [cx - 21, jy, mast], [cx + 3, jy, mast]);
    add('crane', [cx + 0.5, jy, mast + 3], [cx - 21, jy, mast]);
    add('crane', [cx + 0.5, jy, mast + 3], [cx + 3, jy, mast]);
    add('crane', [cx + 1.6, jy, mast - 0.9], [cx + 3, jy, mast - 0.9], [cx + 3, jy, mast], [cx + 1.6, jy, mast]); // counterweight
    const a = P([cx - 4.5, jy, mast]), b = P([cx - 18, jy, mast]);
    const hookZ = Math.max(built * FLOOR + 3, 3);
    rig = { at: a, tx: b[0] - a[0], ty: b[1] - a[1], cable: (mast - hookZ) * s, beacon: P([cx + 0.5, jy, mast + 3]), tip: P([cx - 21, jy, mast]) };
  }

  // the dimension along the front and the level reached
  const dimA = P([0, D + 2.2, 0]), dimB = P([W, D + 2.2, 0]);
  // the level line runs out to the left, clear of the crane
  const lvlA = P([0, D, built * FLOOR]);
  const lvlB: XY = [lvlA[0] - 2.4 * s, lvlA[1]];
  if (level) { fit(lvlB); fit([lvlB[0] - level.length * 6.6 - 8, lvlB[1]]); }

  const pad = 10;
  const vb = `${(x0 - pad).toFixed(0)} ${(y0 - pad).toFixed(0)} ${(x1 - x0 + 2 * pad).toFixed(0)} ${(y1 - y0 + 2 * pad).toFixed(0)}`;
  const done = lines.length * step + 900; // when the last line has finished drawing, in ms
  const L = iso(s);
  const box = (pts: P[]) => d(pts.map(L), true);

  return (
    <svg className={`draft ${className}`} viewBox={vb} aria-hidden focusable="false" style={css({ '--step': `${step}ms`, '--done': `${done}ms` })}>
      {pours.map((p) => <path key={`p${p.f}`} d={p.d} className="pour" style={css({ '--f': p.f })} />)}
      {ghost.map((g, i) => <path key={`g${i}`} d={g} className="ghost" />)}
      {lines.map((l, i) => <path key={i} d={l.d} className={`ln ${l.k}`} pathLength={1} style={css({ '--i': i })} />)}
      {dim && (
        <g className="dim">
          <path d={d([dimA, dimB])} pathLength={1} className="ln" style={css({ '--i': lines.length })} />
          <text x={(dimA[0] + dimB[0]) / 2} y={(dimA[1] + dimB[1]) / 2 + 16}>{W.toFixed(1)} m</text>
        </g>
      )}
      {level && (
        <g className="level">
          <path d={d([lvlA, lvlB])} />
          <circle cx={lvlA[0]} cy={lvlA[1]} r={2.6} />
          <text x={lvlB[0] - 6} y={lvlB[1] + 4}>{level}</text>
        </g>
      )}
      {rig && (
        <g className="rig">
          <g transform={`translate(${rig.at[0].toFixed(1)} ${rig.at[1].toFixed(1)})`}>
            <g className="trolley" style={css({ '--tx': `${rig.tx.toFixed(1)}px`, '--ty': `${rig.ty.toFixed(1)}px` })}>
              <path className="carriage" d={box([[-0.6, -0.4, 0], [0.6, -0.4, 0], [0.6, -0.4, -0.5], [-0.6, -0.4, -0.5]])} />
              <line className="cable" x1={0} y1={0} x2={0} y2={rig.cable} />
              <g className="load" style={css({ '--L': `${rig.cable.toFixed(1)}px` })}>
                <g transform={`translate(0 ${rig.cable.toFixed(1)})`}>
                  <path className="sling" d={d([L([-1.3, 0, -0.9]), [0, 0], L([1.3, 0, -0.9])])} />
                  <path className="f-top" d={box([[-1.5, -0.35, -0.9], [1.5, -0.35, -0.9], [1.5, 0.35, -0.9], [-1.5, 0.35, -0.9]])} />
                  <path className="f-side" d={box([[-1.5, 0.35, -0.9], [1.5, 0.35, -0.9], [1.5, 0.35, -1.6], [-1.5, 0.35, -1.6]])} />
                  <path className="f-end" d={box([[1.5, -0.35, -0.9], [1.5, 0.35, -0.9], [1.5, 0.35, -1.6], [1.5, -0.35, -1.6]])} />
                </g>
              </g>
            </g>
          </g>
          <circle className="beacon" cx={rig.beacon[0]} cy={rig.beacon[1]} r={2.4} />
          <circle className="beacon late" cx={rig.tip[0]} cy={rig.tip[1]} r={2} />
        </g>
      )}
    </svg>
  );
}

/** The sign-in print: five floors, the top one going up, on its setting-out grid. */
export function BuildingDraft() {
  return <SiteDraft progress={0.86} grid dim step={16} />;
}

/** A pallet with two cartons and an open one: the empty-state figure. The cartons settle onto the pallet. */
export function EmptyArt() {
  const P = iso(9, 70, 52);
  const box = (x: number, y: number, z: number, w: number, dd: number, h: number, cls = 'box', n = 0) => {
    const top = [P([x, y, z + h]), P([x + w, y, z + h]), P([x + w, y + dd, z + h]), P([x, y + dd, z + h])];
    const left = [P([x, y + dd, z]), P([x + w, y + dd, z]), P([x + w, y + dd, z + h]), P([x, y + dd, z + h])];
    const right = [P([x + w, y, z]), P([x + w, y + dd, z]), P([x + w, y + dd, z + h]), P([x + w, y, z + h])];
    return (
      <g className={cls} style={css({ '--n': n })}>
        <path className="f-left" d={d(left, true)} />
        <path className="f-right" d={d(right, true)} />
        <path className="f-top" d={d(top, true)} />
      </g>
    );
  };
  return (
    <svg className="empty-art" viewBox="0 0 140 104" aria-hidden focusable="false">
      {box(0, 0, 0, 7, 7, 0.7, 'pallet')}
      {box(0.4, 0.4, 0.7, 3.1, 3.1, 2.6, 'box', 1)}
      {box(3.6, 0.4, 0.7, 3, 3, 2.6, 'box', 2)}
      {/* the front carton stands open and empty */}
      <g className="box open" style={css({ '--n': 3 })}>
        <path className="inside" d={d([P([0.5, 3.8, 0.7]), P([3.4, 3.8, 0.7]), P([3.4, 3.8, 3.1]), P([0.5, 3.8, 3.1])], true)} />
        <path className="inside" d={d([P([0.5, 3.8, 0.7]), P([0.5, 6.6, 0.7]), P([0.5, 6.6, 3.1]), P([0.5, 3.8, 3.1])], true)} />
        <path className="f-left" d={d([P([0.5, 6.6, 0.7]), P([3.4, 6.6, 0.7]), P([3.4, 6.6, 3.1]), P([0.5, 6.6, 3.1])], true)} />
        <path className="f-right" d={d([P([3.4, 3.8, 0.7]), P([3.4, 6.6, 0.7]), P([3.4, 6.6, 3.1]), P([3.4, 3.8, 3.1])], true)} />
        <path className="flap" d={d([P([0.5, 6.6, 3.1]), P([3.4, 6.6, 3.1]), P([3.4, 7.9, 4.2]), P([0.5, 7.9, 4.2])], true)} />
        <path className="flap" d={d([P([3.4, 3.8, 3.1]), P([3.4, 6.6, 3.1]), P([4.7, 6.6, 4.1]), P([4.7, 3.8, 4.1])], true)} />
      </g>
    </svg>
  );
}
