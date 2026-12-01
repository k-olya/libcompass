import { fileURLToPath } from 'node:url';
import { sketch, ZX, YZ, XY, Z, center, rectangle, roundPolyline, displacementArray,
  union, node, setTriangulationResolution } from '../dist/index.js';

// Full drawer regression, including consecutive cuts, rounded rims and a bottom groove.
export function buildDrawer(sharp = false) {
  const width = 160, height = 80, wallThickness = 2, tolerance = 0.5, radius = 8;
  const start = performance.now(), stages = [];
  const time = (name, build) => {
    const before = performance.now(), value = build();
    stages.push({ name, ms: +(performance.now() - before).toFixed(1), surfaces: value?.surfaces?.length });
    return value;
  };
  const cutter = time('cutter', () => sketch(ZX.displace([0, -width, 0])).add(rectangle({
    center: { x: height / 2, y: 0 }, width, height: width - wallThickness * 8,
  })).extrude(width));
  const profile = rectangle({ center, width: height / 3, height: height / 3, rotation: 45 });
  const wallArrayCutter = time('array tool', () => displacementArray({
    object: sketch(YZ.displace([-width, -height / 2, height / 2]))
      .add(sharp ? profile : roundPolyline({ segments: profile, radius })).extrude(width * 2),
    N: 3, offset: height / 2, vector: [0, 1, 0],
  }).reduce((solid, tool) => union({ solid, tool })));
  const baseWalls = time('wall extrusion', () => sketch(XY.displace([0, 0, wallThickness])).add(
    roundPolyline({ segments: rectangle({ center, width, height: width }), radius: wallThickness * 4 }),
    roundPolyline({ segments: rectangle({ center, width: width - wallThickness * 2, height: width - wallThickness * 2 }), radius: wallThickness * 3 }),
  ).extrude(height - wallThickness / 2));
  const walls1 = time('wall first cut', () => baseWalls.difference(cutter));
  const walls2 = time('wall array cut', () => walls1.difference(wallArrayCutter));
  const walls = time('wall rotated array cut', () => walls2.difference(wallArrayCutter.rotate({ axis: Z, angle: -90 })));
  const wallRimBase = time('rim extrusion', () => sketch(XY.displace([0, 0, height + wallThickness / 2])).add(
    roundPolyline({ segments: rectangle({ center, width: width - wallThickness, height: width - wallThickness }), radius: wallThickness * 3.5 }),
    roundPolyline({ segments: rectangle({ center, width: width - wallThickness * 2, height: width - wallThickness * 2 }), radius: wallThickness * 3 }),
  ).extrude(wallThickness));
  const wallRimRound = time('rim round', () => wallRimBase.round({
    radius: wallThickness / 4, boundaries: ({ face }) => face?.plane?.normal?.[2] === 1,
  }));
  const wallRim = time('rim cut', () => wallRimRound.difference(cutter));
  const bottomRimBase = time('bottom tool extrusion', () => sketch().add(
    roundPolyline({ segments: rectangle({ center, width: width - wallThickness + tolerance, height: width - wallThickness + tolerance }), radius: wallThickness * 3.5 + tolerance / 2 }),
    roundPolyline({ segments: rectangle({ center, width: width - wallThickness * 2 - tolerance, height: width - wallThickness * 2 - tolerance }), radius: wallThickness * 3 - tolerance / 2 }),
  ).extrude(wallThickness / 2 + tolerance));
  const bottomRimCutter = time('bottom tool round', () => bottomRimBase.round({
    radius: wallThickness / 4 + tolerance / 2, boundaries: ({ face }) => face?.plane?.normal?.[2] === 1,
  }));
  const bottomBase = time('bottom extrusion', () => sketch().add(roundPolyline({
    segments: rectangle({ center, width, height: width }), radius: wallThickness * 4,
  })).extrude(wallThickness));
  const bottomCut = time('bottom cut', () => bottomBase.difference(bottomRimCutter));
  const bottom = time('bottom chamfer', () => bottomCut.chamfer({ length: 0.3, boundaries: [0, 1] }));
  const positions = time('triangulate', () => node().add(bottom, walls, wallRim).triangulate());
  return { bottom, walls, wallRim, positions, stages, totalMs: performance.now() - start };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setTriangulationResolution(Number(process.argv[2] ?? 0.0128));
  for (const sharp of [false, true]) {
    console.log(sharp ? 'Sharp cutters' : 'Rounded cutters');
    const result = buildDrawer(sharp);
    console.table(result.stages);
    console.log(`Total: ${result.totalMs.toFixed(1)} ms; ${result.positions.length / 9} triangles`);
  }
}
