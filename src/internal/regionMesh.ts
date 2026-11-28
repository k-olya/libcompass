import { vec3, type ReadonlyVec3 } from 'gl-matrix';
import type { Point } from '../Point.js';
import type { SurfaceRegion, SurfaceTrim } from '../SurfaceRegion.js';
import type { Vertex } from '../Vertex.js';
import { TRIANGULATION_RESOLUTION } from '../triangulation.js';
import { triangulatePolygon } from './polygon.js';
import type { Tessellation } from './Tessellation.js';
import { legalizeTriangles } from './legalizeTriangles.js';
import { surfaceFrame } from './surfaceGeometry.js';

function chordDistance(point: ReadonlyVec3, start: ReadonlyVec3, end: ReadonlyVec3): number {
  const direction = vec3.subtract([0, 0, 0], end, start), lengthSquared = vec3.squaredLength(direction);
  const t = lengthSquared ? Math.max(0, Math.min(1, vec3.dot(vec3.subtract([0, 0, 0], point, start), direction) / lengthSquared)) : 0;
  return vec3.distance(point, vec3.scaleAndAdd([0, 0, 0], start, direction, t));
}

/** Conforming adaptive tessellation of retained UV polygons; the optional visitor preserves native UVs for analysis. */
export function regionMesh(region: SurfaceRegion, context: Tessellation,
  onTriangle?: (vertices: readonly { uv: Point; point: Vertex }[]) => void): Float32Array {
  const output: number[] = [];
  // Adjacent retained charts share trim events, including internal chart seams.
  // Independent root lifts can differ by a few ulps. Share their sampled world
  // vertex even when one chart reaches the event through a different curve.
  const corners = new Map<string, { uv: Point; point: Vertex }[]>();
  const normalize = (uv: Point): Point => ({
    x: region.periodicU && Math.abs(uv.x - Math.round(uv.x)) < 1e-8 ? 0 : uv.x,
    y: region.periodicV && Math.abs(uv.y - Math.round(uv.y)) < 1e-8 ? 0 : uv.y,
  });
  const shared = (uv: Point): Vertex | undefined => {
    const p = normalize(uv), x = Math.floor(p.x / 1e-8), y = Math.floor(p.y / 1e-8);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const found = corners.get(`${x + i},${y + j}`)?.find(other => Math.hypot(other.uv.x - p.x, other.uv.y - p.y) < 1e-8);
      if (found) return found.point;
    }
  };
  const trims = region.regions.flatMap(chart => [chart.outer, ...(chart.holes ?? [])].flat());
  for (const trim of trims) context.request(trim.boundary, [trim.start ?? 0, trim.end ?? 1]);
  // Prefer physical boundary coordinates, which neighboring surfaces also use.
  for (const trim of [...trims].sort((a, b) => Number(a.physical === false) - Number(b.physical === false))) {
    const parameters = context.parameters(trim.boundary), vertices = context.vertices(trim.boundary);
    for (const t of [trim.start ?? 0, trim.end ?? 1]) {
      const uv = normalize(trim.at(t));
      if (shared(uv)) continue;
      const index = parameters.reduce((best, value, i) => Math.abs(value - t) < Math.abs(parameters[best] - t) ? i : best, 0);
      const key = `${Math.floor(uv.x / 1e-8)},${Math.floor(uv.y / 1e-8)}`;
      corners.set(key, [...corners.get(key) ?? [], { uv, point: vertices[index] }]);
    }
  }
  for (const chart of region.regions) {
    const uses = [chart.outer, ...(chart.holes ?? [])];
    for (const loop of uses) for (const trim of loop) context.request(trim.boundary, [trim.start ?? 0, trim.end ?? 1]);
    const points: { uv: Point; point: Vertex }[] = [];
    const polygon = (loop: readonly SurfaceTrim[]): Point[] => {
      const segments = loop.map(trim => {
        const parameters = context.parameters(trim.boundary), samples = context.vertices(trim.boundary);
        let entries = parameters.flatMap((t, i) => t >= (trim.start ?? 0) - 1e-10 && t <= (trim.end ?? 1) + 1e-10
          ? [{ uv: trim.at(t), point: samples[i] }] : []);
        if (trim.reversed) entries = entries.reverse();
        const seam = (['x', 'y'] as const).some((axis, i) => (i ? region.surface.periodicV : region.surface.periodicU)
          && entries.length > 0 && [0, 1].some(value => entries.every(entry => entry.uv[axis] === value)));
        return { trim, entries, seam };
      });
      // Chart seams and physical trims meet at the same mathematical point.
      // Use the shared physical sample at that corner, including across seams;
      // reevaluation can differ by roundoff (for example cos(PI / 2) versus 0).
      const entries = segments.flatMap(({ trim, entries }, i) => {
        const previous = segments[(i + segments.length - 1) % segments.length];
        if (trim.physical === false && (previous.trim.physical !== false || previous.seam) && entries.length) entries[0].point = previous.entries.at(-1)!.point;
        return entries.slice(0, -1).map(entry => ({ uv: entry.uv, point: shared(entry.uv) ?? entry.point }));
      });
      // A finer sampler can revisit a sewn trim endpoint within chart roundoff.
      // It is one topological station, not a tiny overlapping polygon edge.
      const same = (a: typeof entries[number], b: typeof entries[number]) => a.point === b.point
        && Math.hypot(a.uv.x - b.uv.x, a.uv.y - b.uv.y) < 1e-8;
      const distinct = entries.filter((entry, i) => !i || !same(entry, entries[i - 1]));
      if (distinct.length > 1 && same(distinct[0], distinct.at(-1)!)) distinct.pop();
      points.push(...distinct); return distinct.map(entry => entry.uv);
    };
    const polygons = uses.map(polygon);
    let triangles: number[];
    try { triangles = triangulatePolygon(polygons, 1e-14); }
    catch (cause) { throw new RangeError('Retained surface trim could not be triangulated', { cause }); }
    const boundary = new Set<string>();
    const key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;
    let offset = 0;
    for (const loop of polygons) {
      for (let i = 0; i < loop.length; i++) boundary.add(key(offset + i, offset + (i + 1) % loop.length));
      offset += loop.length;
    }
    const evaluated = (uv: Point) => region.at(uv.x, uv.y);
    const { du, dv, normal } = surfaceFrame(region.surface, { x: 0.5, y: 0.5 });
    const uScale = vec3.length(du), shear = vec3.dot(du, dv) / uScale;
    let metric: [number, number, number] = [uScale, shear, vec3.length(vec3.cross([0, 0, 0], du, dv)) / uScale];
    // Optimize normal deviation, allowing long triangles along straight surface
    // directions. A world-length metric still over-refines cylinders axially.
    const h = 1e-3, center = evaluated({ x: 0.5, y: 0.5 }).position;
    const height = (u: number, v: number) => vec3.dot(vec3.subtract([0, 0, 0], region.at(u, v).position, center), normal);
    const e = (height(0.5 + h, 0.5) + height(0.5 - h, 0.5)) / (h * h);
    const g = (height(0.5, 0.5 + h) + height(0.5, 0.5 - h)) / (h * h);
    const f = (height(0.5 + h, 0.5 + h) - height(0.5 + h, 0.5 - h) - height(0.5 - h, 0.5 + h) + height(0.5 - h, 0.5 - h)) / (4 * h * h);
    const spread = Math.hypot(e - g, 2 * f), eigenvalues = [(e + g + spread) / 2, (e + g - spread) / 2].map(Math.abs);
    const maximum = Math.max(...eigenvalues);
    if (maximum > Math.max(vec3.length(du), vec3.length(dv)) * 1e-7) {
      // Bound the metric's condition number where a principal curvature is zero.
      const [first, second] = eigenvalues.map(value => Math.max(value, maximum * 1e-4));
      const rotationRAD = Math.atan2(2 * f, e - g) / 2, c = Math.cos(rotationRAD), s = Math.sin(rotationRAD);
      const a = first * c * c + second * s * s, b = (first - second) * c * s, d = first * s * s + second * c * c;
      metric = [Math.sqrt(a), b / Math.sqrt(a), Math.sqrt(Math.max(0, d - b * b / a))];
    }
    let converged = false;
    for (let pass = 0; pass < 24; pass++) {
      legalizeTriangles(triangles, points, metric);
      if (triangles.length > 3_000_000) throw new RangeError('Trimmed surface exceeds the tessellation budget');
      const split = new Map<string, number>(), centers = new Map<number, number>();
      const middle = (a: number, b: number): number => {
        const k = key(a, b), previous = split.get(k);
        if (previous !== undefined) return previous;
        const uv = { x: (points[a].uv.x + points[b].uv.x) / 2, y: (points[a].uv.y + points[b].uv.y) / 2 };
        const index = points.length; points.push({ uv, point: evaluated(uv) }); split.set(k, index); return index;
      };
      for (let i = 0; i < triangles.length; i += 3) {
        const ids = triangles.slice(i, i + 3);
        const [a, b, c] = ids.map(id => points[id].point.position);
        const normal = vec3.cross([0, 0, 0], vec3.subtract([0, 0, 0], b, a), vec3.subtract([0, 0, 0], c, a)), area = vec3.length(normal);
        // Refine normal deviation, not tangential drift caused by a nonlinear
        // chart. Fixed boundary samples cannot resolve that parameter drift.
        const deviation = (point: ReadonlyVec3) => area ? Math.abs(vec3.dot(vec3.subtract([0, 0, 0], point, a), normal)) / area
          : Math.min(chordDistance(point, a, b), chordDistance(point, b, c), chordDistance(point, c, a));
        for (let j = 0; j < 3; j++) {
          const a = ids[j], b = ids[(j + 1) % 3];
          if (boundary.has(key(a, b))) continue;
          const uv = { x: (points[a].uv.x + points[b].uv.x) / 2, y: (points[a].uv.y + points[b].uv.y) / 2 };
          if (deviation(evaluated(uv).position) > TRIANGULATION_RESOLUTION) middle(a, b);
        }
        const uv = { x: ids.reduce((sum, id) => sum + points[id].uv.x, 0) / 3, y: ids.reduce((sum, id) => sum + points[id].uv.y, 0) / 3 };
        const center = evaluated(uv);
        if (deviation(center.position) > TRIANGULATION_RESOLUTION) {
          const index = points.length; points.push({ uv, point: center }); centers.set(i, index);
        }
      }
      if (!split.size && !centers.size) { converged = true; break; }
      const next: number[] = [];
      for (let i = 0; i < triangles.length; i += 3) {
        const [a, b, c] = triangles.slice(i, i + 3), ab = split.get(key(a, b)), bc = split.get(key(b, c)), ca = split.get(key(c, a));
        const ring = [a, ...(ab === undefined ? [] : [ab]), b, ...(bc === undefined ? [] : [bc]), c, ...(ca === undefined ? [] : [ca])];
        let center = centers.get(i);
        if (ring.length === 3 && center === undefined) { next.push(a, b, c); continue; }
        if (ring.length === 4 && center === undefined) {
          // Split from the inserted midpoint to the opposite corner.
          if (ab !== undefined) next.push(a, ab, c, ab, b, c);
          else if (bc !== undefined) next.push(b, bc, a, bc, c, a);
          else next.push(c, ca!, b, ca!, a, b);
          continue;
        }
        if (center === undefined) {
          const uv = { x: (points[a].uv.x + points[b].uv.x + points[c].uv.x) / 3, y: (points[a].uv.y + points[b].uv.y + points[c].uv.y) / 3 };
          center = points.length; points.push({ uv, point: evaluated(uv) });
        }
        for (let j = 0; j < ring.length; j++) next.push(ring[j], ring[(j + 1) % ring.length], center);
      }
      triangles = next;
    }
    if (!converged) throw new RangeError('Trimmed surface tessellation did not converge');
    for (const entry of points) entry.point = shared(entry.uv) ?? entry.point;
    for (let i = 0; i < triangles.length; i += 3) {
      const ids = triangles.slice(i, i + 3), [a, b, c] = ids.map(id => points[id].uv);
      if (((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0) !== region.reversed) [ids[1], ids[2]] = [ids[2], ids[1]];
      const triangle = ids.map(id => Array.from(points[id].point.position, Math.fround) as vec3);
      if (vec3.length(vec3.cross([0, 0, 0], vec3.subtract([0, 0, 0], triangle[1], triangle[0]),
        vec3.subtract([0, 0, 0], triangle[2], triangle[0]))) === 0) continue;
      onTriangle?.(ids.map(id => points[id]));
      for (const id of ids) output.push(...Array.from(points[id].point.position));
    }
  }
  return new Float32Array(output);
}
