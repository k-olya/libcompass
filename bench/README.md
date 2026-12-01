# Geometry benchmarks

Run `node bench/drawer.mjs` after building for the complete drawer regression,
with rounded and sharp rectangular cutter arrays at resolution 0.0128. It times
each modeling step and final triangulation separately. An optional resolution
argument is accepted, for example `node bench/drawer.mjs 0.025`.

Run `npm run bench:booleans` for the circular wall and drafted cutter array
regression (8, 24 and 30 cutters, at resolution 0.0128). It times cutter union,
difference, and first rendering separately. Failures appear in the table rather
than being mistaken for a fast successful operation.

To compare a compiled checkout or different settings:

```sh
node bench/booleans.mjs /absolute/path/to/dist/index.js 8,12,24,30 0.0128
```

Run comparisons separately from tests to avoid CPU contention. These timings are
specific to this geometry; correctness checks live in `test/radial-booleans.test.mjs`.

The boolean work follows the separation of intersection discovery, classification,
and result construction described in [Open CASCADE's boolean algorithm](https://github.com/Open-Cascade-SAS/OCCT/wiki/boolean_operations).
Its bounded-face interference tests and cached intersection context informed the
finite-face filtering and operation-local acceleration here. [CGAL's boolean
documentation](https://doc.cgal.org/latest/PMP_Boolean_operations/) also describes
reusing intersection work and the importance of consistent constructions in
successive operations. Libcompass retains its own mathematical surfaces and exact
curve evaluators; the analysis meshes are used for discovery and validation.
