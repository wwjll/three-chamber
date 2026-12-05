# Todos

Known problems and follow-up work that is deliberately left for later. Each
file covers one area, records what the code does today and why it matters, and
says when the item should be picked up. Delete an item, or the whole file, once
the change that resolves it lands, and mention it in that change's
`docs/changes` entry.

Group open items by what they deliver. If one file covers both types of work,
link to the relevant section in each category.

## Functionality

- [BVH and the path tracing shader](./bvh-shader-compatibility.md): limits and
  format gaps between `extend/partition` and the WebGL traversal in
  `extend/path-tracing/shaders`.
- [BVH comparison example follow-ups](./bvh-compare-example.md): the leaf
  threshold's effect on render time, a build crash to investigate, and
  deferred scenes for `examples/bvhCompare.html`.
- [Animated path tracing follow-ups](./animated-path-tracing.md): whole
  texture uploads, main-thread collection, and re-collected static meshes in
  `examples/pathTracingAnimated.html`.
- [Light room follow-ups](./lights-and-caustics.md): fireflies in
  `examples/pathTracingLights.html` and the cost of approximating
  smooth-surface caustics.
- [Dedicated examples for caustics, dispersion, and scattering](./transmission-effect-examples.md):
  why each effect needs its own example instead of
  `examples/pathTracingTransmission.html`, and what each scene should show.
- [Animation effect follow-ups](./animation-effects.md): moving
  `examples/mimicRoaming.html` to WebGPU and TSL once TSL matures, and one
  shared TSL value noise for it and `examples/dissolve.html`.
- [Reusable demo media workflow](./demo-media-workflow.md#capture-encode-and-review) covers browser
  capture presets, lossless master videos, FFmpeg WebP encoding, and output checks.
