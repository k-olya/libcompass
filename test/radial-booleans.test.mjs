import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vec3 } from 'gl-matrix';
import { sketch, circle, rectangle, center, XZ, Z, rotationArray, union, node,
  Surface, SurfaceRegion, setTriangulationResolution } from 'libcompass';
import { BooleanMesh } from '../dist/internal/booleanMesh.js';
import { validateSweepMesh } from '../dist/internal/validateSweepMesh.js';
import { ParametricPatch } from '../dist/internal/parametricPatch.js';

const volume = positions => {
  let sum = 0;
  for (let i = 0; i < positions.length; i += 9) sum += vec3.dot(positions.subarray(i, i + 3),
    vec3.cross([0, 0, 0], positions.subarray(i + 3, i + 6), positions.subarray(i + 6, i + 9))) / 6;
  return sum;
};
const radial = (r, angleRAD, z) => [r * Math.sin(angleRAD), -r * Math.cos(angleRAD), z];
const model = () => {
  const base = sketch().add(circle(12)).extrude(2).chamfer({ boundaries: [0] });
  const walls = sketch(base.surfaces[1]).add(circle(12), circle(10)).extrude(2.4);
  const tooth = sketch(XZ.displace([0, -9.9, 3])).add(rectangle({ center, width: 2, height: 2 }))
    .extrude({ length: 1, angle: -30 });
  return { walls, tooth };
};

test('retained-face classification refines curved holes instead of using their polygon chords', () => {
  setTriangulationResolution(0.1);
  try {
    const face = sketch().add(circle(2), circle(1)).extrude(1).surfaces[0];
    const patch = new ParametricPatch(face), angleRAD = Math.PI / 8;
    const uv = radius => patch.project([radius * Math.cos(angleRAD), radius * Math.sin(angleRAD), 0]);
    assert.equal(patch.containsExact(uv(0.98)), false, 'A point inside the circle but outside its coarse chord lies in the hole');
    assert.equal(patch.containsExact(uv(1.02)), true);
  } finally { setTriangulationResolution(0.0128); }
});

test('arrays of drafted pockets cut every station without changing the untouched cylindrical wall', () => {
  setTriangulationResolution(0.0128);
  const { walls, tooth } = model(), child = node();
  walls.add(child);
  const cached = walls.triangulate(), bytes = cached.slice();
  for (const N of [8, 12, 24, 30]) {
    const cutter = rotationArray({ object: tooth, axis: Z, N }).reduce((solid, tool) => union({ solid, tool }));
    const result = walls.difference(cutter), positions = result.triangulate(), mesh = new BooleanMesh(positions);
    validateSweepMesh(positions);
    assert.ok(result.surfaces.includes(walls.surfaces[2]), 'The untouched outer wall must retain its identity and sampling');
    for (const boundary of result.boundaries) assert.equal(result.surfaces.filter(surface => surface.boundaries.includes(boundary)).length, 2);
    for (let i = 0; i < N; i++) {
      const angleRAD = i * 2 * Math.PI / N;
      assert.equal(mesh.contains(radial(10.05, angleRAD, 3)), false, `Missing pocket ${i} of ${N}`);
      assert.equal(mesh.contains(radial(11.5, angleRAD, 3)), true, `Outer wall damaged at pocket ${i} of ${N}`);
      assert.equal(mesh.contains(radial(10.05, angleRAD, 4.2)), true, 'The cut must leave the top rim');
      assert.equal(mesh.contains(radial(10.05, angleRAD + Math.PI / N, 3)), true, 'Material between pockets must remain');
    }
    // Integrate each drafted rectangular section outside the radius-10 cylinder.
    let pocketVolume = 0;
    const steps = 10000;
    for (let i = 0; i <= steps; i++) {
      const s = i / steps, halfWidth = 1 - s * Math.tan(Math.PI / 6);
      const insideHole = Math.sqrt(Math.max(0, 100 - (9.9 + s) ** 2));
      const area = 4 * halfWidth * Math.max(0, halfWidth - insideHole);
      pocketVolume += area * (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2) / (3 * steps);
    }
    const expected = Math.PI * (12 ** 2 - 10 ** 2) * 2.4 - N * pocketVolume;
    assert.ok(Math.abs(volume(positions) - expected) < 0.8, `Incorrect pocket volume with ${N} cutters`);
    assert.equal(walls.triangulate(), cached); assert.deepEqual(cached, bytes);
    assert.deepEqual(result.children, [child]); assert.notEqual(result.children, walls.children);
    // Retained operation meshes must not conceal broken mathematical topology.
    if (N === 24) { result.refresh(); validateSweepMesh(result.triangulate()); }
  }
});

test('the shared solver supports intersection, union and subsequent cuts of a multi-pocket wall', () => {
  setTriangulationResolution(0.025);
  try {
    const { walls, tooth } = model();
    const cutters = rotationArray({ object: tooth, axis: Z, N: 12 });
    const cutter = cutters.reduce((solid, tool) => union({ solid, tool }));
    const cut = walls.difference(cutter), common = walls.intersect(cutter), united = walls.union(cutter);
    for (const body of [cut, common, united]) validateSweepMesh(body.triangulate());
    assert.ok(Math.abs(volume(cut.triangulate()) + volume(common.triangulate()) - volume(walls.triangulate())) < 0.8);
    assert.ok(Math.abs(volume(united.triangulate()) + volume(common.triangulate()) - volume(walls.triangulate()) - volume(cutter.triangulate())) < 0.8);
    assert.ok(common.surfaces.some(surface => surface instanceof SurfaceRegion));
    const later = cut.difference(tooth.rotate({ axis: Z, angle: 15 }));
    const mesh = new BooleanMesh(later.triangulate());
    assert.equal(mesh.contains(radial(10.05, Math.PI / 12, 3)), false);
    assert.equal(mesh.contains(radial(11.5, Math.PI / 12, 3)), true);
    // Resampling at another resolution must discard retained validation data.
    setTriangulationResolution(0.01);
    later.refresh(); validateSweepMesh(later.triangulate());
    assert.ok(Surface.triangulateAll(later.surfaces).length > 0);
  } finally { setTriangulationResolution(0.0128); }
});
