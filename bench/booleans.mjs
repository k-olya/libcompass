import { performance } from 'node:perf_hooks';

// Optional arguments: absolute dist/index.js path, comma-separated counts, resolution.
const { sketch, circle, rectangle, center, XZ, Z, rotationArray, union, setTriangulationResolution }
  = await import(process.argv[2] ?? new URL('../dist/index.js', import.meta.url));
setTriangulationResolution(Number(process.argv[4] ?? 0.0128));
const base = sketch().add(circle(12)).extrude(2).chamfer({ boundaries: [0] });
const walls = sketch(base.surfaces[1]).add(circle(12), circle(10)).extrude(2.4);
const tooth = sketch(XZ.displace([0, -9.9, 3])).add(rectangle({ center, width: 2, height: 2 }))
  .extrude({ length: 1, angle: -30 });
const rows = [];
for (const N of (process.argv[3] ?? '8,24,30').split(',').map(Number)) {
  const start = performance.now();
  const cutter = rotationArray({ object: tooth, axis: Z, N }).reduce((solid, tool) => union({ solid, tool }));
  const united = performance.now();
  try {
    const result = walls.difference(cutter), built = performance.now();
    const positions = result.triangulate(), rendered = performance.now();
    rows.push({ N, unionMs: +(united - start).toFixed(1), differenceMs: +(built - united).toFixed(1),
      renderMs: +(rendered - built).toFixed(1), triangles: positions.length / 9, status: 'ok' });
  } catch (error) {
    rows.push({ N, unionMs: +(united - start).toFixed(1), differenceMs: +(performance.now() - united).toFixed(1), status: error.message });
  }
}
console.table(rows);
