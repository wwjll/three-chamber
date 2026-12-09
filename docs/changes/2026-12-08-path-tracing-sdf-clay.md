# Add an optional SDF surface to the path tracer and the SDF Clay example

## Motivation

Signed distance fields shape what meshes find hard: smooth blends between
primitives, carving, and organic forms that need no tessellation. Tracing
one next to the BVH lets these shapes take part in global illumination,
reflecting, shadowing and bleeding color onto mesh surfaces. A clay
editor is the smallest useful test: the field changes on every edit, and a
mistake in normals, self-intersection or bounds shows at once. Smooth union,
subtraction and the ellipsoid bound follow Inigo Quilez's
[smooth minimum](https://iquilezles.org/articles/smin/) and
[distance functions](https://iquilezles.org/articles/distfunctions/).

## Changes

- Path tracer:
  - `PathTracer.setSdf({ glsl, uniforms })` adds a signed distance surface,
    and `setSdf(null)` removes it. The GLSL defines
    `float sdfMap(vec3 p)` and `vec3 sdfAlbedo(vec3 p)`; `uniforms` are the
    uniform objects it declares, which the caller keeps writing. The call
    rebuilds the tracer shader and, when it is on, the caustic pass.
  - `createSceneShader({ sdfGlsl })` inserts the `Sdf` chunk
    (`shaders/sdf.glsl.js`) before `Hit` and defines `PATH_TRACING_SDF`.
    Without it the shader is unchanged: `SceneShader` is
    `createSceneShader()`.
  - `hitScene` marches the field after the BVH, inside a bounding sphere
    and in front of the closest triangle hit. The hit tolerance is half the
    camera pixel footprint at the point, at least `sdfMinHit`. Normals use
    tetrahedral differences. The hit point is lifted two tolerances along
    the facing normal so the next ray starts outside the hit band.
  - SDF hits carry material index -1 and an opaque material from
    `sdfColor × sdfAlbedo(p)`, roughness, metalness and emission.
    `setSdfMaterial` copies them from a three.js standard material.
    `traceSurfaces` returns these hits as they are, and shadow rays stop at
    them. Transmission is not supported.
  - `setSdfBounds(center, radius)` sets the march bound and
    `setSdfMarch({ minHit, maxSteps, stepFactor })` the march settings.
  - `PathTracingMaterial` exports `createPathTracingFragmentShader`, and
    `PhotonSplatMaterial` takes the scene shader it traces.
- `extend/sdf/ClayShapes.js`: a sculpture as plain shape data (type,
  add or carve, position, rotation, size, blend, color), packed into four
  `vec4` per shape for up to 32 shapes. The GLSL applies polynomial smooth
  union, which also blends color, and smooth subtraction in list order.
  A JavaScript mirror of the field serves picking, marching and the
  bounding sphere, which counts added shapes only plus a quarter of the
  largest blend.
- Added `pathTracingClay`:
  - A chick of ten shapes on a triangle floor under the daytime HDR. The
    sunny Kiara HDR was dropped: without environment importance sampling
    its sun turned into fireflies.
    - Body and head are squashed spheres; the beak and the tuft are
      capsules; eyes and feet are small spheres.
    - Each wing is a sphere flattened into a thin ellipsoid, size
      0.08 × 0.2 × 0.26: thin across, tall, and long from front to back.
      They sit half inside the body at x = ±0.4, turn ∓0.35 rad about Z so
      the tips flare out, and blend into the body over 0.06. A darker
      yellow (`#e8ad2e` on the body's `#f6c945`) keeps their outline
      readable.
    - A non-uniform sphere uses Inigo Quilez's ellipsoid bound, a lower
      bound on the distance rather than the exact one, so marching takes a
      few extra steps near the wings but the surface is exact.
  - The floor is a matte mirror (metalness 1, roughness 0.25), as in
    `pathTracingAnimated`. A point light hangs over the middle of the
    floor, as in `pathTracingTransmission`; its panel sets on/off,
    brightness (the illuminance at the sculpture's usual height), color and
    height. Shadow rays are blocked by the clay, so it casts a soft shadow.
  - Add and Carve tap the clay or the floor and place the new shape along
    the surface normal, but only while New shape › Place on tap is ticked
    (off by default); with it off they tap like Select, so stray taps never
    change the clay. Select taps a shape; tapping the floor or sky
    clears the selection. Taps use the primary pointer with a 6 px
    threshold, and a press on the gizmo is never a tap.
  - `TransformControls` moves, rotates and scales the selected shape
    (W/E/R or the Gizmo list). Scaling maps the gizmo's scale onto the size
    the drag started from and clamps it to 0.01–2. The uniform handle can
    return any factor when grabbed near its center.
  - The Selected panel edits type, operation, color, size and blend, with
    Duplicate and Delete. Undo (Ctrl+Z or the button) keeps 100 steps, and
    a slider drag is one step. Clear and Reset to chick are undoable.
  - While the camera or a shape moves, and for 300 ms after, a shaded
    preview (debug mode 10) traces whole frames; then path tracing
    accumulates. Clay roughness and metalness, bounces, resolution, tiles and
    exposure are in the panel. The stats panel collapses to its title line.
- Added the README entry under Rendering and a baseline note to the path
  tracer roadmap.
- Added "Capture Size Pitfalls" to `.agent/demo-media-standards.md`, from
  the problems met while recording this example: size the real window
  instead of emulating the viewport, bring the page to front before
  resizing, and check every frame is 1280×800.
- Added "Browser Checks" to `.agent/validation.md`: check pages in the
  in-app browser, and kill the whole process tree of any separate headless
  browser so none keeps rendering on the GPU.

## Validation

- Recorded `assets/webp/PathTracingClay.webp` from the default chick: it
  selects a wing, drags it up with the gizmo under the shaded preview, lets
  the path tracer converge, ticks Place on tap and adds a sphere on the
  floor. The 13.4-second capture is shown as a 1.7× time-lapse: 7.6 seconds
  at 15 frames per second, 960×600, looping, 2.1 MB, encoded with FFmpeg
  from the lossless master `assets/videos/pathTracingClay.mkv`. Frames came
  from a headless Edge screencast at their real timestamps.
  - Screencast captures the window's real view, not an emulated viewport;
    with `Emulation.setDeviceMetricsOverride` it returned 1250×671 frames
    that came out stretched once scaled to 960×600. The window was resized
    instead until the view read 1280×800, and every frame was checked to be
    1280×800.
  - Headless screencast keeps sending frames only after
    `Page.bringToFront`, which shrinks the view by 34 px, and a resize
    afterwards stops it, so the page is brought to front before each resize
    and the screencast starts last.
- Checked the WebP with FFmpeg and its container header: 960×600, loops
  forever, 114 frames; the stats text in an extracted frame is legible and
  the gizmo's thin lines keep their color.

- `pnpm test`: 175 tests pass. New tests cover the shader variant, SDF
  validation and material copying, and the clay field: exact distances,
  smooth union and carve bounds, color blending, rotation, packing, limits,
  bounds, marching and picking.
- `pnpm run lint`: no errors; the new files have no warnings.
- `pnpm run build-examples`: builds.
- Headless Edge on an RTX 3060 Laptop GPU (ANGLE D3D11), 1280×800:
  - `pathTracingClay` renders without console errors at about 23 samples
    per second at 960×600 with four bounces (60 without the SDF).
  - Tested with mouse input: add on the floor and on the clay, a tap on the
    gizmo, a gizmo drag with the preview, undo, carve, scale, delete, select
    and deselect.
  - The caustic photon shader links with the SDF variant.
  - `pathTracing` and `pathTracingLights` render as before with growing
    sample counts and no console errors.
