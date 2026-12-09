# Add the SDF Fractal Architecture example

## Motivation

Add a compact test bed for signed distance field rendering beyond meshes:
architecture defined only by distance functions and drawn by sphere
tracing. Domain repetition with `mod()` and folding with `abs()` let a few
lines of distance code fill an endless world, and repeating the repetition
at smaller scales turns it into a fractal. The example first showed two
isolated distance estimated fractals (a Mandelbulb and a Menger sponge);
it was reworked into scenes where the fractal is the building, which shows
the same techniques together with large-scale lighting, fog and draw
distance. Distance functions, domain repetition, soft shadows and occlusion
follow Inigo Quilez's [articles](https://iquilezles.org/articles/).

## Changes

- Added `sdfFractals`, a full-screen `ShaderMaterial` that sphere traces
  one of two scenes:
  - Temple: `mod()` repeats a 4 m bay and `abs()` folds it, so four fluted
    columns with plinths and capitals and two crossing barrel vaults are
    written once. Shafts cut the vaults as a Sierpinski carpet: level i
    repeats every `4 / 3^i` and opens the middle ninth of each square, so
    sunlight falls through in the carpet pattern.
  - Menger corridors: an endless Menger sponge below a ground plane. Level
    i repeats every `2 / 3^i` and carves a cross of square tunnels; the
    surface is tinted by the level that carved it.
  - Fold levels set the number of generations (1–6); the twist turns each
    generation against the last.
  - Each scene is a shader variant selected by a `SCENE` define, so the
    march loop has no branch over the scene; a switch recompiles once.
  - Rays march from the camera to the draw distance. The hit tolerance is
    the pixel footprint `pixelAngle × t × hit size`, and normals use the
    same footprint. Rays that pass the draw distance show the sky; rays
    that run out of steps take the fog colour.
  - Lighting: a sun from azimuth and elevation whose colour warms near the
    horizon, a sky gradient with a sun disc, sky ambient with five-tap
    occlusion, a bounce term from the sunlit ground, soft shadows from the
    shadow ray's closest approach up to a set reach, exponential fog toward
    the horizon colour and ACES tone mapping.
  - Views show the final image, normals, march steps, the material,
    occlusion and the soft shadow.
- Interaction:
  - The camera only flies, straight along negative Z at a fixed height.
    Flight speed controls the pace, and a Pause flight button stops and
    resumes it. Switching scenes restarts the route.
  - Rendering is on demand. While the camera or a setting
    changes, frames render at the motion scale; 200 ms after the last change
    one full-resolution frame is drawn. The motion scale and maximum pixel
    ratio default to their highest values, 1 and 2, so the flight is not
    blurred; the penumbra also defaults to its highest value, 64.
  - The stats panel lists the selected scene's distance formula, with the
    current fold level count and twist, and collapses to its title line.
- Added the README entry under Rendering.
- Recorded `assets/webp/SdfFractals.webp`: 8 seconds of the default flight
  down the temple aisle at normal speed and full resolution, 960×600, 15 fps,
  looping, 4.98 MB. The README entry is shortened to one sentence with the
  animation below it.

## Validation

- `pnpm test`: 174 tests pass.
- `pnpm run lint`: no errors; the new file has no warnings.
- `pnpm run build-examples`: builds.
- Checked Temple and Menger corridors at 1280×800 in headless Edge on the GPU (ANGLE
  D3D11): they render without console errors. While flying at full
  resolution, frames take about 16.8 ms, close to the 60 Hz refresh limit.
