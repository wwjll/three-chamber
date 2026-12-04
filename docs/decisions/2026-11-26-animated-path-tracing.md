# Animated geometry in the path tracer

Extends the animation policy in
[Generic binned BVH](./2026-11-24-generic-binned-bvh.md), which left morph
normals out of scope.

## Context

`SceneGenerator` collected world-space triangles once per compile. Skinned and
morphed positions and skinned normals were already correct for the pose at
compile time, but there was no way to follow an animation short of compiling
again, which also rebuilds the material texture arrays in `setScene`. Morph
target normals were ignored, so morphed surfaces kept the base pose's shading.

## Decisions

- **Dynamic compile.** `SceneCompiler.compile(root, { dynamic: true })`
  keeps the generator's meshes, flat triangle arrays, bounds scratch and tree.
  `CompiledScene.updateGeometry({ rebuildThreshold, alwaysRebuild })`
  re-collects every mesh with the same `writeWorldVertices` path as the first
  compile, refits with `refitTriangles`, and returns CPU timings and the tree
  statistics. A static compile keeps nothing and `updateGeometry` throws.
- **Refit, rebuild at a threshold.** After a refit the SAH cost is measured
  with `getBVHStats`. When it exceeds `rebuildThreshold` (default 1.5) times
  the cost right after the last build, the tree is rebuilt with the same
  options as the first build. `alwaysRebuild` skips the refit, for comparison.
- **Textures stay bound.** Both data textures are rewritten in place and
  flagged with `needsUpdate`, so a `PathTracer` bound to the scene only needs
  `reset()`. A rebuild can change the node count, so the BVH texture of a
  dynamic scene is sized for 2n - 1 nodes, the most a binary tree over n
  triangles can have. Triangles are rewritten in the new leaf order after a
  rebuild.
- **Whole uploads.** three.js r187 supports `Texture.addUpdateRange`, but its
  WebGL path uploads each range as one row, so a node or triangle range that
  spans hundreds of rows would take hundreds of `texSubImage2D` calls. Both
  textures are uploaded whole each frame. See
  [Animated path tracing follow-ups](../todos/animated-path-tracing.md).
- **One tree, every mesh.** Static meshes, such as the example's floor, are
  re-collected with the animated ones. Splitting them needs several trees in
  the shader, which is tracked in
  [BVH and the path tracing shader](../todos/bvh-shader-compatibility.md).
- **Main thread.** Collection, refit and encoding run in the animation frame.
  Collection is the largest share (see below), and moving it into a worker
  needs the bone and morph state copied out of the scene graph.
- **Morph normals.** `applyMorphNormals` blends `morphAttributes.normal` with
  `morphTargetInfluences` as `Mesh.getVertexPosition` does for positions:
  relative targets add weighted deltas, absolute targets add weighted
  differences from the base normal. Morphs are applied before skinning, as in
  the three.js `morphnormal_vertex` and `skinnormal_vertex` chunks.
  `test/path-tracing/sceneGeometry.test.js` covers both target modes and the
  order against skinning.
- **Example.** `examples/pathTracingAnimated.html` restarts accumulation on
  every animated frame and traces `Samples / frame` samples per frame. Pausing
  the animation lets the image converge. `examples/pathTracing.html` stays a
  static-scene example.

## Measurements

Read from the example's stats panel in the Codex in-app browser (Chromium) on
Windows, at 1920×1080 trace resolution, 2 bounces, 1 sample per frame and the
Daytime HDR. Update times are CPU means over one 250 ms panel window, read
once per run, so they are indicative only. Triangle counts include the
two-triangle floor.

| Model | Triangles | Refit update (collect · refit · encode) | Rebuild-every-frame update (rebuild) | Samples/s refit · rebuild |
| --- | ---: | --- | --- | --- |
| Michelle (SambaDance) | 28,108 | 6.2 ms (4.5 · 1.0 · 0.6) | 43.3 ms (38.0) | 50 · 22.5 |
| Xbot (run) | 49,114 | 9.8 ms (6.7 · 1.8 · 1.1) | 80.0 ms (71.4) | 40 · 12.3 |
| BrainStem | 61,668 | 12.2 ms (7.9 · 2.4 · 1.6) | 100.4 ms (89.6) | 20 · 10 |
| RobotExpressive (Dance) | 3,239 | 1.0 ms | - | 52 · - |
| MorphStressTest (TheWave) | 2,414 | 1.2 ms | - | 60 · - |
| Horse | 986 | 0.6 ms | - | 60 · - |
| TorusKnot (Spin) | 6,146 | 0.7 ms | - | 38 · - |

- No refit run crossed the 1.5 threshold: 0 rebuilds in 1,903 Michelle,
  342 Xbot and 197 BrainStem updates, and 0 for the small models. The SAH
  ratio read at the end of each run was between 0.95 and 1.19. All clips
  animate in place; root motion or large deformation would push the ratio
  higher.
- Rebuilding every frame costs 7 to 8 times the refit update on the three
  large models and cuts the sample rate to between a third and a half.
- Collection is 65 to 75 percent of the refit update on the large models.
- The panel's trace call time includes texture upload and any wait for the
  driver, so it is not an upload measurement. GPU upload time is not
  measured.

## Rejected

- **Recompiling per frame.** It rebuilds the tree and the material texture
  arrays every frame.
- **Rebuilding every frame by default.** It is kept as an option for
  comparison only, given the costs above.
- **Resizing the BVH texture on rebuild.** A new texture would have to be
  bound to the material again. The 2n - 1 bound avoids that at the cost of
  more node memory: Xbot's tree has 17,173 nodes (0.52 MB) but its texture
  holds 98,227 (3.00 MB).
