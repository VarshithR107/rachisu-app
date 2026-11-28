/**
 * Hairline isometric drawings, generated from 3D coordinates so they stay true to scale.
 * The sign-in print draws a building frame line by line; empty states get a pallet of stores.
 */

const COS = Math.cos(Math.PI / 6), SIN = 0.5;
type P = [number, number, number];
/** Isometric projection: x runs down-right, y down-left, z straight up. */
const iso = (s: number, ox: number, oy: number) => ([x, y, z]: P) => [ox + (x - y) * COS * s, oy + (x + y) * SIN * s - z * s] as const;
const d = (pts: (readonly [number, number])[], close = false) => `M${pts.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join('L')}${close ? 'Z' : ''}`;

/**
 * A reinforced-concrete frame going up: setting-out grid, columns, slabs, a half-built top
 * floor and a tower crane. Each line draws in turn, as a drawing comes before a building.
 */
export function BuildingDraft() {
  const P = iso(13, 235, 250);
  const BX = 4, BY = 3, BAY = 4.2, FLOOR = 3.3, FLOORS = 5;
  const W = BX * BAY, D = BY * BAY;
  const lines: { d: string; k: string }[] = [];
  const add = (k: string, ...pts: P[]) => lines.push({ k, d: d(pts.map(P)) });

  // setting-out grid on the ground, a little wider than the building
  const G = 2.5;
  for (let i = 0; i <= BX; i++) add('grid', [i * BAY, -G, 0], [i * BAY, D + G, 0]);
  for (let j = 0; j <= BY; j++) add('grid', [-G, j * BAY, 0], [W + G, j * BAY, 0]);

  for (let f = 0; f < FLOORS; f++) {
    const z0 = f * FLOOR, z1 = (f + 1) * FLOOR;
    const top = f === FLOORS - 1;
    // the top floor is still going up: only the back corner columns stand at full height
    for (let i = 0; i <= BX; i++) for (let j = 0; j <= BY; j++) {
      if (top && i > 1 && j > 0) continue;
      add('col', [i * BAY, j * BAY, z0], [i * BAY, j * BAY, z1]);
    }
    if (top) {
      add('slab', [0, 0, z1], [2 * BAY, 0, z1]);
      add('slab', [0, 0, z1], [0, D, z1]);
      continue;
    }
    // slab edge, with a thickness line so it reads as concrete
    add('slab', [0, 0, z1], [W, 0, z1], [W, D, z1], [0, D, z1], [0, 0, z1]);
    add('edge', [0, D, z1 - 0.35], [W, D, z1 - 0.35], [W, 0, z1 - 0.35]);
    // beams across the slab on the column lines
    for (let i = 1; i < BX; i++) add('beam', [i * BAY, 0, z1], [i * BAY, D, z1]);
    for (let j = 1; j < BY; j++) add('beam', [0, j * BAY, z1], [W, j * BAY, z1]);
  }
  // shuttering props under the open top floor
  for (let i = 2; i <= BX; i++) add('prop', [i * BAY, D, (FLOORS - 1) * FLOOR], [i * BAY, D, (FLOORS - 1) * FLOOR + 1.4]);

  // tower crane beside the building
  const cx = W + 3.2, cy = -2.6, mast = FLOORS * FLOOR + 6;
  add('crane', [cx, cy, 0], [cx, cy, mast]);
  add('crane', [cx + 1, cy, 0], [cx + 1, cy, mast]);
  for (let z = 0; z < mast - 1; z += 2) add('crane', [cx, cy, z], [cx + 1, cy, z + 2]);
  add('crane', [cx - 21, cy + 0.5, mast], [cx + 3, cy + 0.5, mast]);
  add('crane', [cx + 0.5, cy + 0.5, mast + 3], [cx - 21, cy + 0.5, mast]);
  add('crane', [cx + 0.5, cy + 0.5, mast + 3], [cx + 3, cy + 0.5, mast]);
  add('hook', [cx - 13, cy + 0.5, mast], [cx - 13, cy + 0.5, mast - 7]);

  return (
    <svg className="draft" viewBox="0 0 520 520" aria-hidden focusable="false">
      {lines.map((l, i) => (
        <path key={i} d={l.d} className={`ln ${l.k}`} pathLength={1} style={{ ['--i' as any]: i }} />
      ))}
      {/* a dimension line along the front: the drawing's one written figure */}
      <g className="dim">
        <path d={d([P([0, D + 2.2, 0]), P([W, D + 2.2, 0])])} pathLength={1} className="ln" style={{ ['--i' as any]: lines.length }} />
        <text x={(P([0, D + 2.2, 0])[0] + P([W, D + 2.2, 0])[0]) / 2} y={(P([0, D + 2.2, 0])[1] + P([W, D + 2.2, 0])[1]) / 2 + 16}>{(W).toFixed(1)} m</text>
      </g>
    </svg>
  );
}

/** A pallet with two cartons and an open one: the empty-state figure. */
export function EmptyArt() {
  const P = iso(9, 70, 52);
  const box = (x: number, y: number, z: number, w: number, dd: number, h: number, cls = 'box') => {
    const top = [P([x, y, z + h]), P([x + w, y, z + h]), P([x + w, y + dd, z + h]), P([x, y + dd, z + h])];
    const left = [P([x, y + dd, z]), P([x + w, y + dd, z]), P([x + w, y + dd, z + h]), P([x, y + dd, z + h])];
    const right = [P([x + w, y, z]), P([x + w, y + dd, z]), P([x + w, y + dd, z + h]), P([x + w, y, z + h])];
    return (
      <g className={cls}>
        <path className="f-left" d={d(left, true)} />
        <path className="f-right" d={d(right, true)} />
        <path className="f-top" d={d(top, true)} />
      </g>
    );
  };
  return (
    <svg className="empty-art" viewBox="0 0 140 104" aria-hidden focusable="false">
      {box(0, 0, 0, 7, 7, 0.7, 'pallet')}
      {box(0.4, 0.4, 0.7, 3.1, 3.1, 2.6)}
      {box(3.6, 0.4, 0.7, 3, 3, 2.6)}
      {/* the front carton stands open and empty */}
      <g className="box open">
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
