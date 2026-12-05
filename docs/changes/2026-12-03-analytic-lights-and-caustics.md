# Add analytic lighting and a caustic room example

## Motivation

Small and punctual lights need direct sampling, and smooth glass can focus
light onto a surface along paths that camera sampling rarely finds.

## Changes

- Added point, spot, directional, and rectangular lights to GPU scene layout
  version 5, with in-place light updates and transparent-aware shadow rays.
- Added direct light sampling and rectangular light MIS, plus wavelength-based
  dispersion through solid dielectric materials.
- Added an optional first-surface photon caustic pass, accumulated independently
  and combined with the camera result before tone mapping.
- Corrected the BVH entry distance for rays that start inside a node so
  traversal keeps testing nearby occluders. This fixes the box-shaped light
  leak around the room's uplighter.
- Added `pathTracingLights`, a procedural room with a glass egg, three
  adjustable fixtures, a limited orbit, raster comparison, tiles, render
  scale, and a hideable stats overlay. Removed the draft standalone prism
  example. The transmission example retains its prism geometry.
- Documented the [lighting and caustic decisions](../decisions/2026-12-03-analytic-lights-and-caustics.md)
  and added [the room's rendering follow-ups](../todos/lights-and-caustics.md).
- Added `outlineStyles` with six white-background presets for technical
  illustration, clay model, patent line art, cartoon ink, comic halftone, and
  pencil sketch. The controls adjust the outlines and compare them with the
  original render. The example loads Khronos's
  [Sponza](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Sponza)
  and the animated Michelle from the three.js examples, with per-frame
  outlines on skinned meshes. A procedural arcade courtyard appears while
  scenes load or if they are unavailable.
- Added a looping room GIF: a
  time-lapse of the default view converging from 20 to about 240 samples.
- Re-recorded all 11 GIFs under the current media standards: 960×600,
  256 colors, 6 to 8 seconds, front views, and only the core interaction.
  The heaviest GIF before this was 10.4 MB.

  | GIF | Content | Size |
  | --- | --- | --- |
  | BVH Compare | Soldier from the front, default state | 4.9 MB |
  | Camera Editor | Plays the camera path | 1.3 MB |
  | Dissolve | Disappears from fully shown, then reappears | 3.9 MB |
  | IK Model Pick | Picks the yellow cube and drops it in the basket | 357 KB |
  | Outline Styles | Technical, then Clay Model | 326 KB |
  | Path Tracing | FlightHelmet, zoomed in, converging | 615 KB |
  | Path Tracing Animated | Raster playback, then the paused front pose converging | 1.5 MB |
  | Path Tracing Lights | Default room converging, time-lapse at 0.22× of a 30 s capture | 2.6 MB |
  | Path Tracing Transmission | Prism in real time, then Dragon as a 0.28× time-lapse | 854 KB |
  | Simple IK | Drags the target down and back | 154 KB |
  | Tower Motion | Level slider 4 → minimum → 4 | 479 KB |

  The first encode showed black and white speckles on dark moving parts, most
  visibly the IK Model Pick gripper. Pure black pixels were quantized to the
  palette entry reserved for transparency, so they showed the previous frame.
  All GIFs were re-encoded from the same captures with that entry excluded and
  an octree palette sampled from six frames, which also keeps small saturated
  details such as the yellow cube.
- Renamed the media folder from `assets/docs/` to `assets/pics/`, so it is not
  confused with the `docs/` folder. The README, the media standards, and the
  change logs now link to the new path.
- Replaced the 1000 KB GIF budget, which made several GIFs blurry, with a
  fixed output size of 960×600 and no size limit. Top-left inspection panels
  must now be collapsible from the GUI, unless the user explicitly asks for a
  different control, as for the Path Tracing Lights panel.
- Path Tracing Transmission and Outline Styles now have a collapsible stats
  panel. Its title line keeps the current shape or style visible. This
  replaces the Outline Styles `Show stats` switch.
- Path Tracing Animated now plays the animation with the three.js rasterizer,
  lit by the same HDR through PMREM, while the BVH still refits every frame.
  A single button switches modes and its title names the next action:
  `Render (path trace)` freezes the pose and starts path tracing it, and
  `Play (raster)` resumes playback.
  The GIF was re-recorded this way at the new fixed size of 960×600: a few
  seconds of raster playback, then the paused pose converging.
- The media standards now ask for the front of the scene or subject in every
  recording, with the key moment of an animated recording on a front-facing
  pose.
- Changed defaults to suit the new recordings. BVH Compare opens on the
  Soldier, Path Tracing Transmission opens on the prism, and Dissolve frames
  the Soldier more closely.
- BVH Compare now frames the Soldier from its front, which faces −Z, and its
  camera fitting uses the smaller of the horizontal and vertical half fields
  of view, so tall models no longer overflow narrow viewports.

## Validation

- `pnpm test`: 148 tests pass, including light encoding, rectangular light
  MIS, spectral normalization, photon splat normalization, and BVH entry
  distance.
- `pnpm run lint`: 0 errors, 91 warnings in existing kinematics and motion
  code. `pnpm run build-examples` succeeds.
- Browser smoke checks showed progressive sampling and no console errors in
  the five remaining path tracing examples, with the animated scene paused
  for accumulation.
