# Animated path tracing follow-ups

`CompiledScene.updateGeometry` re-collects, refits or rebuilds, and re-encodes
a dynamic scene every animated frame (see
[Animated geometry in the path tracer](../decisions/2026-11-26-animated-path-tracing.md)).
The items below were left out of that change. Pick each one up when its cost
shows in `examples/pathTracingAnimated.html` or a new scene needs it.

## Every frame uploads both textures whole

- A refit changes only node bounds and the animated triangles, but both data
  textures are flagged with `needsUpdate`, so three.js uploads all of them.
  For Xbot that is 6.00 MB of triangles and 3.00 MB of BVH texture per frame,
  most of it unused node capacity.
- three.js r187 `Texture.addUpdateRange` uploads each range as one row, which
  does not suit ranges that span many rows.
- To do: upload only the rows that hold nodes and changed triangles with
  `texSubImage2D` (WebGL) or `writeBuffer` (WebGPU), or keep animated
  objects in their own textures.

## Collection runs on the main thread

- Re-collecting world-space vertices with `getVertexPosition` and
  `applyBoneTransform` is 65 to 75 percent of each update on the large
  models (4.5 to 7.9 ms).
- To do: copy bone matrices and morph influences to a worker and skin there,
  or skin on the GPU once the renderer moves to WebGPU.

## Static meshes are re-collected

- `updateGeometry` re-collects every mesh, including ones that never move,
  because the scene is one tree.
- To do: mark dynamic meshes at compile time and keep static and animated
  triangles in separate trees once the shader traverses several trees (see
  "Several trees" in
  [BVH and the path tracing shader](./bvh-shader-compatibility.md)).
