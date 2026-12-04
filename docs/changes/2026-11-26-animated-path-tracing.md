# Add animated path tracing and morph target normals

## Motivation

The path tracer showed the pose a scene had when it was compiled. Following
an animation meant compiling again, which also rebuilds the material texture
arrays, and morph target normals were ignored, so morphed surfaces kept the
base pose's shading. `examples/pathTracing.html` is a static-scene example, so
moving objects needed their own page.

## Changes

### Path tracer

- `SceneCompiler.compile(root, { dynamic: true })` keeps the collected
  triangles and BVH. `CompiledScene.updateGeometry({ rebuildThreshold,
  alwaysRebuild })` re-collects every mesh, refits with `refitTriangles`,
  rebuilds once the SAH cost passes the threshold (default 1.5 times the cost
  of the last build), rewrites both data textures in place and returns CPU
  timings and tree statistics. A bound `PathTracer` only needs `reset()`.
- The BVH texture of a dynamic scene is sized for 2n - 1 nodes so rebuilds
  never need a new texture.
- `SceneGenerator` blends morph target normals before skinning and respects
  `morphTargetsRelative`.
- Triangle encoding writes into a reused array without per-triangle
  allocations.
- Added `test/path-tracing/sceneGeometry.test.js` for relative and absolute
  morph normals, morphs before skinning, and dynamic refit and rebuild.

### Examples

- Added `examples/pathTracingAnimated.html`. It defaults to Khronos BrainStem
  and also offers Michelle from three.js r187, on a rough reflective floor
  sized to the model. The generated bending tube from BVH Compare is available
  in the model menu and used automatically when a model fails to load.
- The panel selects the clip, speed, update mode (refit with a rebuild
  threshold, or rebuild every frame), samples per frame and render scale. The
  collapsible stats panel shows load and compile times, per-update collect,
  refit, encode and rebuild times, rebuild counts, the SAH ratio, and GPU data
  sizes.

### Documentation

- Added the decision record
  [Animated geometry in the path tracer](../decisions/2026-11-26-animated-path-tracing.md)
  with refit and rebuild measurements, and linked it from the generic binned
  BVH record.
- Added [Animated path tracing follow-ups](../todos/animated-path-tracing.md)
  and moved the animated upload item there from the shader todo.
- Updated `.agent/path-tracer-roadmap.md` and added the example to the README.
- Added a [looping browser GIF](../../assets/pics/PathTracingAnimated.gif)
  showing BrainStem and the generated tube in motion and converging after
  playback pauses.

## Validation

- `pnpm test`: 134 tests pass.
- `npx eslint .`: no errors.
- `pnpm run build-examples` succeeds.
- In the original browser benchmark, refit updates took 6.2 ms on Michelle
  and 12.2 ms on BrainStem, compared with 43.3 and 100.4 ms when rebuilding
  every frame.
