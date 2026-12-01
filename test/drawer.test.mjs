import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Surface, setTriangulationResolution } from 'libcompass';
import { BooleanMesh } from '../dist/internal/booleanMesh.js';
import { validateSweepMesh } from '../dist/internal/validateSweepMesh.js';
import { buildDrawer } from '../bench/drawer.mjs';

test('the full drawer retains previous holes after rounded and sharp transverse cuts', () => {
  setTriangulationResolution(0.0128);
  for (const sharp of [false, true]) {
    const { bottom, walls, wallRim, positions } = buildDrawer(sharp);
    assert.equal(positions.length, bottom.triangulate().length + walls.triangulate().length + wallRim.triangulate().length);
    for (const body of [bottom, walls, wallRim]) {
      for (const boundary of body.boundaries) assert.equal(body.surfaces.filter(surface => surface.boundaries.includes(boundary)).length, 2);
      // Rebuild independently, so a retained validation mesh cannot hide a trim
      // or shared-boundary problem on refresh or in a later operation.
      const rebuilt = Surface.triangulateAll(body.surfaces);
      validateSweepMesh(rebuilt);
      assert.deepEqual(rebuilt, body.triangulate());
    }
    const analysis = new BooleanMesh(walls.triangulate());
    for (const x of [-79, 79]) for (const y of [-40, 0, 40]) assert.equal(analysis.contains([x, y, 40]), false);
    for (const x of [-40, 0, 40]) assert.equal(analysis.contains([x, 79, 40]), false);
    for (const position of [[79, 0, 10], [-79, 0, 10], [65, 79, 40]]) assert.equal(analysis.contains(position), true);
    assert.equal(new BooleanMesh(bottom.triangulate()).contains([0, 0, 1]), true);
    const cached = walls.triangulate();
    walls.refresh();
    assert.deepEqual(walls.triangulate(), cached);
  }
});
