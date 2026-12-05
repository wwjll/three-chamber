# Switch README media to WebP and update several examples

## Motivation

The README GIFs needed a custom palette and frame-differencing encoder, and
their 256 colors still banded gradients and blurred thin lines. Recording to
a lossless master and encoding WebP with FFmpeg keeps the colors and lets
media be re-encoded without reopening the example. Several examples also had
changes waiting to land: the transmission example still showed a sphere and a
raster reference instead of real transmission assets, the lights room ran a
caustic pass it was not built to show, and Tower Motion and Dissolve used
older controllers and stats displays.

## Changes

### README media

- Replaced the GIFs in `assets/pics/` with animated WebP files in
  `assets/webp/`: IK Model Pick, Path Tracing, Path Tracing Transmission, Path
  Tracing Animated, Path Tracing Lights, BVH Compare, Outline Styles,
  Dissolve, Mimic Roaming and Tower Motion. Each keeps the GIF's name, such as
  `IKModelPick.webp`. `assets/pics/` is removed.
- `SimpleIK.gif` and `CameraEditor.gif` were deleted without a replacement,
  together with their README entries.
- The lossless masters are kept locally in `assets/videos/`, which is now
  ignored by Git.

### Agent rules and docs

- `demo-media-standards.md` describes the new workflow: capture at 1280 by
  800, save a lossless master video, and encode a 960 by 600, 15 frames per
  second, quality 85, looping WebP with FFmpeg only. Screenshots are WebP at
  quality 85. The repository keeps no custom encoder.
- `coding-standards.md` moves the WSL preview service from a static server on
  the built bundle to the Parcel dev server. Pages are served at
  `http://localhost:1234/<example>.html` and rebuild on save.
- Added `.proxyrc.js`, which lists every example at `/` on the Parcel dev
  server and redirects pages requested in another letter case or under the
  old `/examples/bundle/` prefix.
- `path-tracer-roadmap.md` notes that no example turns on the caustic pass
  until a dedicated caustic example lands.
- `docs/todos/README.md` groups open items by what they deliver. Added
  follow-ups for dedicated caustic, dispersion and scattering examples,
  animation effects (Mimic Roaming on WebGPU and TSL, shared noise with
  Dissolve) and a reusable demo media capture CLI. The lights room todo no
  longer refers to the glass egg's caustic.
- `docs/changes/README.md` has a Commit messages section: a short subject and
  a single `See docs/changes/...` line as the body of the last commit.
- Earlier change log entries no longer link to the deleted GIFs. The
  2026-12-03 entry gained the `outlineStyles` bullet it was missing.

### README

- Added an Example Index at the end that links every example, including
  Simple IK, DH Links, Camera Editor and Path Tracing Diagnostics, which have
  no media entry.
- Removed the Editors and Animation sections. Tower Motion moved to Visual
  Effects.
- Entries with a change log now link to it next to Preview. The Outline
  Styles and Mimic Roaming summaries were shortened, and the Path Tracing
  Transmission, Path Tracing Lights and Tower Motion summaries describe the
  current examples.
- Running Locally says to open `http://localhost:1234/` to choose an example.

### Path tracer

- GPU scene layout version 6 widens data textures from 512 to 2048 texels.
  WebGL2 guarantees a `MAX_TEXTURE_SIZE` of at least 2048, so large scenes
  need fewer rows.
- `CompiledScene.updateMaterials()` rewrites material factors such as color,
  roughness, transmission, IOR and attenuation in place, without a new
  compile or BVH build. `SceneGenerator.updateMaterials()` throws when a
  material gained a texture the scene was compiled without.
- `PathTracer.setLightsEnabled()` hides or shows the compiled lights without
  a new compile.
- Added a test for `updateMaterials` in `sceneGeometry.test.js`.

### Examples

- `pathTracingTransmission`:
  - Shows the prism by default, plus DragonAttenuation and Khronos A
    Beautiful Game. Loaded models keep their authored glass, and the panel
    overwrites only the parameter being edited.
  - Glass edits update the material texture in place.
  - Added a point light above the model with height and brightness controls,
    and Tiles X and Y controls that outline and number the tiles briefly when
    the grid changes.
  - Removed the sphere and the raster reference view.
- `pathTracingLights` no longer runs the caustic pass and has camera presets.
- `pathTracing` opens on FlightHelmet with three transparent steps.
  Nemetona was removed from the model list.
- `dissolve` replaces Stats.js with a collapsible stats panel that shows the
  frame rate, the current model, loading and failed switches, and the
  dissolve state.
- `towerMotion` is rewritten without `extend/motion/Motion.js`, which is
  removed. Floors above the chosen level lift one after another with an
  adjustable stagger and easing, fade to ghosts, and the uncovered floor
  lights up. A new level can be picked mid-animation. Level up and down
  buttons and a collapsible stats panel with each floor's lift and the draw
  cost were added.

## Validation

- `pnpm run lint`: 0 errors and 87 warnings.
- `pnpm test`: 158 of 158 tests pass.
- `pnpm run build-pages` in a clean copy of the commit builds the 15 example
  pages and `index.html`. The homepage references all 11 WebP files in
  `assets/webp/`, and every one is in the bundle.
- `git diff --check` passes.

## Compatibility and migration

- The GPU scene layout moved from version 5 to version 6.
- `extend/motion/Motion.js` and `TowerMotionController` were removed.
- Links to `assets/pics/*.gif` no longer resolve. Use the WebP files in
  `assets/webp/`.
- The WSL preview service on port 1234 now runs the Parcel dev server.
  Update the systemd unit as described in `.agent/coding-standards.md`, and
  stop it before running `pnpm start`, which uses the same port.
