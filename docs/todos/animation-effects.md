# Animation effect follow-ups

`examples/dissolve.html` and `examples/mimicRoaming.html` are both animation
effects driven by procedural noise in the shader. Items that span them are
collected here.

## Move Mimic Roaming to WebGPU and TSL

- `mimicRoaming.js` runs on `WebGLRenderer` and changes three.js materials
  with `onBeforeCompile` string replacements:
  - the tentacle position and normal in `beginnormal_vertex` and
    `begin_vertex`;
  - the wet streaks in `roughnessmap_fragment`;
  - the core bulge.
  These replacements stop working silently if a chunk is renamed in a
  three.js upgrade, and `WebGPURenderer` does not support them at all.
- In TSL:
  - The noise and tentacle GLSL, about 110 lines, becomes `Fn` nodes. The
    tentacle function returns `material.positionNode` and writes the normal
    with `normalLocal.assign()`.
  - The streaks become a `roughnessNode`, and the core bulge becomes a
    `positionNode`.
  - Uniforms become `uniform()` nodes.
- The shadow pass uses `positionNode` too, so the separate
  `customDepthMaterial`, which duplicates the deformation, can be deleted.
- WebGPU draws points at 1 px, so the anchor debug dots need small instanced
  quads or sprites instead of `PointsMaterial` with `size: 4`.
- `extend/roaming`, movement, picking, and the CPU anchor selection stay as
  they are. The instanced attributes are read with `attribute()`.
- Deferred on purpose: TSL errors are reported in the generated WGSL or GLSL
  with no mapping back to the JS source. That makes a deeply nested vertex
  function like `mimicCurve` slow to debug.
- Pick this up when TSL's debugging matures, for example with source
  locations in errors, or when the example needs a WebGPU-only feature such as
  compute.
- When picking it up:
  - Port in stages: position, then normal, then shadow.
  - Dump the generated shaders with `renderer.debug.getShaderAsync()`.
  - Check both the WebGPU backend and the WebGL2 fallback against screenshots
    of the current version.

## Share the value noise as one TSL module

- `dissolve.js` builds 2D value noise in TSL (`hashCellNode`,
  `valueNoiseNode`). It hashes integer cell coordinates with unsigned
  multiplies and xor shifts. A JS twin, `hashCell` and `valueNoise`, gives the
  same values on the CPU, so particle timing matches the dissolve edge.
- `mimicRoaming.js` builds 3D value noise in GLSL (`mimicHash`,
  `mimicNoise`) and injects it with `onBeforeCompile`. It uses a float
  `fract` hash and has no CPU twin.
- Both are value noise with smoothstep interpolation. They differ in
  dimension and hash.
- To do: move a 2D and a 3D variant into one shared TSL module in `extend/`
  next to the other animation code. Use the integer hash for both, with JS
  twins, so any effect can sample the same field on the CPU. Switch
  `dissolve.js` and `mimicRoaming.js` to it. The tentacle wiggle will change
  slightly with the new hash. Compare it at the default settings before and
  after.
- Pick this up when `mimicRoaming.js` moves from `onBeforeCompile` GLSL to
  `WebGPURenderer` and TSL, since it needs the TSL noise then anyway.
