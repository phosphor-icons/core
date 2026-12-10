/**
 * Contour directions of the flattened assets.
 *
 * A non-zero fill does not care which way a contour runs, but font
 * renderers that embolden glyphs do. macOS font smoothing pushes every
 * contour of a glyph outward along its direction, so in a font made from
 * these assets a contour wound against the rest of its glyph is pushed
 * inward and drawn thinner: the two arrows of `arrows-counter-clockwise`
 * come out at 0.78 and 1.22 times their line width.
 *
 * `orientSvg` puts every outer contour clockwise and every hole
 * counter-clockwise, as they appear on screen (which is TrueType's
 * convention once a font tool flips the y axis). Only the order of a
 * subpath's segments changes, never a point, and a reversed subpath keeps
 * its first point, so a relative moveto after it still lands where it did.
 * Each rewritten path is checked to fill the same points as before
 * (non-zero), or it throws.
 */
type Point = { x: number; y: number };

type Segment =
  | { kind: "L"; from: Point; to: Point }
  | { kind: "C"; from: Point; c1: Point; c2: Point; to: Point }
  | { kind: "Q"; from: Point; c: Point; to: Point }
  | {
      kind: "A";
      from: Point;
      rx: number;
      ry: number;
      rotation: number;
      large: boolean;
      sweep: boolean;
      to: Point;
    };

type Subpath = {
  /** Where the subpath's commands start in the path data. */
  at: number;
  /** The subpath as written, up to where the next one starts. */
  source: string;
  start: Point;
  segments: Segment[];
  closed: boolean;
};

const PARAMS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/** Splits path data into subpaths, each with absolute segments. */
export function parsePath(d: string): Subpath[] {
  const commandExpr = /([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g;
  const subpaths: Subpath[] = [];
  let current: Subpath | undefined;
  let point: Point = { x: 0, y: 0 };
  let lastCubic: Point | null = null;
  let lastQuad: Point | null = null;

  const open = (at: number): Subpath => {
    const subpath: Subpath = {
      at,
      source: "",
      start: { ...point },
      segments: [],
      closed: false,
    };
    subpaths.push(subpath);
    return subpath;
  };

  for (const match of d.matchAll(commandExpr)) {
    const letter = match[1];
    const upper = letter.toUpperCase();
    const relative = letter !== upper;
    const at = match.index ?? 0;

    if (upper === "Z") {
      if (current) {
        current.closed = true;
        point = { ...current.start };
      }
      current = undefined;
      lastCubic = lastQuad = null;
      continue;
    }

    const numbers = readNumbers(match[2], upper);
    const count = PARAMS[upper];
    for (let i = 0; i + count <= numbers.length; i += count) {
      const n = numbers.slice(i, i + count);
      const base = relative ? point : { x: 0, y: 0 };
      const abs = (x: number, y: number): Point => ({
        x: base.x + x,
        y: base.y + y,
      });
      // Pairs after a moveto's first are linetos.
      const command = upper === "M" && i > 0 ? "L" : upper;

      if (command === "M") {
        point = abs(n[0], n[1]);
        current = open(at);
        lastCubic = lastQuad = null;
        continue;
      }
      // After a closepath with no moveto, a new subpath starts where the
      // last one did.
      current ??= open(at);
      const from = { ...point };
      switch (command) {
        case "L":
          point = abs(n[0], n[1]);
          current.segments.push({ kind: "L", from, to: point });
          lastCubic = lastQuad = null;
          break;
        case "H":
          point = { x: relative ? point.x + n[0] : n[0], y: point.y };
          current.segments.push({ kind: "L", from, to: point });
          lastCubic = lastQuad = null;
          break;
        case "V":
          point = { x: point.x, y: relative ? point.y + n[0] : n[0] };
          current.segments.push({ kind: "L", from, to: point });
          lastCubic = lastQuad = null;
          break;
        case "C":
        case "S": {
          const c1: Point =
            command === "C"
              ? abs(n[0], n[1])
              : lastCubic
              ? { x: 2 * from.x - lastCubic.x, y: 2 * from.y - lastCubic.y }
              : from;
          const rest = command === "C" ? n.slice(2) : n;
          const c2 = abs(rest[0], rest[1]);
          point = abs(rest[2], rest[3]);
          current.segments.push({ kind: "C", from, c1, c2, to: point });
          lastCubic = c2;
          lastQuad = null;
          break;
        }
        case "Q":
        case "T": {
          const c: Point =
            command === "Q"
              ? abs(n[0], n[1])
              : lastQuad
              ? { x: 2 * from.x - lastQuad.x, y: 2 * from.y - lastQuad.y }
              : from;
          const end = command === "Q" ? n.slice(2) : n;
          point = abs(end[0], end[1]);
          current.segments.push({ kind: "Q", from, c, to: point });
          lastQuad = c;
          lastCubic = null;
          break;
        }
        case "A":
          point = abs(n[5], n[6]);
          current.segments.push({
            kind: "A",
            from,
            rx: Math.abs(n[0]),
            ry: Math.abs(n[1]),
            rotation: n[2],
            large: n[3] !== 0,
            sweep: n[4] !== 0,
            to: point,
          });
          lastCubic = lastQuad = null;
          break;
      }
    }
  }

  subpaths.forEach((subpath, i) => {
    subpath.source = d.slice(subpath.at, subpaths[i + 1]?.at ?? d.length);
  });
  return subpaths;
}

/** Reads a command's numbers, including arc flags written without commas. */
function readNumbers(text: string, command: string): number[] {
  if (command !== "A") {
    return (text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);
  }
  const numbers: number[] = [];
  let rest = text;
  const numberExpr = /^[\s,]*(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)/i;
  const flagExpr = /^[\s,]*([01])/;
  for (let i = 0; rest.trim().length > 0; i = (i + 1) % 7) {
    const match = (i === 3 || i === 4 ? flagExpr : numberExpr).exec(rest);
    if (!match) break;
    numbers.push(Number(match[1]));
    rest = rest.slice(match[0].length);
  }
  return numbers;
}

const STEPS = 16;

/** Points along a segment, excluding its start. */
function flatten(segment: Segment): Point[] {
  const points: Point[] = [];
  switch (segment.kind) {
    case "L":
      return [segment.to];
    case "C": {
      const { from: a, c1: b, c2: c, to: d } = segment;
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        const u = 1 - t;
        points.push({
          x:
            u * u * u * a.x +
            3 * u * u * t * b.x +
            3 * u * t * t * c.x +
            t * t * t * d.x,
          y:
            u * u * u * a.y +
            3 * u * u * t * b.y +
            3 * u * t * t * c.y +
            t * t * t * d.y,
        });
      }
      return points;
    }
    case "Q": {
      const { from: a, c: b, to: c } = segment;
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        const u = 1 - t;
        points.push({
          x: u * u * a.x + 2 * u * t * b.x + t * t * c.x,
          y: u * u * a.y + 2 * u * t * b.y + t * t * c.y,
        });
      }
      return points;
    }
    case "A":
      return flattenArc(segment);
  }
}

/** An arc's points, by the endpoint-to-centre conversion of SVG 1.1 F.6.5. */
function flattenArc(arc: Extract<Segment, { kind: "A" }>): Point[] {
  const { from: p1, to: p2 } = arc;
  let { rx, ry } = arc;
  if (rx === 0 || ry === 0 || (p1.x === p2.x && p1.y === p2.y)) return [p2];
  const phi = (arc.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p1.x - p2.x) / 2;
  const dy = (p1.y - p2.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const sign = arc.large === arc.sweep ? -1 : 1;
  const k = sign * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p1.x + p2.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p1.y + p2.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry
  );
  if (!arc.sweep && delta > 0) delta -= 2 * Math.PI;
  if (arc.sweep && delta < 0) delta += 2 * Math.PI;
  const points: Point[] = [];
  for (let i = 1; i < STEPS; i++) {
    const t = theta + (delta * i) / STEPS;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    points.push({ x: cos * x - sin * y + cx, y: sin * x + cos * y + cy });
  }
  points.push(p2);
  return points;
}

function polygonOf(subpath: Subpath): Point[] {
  const polygon = [subpath.start];
  for (const segment of subpath.segments) polygon.push(...flatten(segment));
  return polygon;
}

/** Twice the signed area: positive for clockwise on screen (y down). */
function area(polygon: Point[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

const boxes = new WeakMap<Point[], Box>();

function boxOf(polygon: Point[]): Box {
  let box = boxes.get(polygon);
  if (!box) {
    const xs = polygon.map((p) => p.x);
    const ys = polygon.map((p) => p.y);
    box = {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    };
    boxes.set(polygon, box);
  }
  return box;
}

function winding(polygons: Point[][], p: Point): number {
  let total = 0;
  for (const polygon of polygons) {
    // Only edges level with the point and to its right can count.
    const box = boxOf(polygon);
    if (p.y < box.minY || p.y >= box.maxY || p.x > box.maxX) continue;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      const left = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
      if (a.y <= p.y && b.y > p.y && left > 0) total++;
      if (b.y <= p.y && a.y > p.y && left < 0) total--;
    }
  }
  return total;
}

/** How many other contours each contour lies in, by most of its points. */
function depths(polygons: Point[][]): number[] {
  return polygons.map((polygon, i) => {
    let depth = 0;
    polygons.forEach((other, j) => {
      if (i === j) return;
      const a = boxOf(polygon);
      const b = boxOf(other);
      if (a.minX > b.maxX || a.maxX < b.minX) return;
      if (a.minY > b.maxY || a.maxY < b.minY) return;
      const inside = polygon.filter((p) => winding([other], p) !== 0).length;
      if (inside * 2 > polygon.length) depth++;
    });
    return depth;
  });
}

const format = (n: number) => {
  const rounded = Math.round(n * 1000) / 1000;
  return (Object.is(rounded, -0) ? 0 : rounded).toString();
};

const pair = (p: Point) => `${format(p.x)}${p.y < 0 ? "" : ","}${format(p.y)}`;

const same = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** The subpath run backwards from its own start, in absolute commands. */
function reversed(subpath: Subpath): string {
  const segments: Segment[] = [...subpath.segments];
  const last = segments.length ? segments[segments.length - 1].to : null;
  if (last && !same(last, subpath.start)) {
    // The closepath's implied line becomes an explicit first segment.
    segments.push({ kind: "L", from: last, to: subpath.start });
  }
  let out = `M${pair(subpath.start)}`;
  const backwards = segments.reverse();
  // The closepath draws a last straight line back to the start itself.
  if (backwards.length > 1 && backwards[backwards.length - 1].kind === "L") {
    backwards.pop();
  }
  for (const segment of backwards) {
    switch (segment.kind) {
      case "L":
        if (format(segment.from.x) === format(segment.to.x)) {
          out += `V${format(segment.from.y)}`;
        } else if (format(segment.from.y) === format(segment.to.y)) {
          out += `H${format(segment.from.x)}`;
        } else {
          out += `L${pair(segment.from)}`;
        }
        break;
      case "C":
        out += `C${pair(segment.c2)},${pair(segment.c1)},${pair(segment.from)}`;
        break;
      case "Q":
        out += `Q${pair(segment.c)},${pair(segment.from)}`;
        break;
      case "A":
        out +=
          `A${format(segment.rx)},${format(segment.ry)},` +
          `${format(segment.rotation)},${segment.large ? 1 : 0},` +
          `${segment.sweep ? 0 : 1},${pair(segment.from)}`;
        break;
    }
  }
  return out + "Z";
}

export type OrientResult = { d: string; reversed: number };

/**
 * Reorients the subpaths of one path's data. Throws if the result would
 * fill differently.
 */
export function orientPath(d: string): OrientResult {
  const subpaths = parsePath(d);
  const polygons = subpaths.map(polygonOf);
  const levels = depths(polygons);
  let count = 0;
  const parts = subpaths.map((subpath, i) => {
    const a = area(polygons[i]);
    // A contour with no inside, or one that is left open, is left alone.
    if (Math.abs(a) < 1e-3 || !subpath.closed) return subpath.source;
    const outer = levels[i] % 2 === 0;
    if (a > 0 === outer) return subpath.source;
    count++;
    // An absolute moveto to the same start: a relative moveto after this
    // subpath is relative to its start, which has not moved.
    return reversed(subpath);
  });
  if (count === 0) return { d, reversed: 0 };
  const result = parts.join("");
  assertSameFill(d, result);
  return { d: result, reversed: count };
}

const GRID = 64;

function assertSameFill(before: string, after: string) {
  const a = parsePath(before).map(polygonOf);
  const b = parsePath(after).map(polygonOf);
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      // Off the half-unit lattice the outlines are drawn on.
      const p = { x: ((i + 0.37) * 256) / GRID, y: ((j + 0.29) * 256) / GRID };
      const differs = (winding(a, p) !== 0) !== (winding(b, p) !== 0);
      // A point on an edge may fall either way once numbers are rounded.
      if (differs && !nearEdge(a, p)) {
        throw new Error(`fill differs at ${format(p.x)},${format(p.y)}`);
      }
    }
  }
}

function nearEdge(polygons: Point[][], p: Point): boolean {
  return polygons.some((polygon) =>
    polygon.some((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = dx * dx + dy * dy;
      const t =
        length === 0
          ? 0
          : Math.max(
              0,
              Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)
            );
      return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) < 0.01;
    })
  );
}

/** Reorients every path of an SVG file's source. */
export function orientSvg(svg: string): { svg: string; reversed: number } {
  let total = 0;
  const out = svg.replace(
    /(<path\b[^>]*?\sd=")([^"]*)(")/g,
    (_, pre, d, post) => {
      const { d: oriented, reversed } = orientPath(d);
      total += reversed;
      return pre + oriented + post;
    }
  );
  return { svg: out, reversed: total };
}
