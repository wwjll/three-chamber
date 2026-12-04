# Add the Mimic Roaming example and an endless roaming world

## Motivation

Inspired by Cartesian Caramel's
[How to make the Mini Mimic Effect in Blender 3.2](https://www.youtube.com/watch?v=dtmostVVuv8),
remade in three.js. The goal is to check how far the Geometry Nodes setup
(scatter, mix toward the core, trim by distance) carries over to a real-time
instanced shader, and to let the creature roam an endless scene with walls and
stairs instead of a flat plane.

## Changes

- Added `extend/roaming`, a reusable endless world of axis-aligned boxes:
  - `RoamingWorld` generates square chunks around a focus point from a
    caller-supplied recipe and a random source seeded by the chunk
    coordinates. Chunks are dropped beyond an unload margin, and a reloaded
    chunk regenerates identically. Boxes must stay inside their chunk; a
    violation throws. Under that contract, point and rectangle queries only
    visit the chunks involved.
  - `boxes.js` provides boxes, straight stairs with a landing, the floor-and-box
    distance field with smooth-minimum blending, its gradient, and a segment
    slab test.
  - `RoamingBoxMesh` draws all loaded boxes in one instanced draw and rewrites
    the instances only when the loaded set changes.
  - `ChunkActivity` diffs the loaded set whenever `world.version` changes and
    keeps recent load and unload events plus running totals. A chunk that is
    cleared and regenerated under the same key counts as an unload and a load.
  - `RoamingMinimap` draws a top-down Canvas 2D map centred on the walker. It
    shows the loaded chunks and their boxes, the load square (solid) and the
    unload square (dashed), the walker's heading, the camera's view cone, the
    goal, and the world origin. The origin is a cross while in view and an
    edge arrow with its distance once out of view. Chunks flash green when
    they load and red when they unload. A caption strip under the map shows
    the focus chunk, the loaded count, and the totals.
  - `random.js` provides the coordinate hash and seeded generator.
  - `test/roaming` covers loading and unloading, regeneration, the bounds
    contract, queries against a brute-force scan, the distance field, stairs,
    segment tests, and chunk activity tracking.
- Added `mimicRoaming`, a tentacle creature with no per-leg state. Floor anchors
  are hashed per 0.6 m grid cell, so they reappear unchanged when the creature
  walks back. Each leg is a Bezier prototype mixed toward the core, trimmed by
  the anchor's distance to a point ahead of the core, and wiggled with
  ends-masked noise. One instanced draw renders all legs, and a matching
  depth material casts their shadows.
- The example's chunk recipe places two to four features per 16 m chunk:
  walls of mixed heights (one in five is 5 to 8 m tall), pillars, and stairs
  up to a landing, sometimes ending in a wall to climb further. Low blocks
  fill in around them. Features keep a 1.5 m passage between them and leave
  the start area clear. The floor plane and grid follow the creature.
- Click or tap a spot to set a goal. A red marker pulses there until the
  creature arrives. Taps are told apart from orbit drags by a 6 px movement
  threshold, and only the primary pointer counts, so pinch zoom works on
  phones. Wander mode drifts its heading and roams without end.
- The core walks at hover distance from the blended distance field, so it
  rolls up walls, over their tops, and up stairs as a ramp.
  - When the goal lies mostly along the surface normal, steering makes up the
    shortfall along the slope. It goes uphill when the goal is behind the
    surface and downhill when it is in front. The downhill case is what lets
    the creature move from one wall to another without first being sent to
    the floor.
  - Arrival requires reaching the target, or a small tangential remainder
    with the target within a blend radius of the surface. A target on a
    facing wall therefore no longer ends the walk early.
- Wall faces get their own ranked anchors, scattered per chunk on first use.
  A leg grows only if its anchor's surface faces the core and no box lies
  between them. Blocked legs retract and regrow with a short fade.
- The anchor debug view colors active anchors red, wall-blocked ones blue, and
  idle ones gray. It also draws the near/far trim rings in the core's surface
  plane.
- The chunk minimap sits in the bottom-left corner: 200 px wide on desktop and
  136 px on screens narrower than 720 px. It replaces the bottom hint line and
  can be hidden from the Debug folder.
- The stats panel labels tentacles as instances and reports the tentacle
  geometry as vertices per leg times instances, drawn in two draw calls (main
  and shadow).
- Added `assets/pics/MimicRoaming.gif` to the README entry: 960 by 600, 256
  colors, 75 frames over 8 seconds, 4.4 MB. It was captured from the default
  state in headless Chrome on the GPU. One click sends the creature up a wall,
  and the minimap flashes the chunks that load. A second click on the floor
  brings it back down. A drawn pointer and click ripple stand in for the
  system cursor, which headless capture does not show.
- Added two rules to `.agent/coding-standards.md`:
  - Example Input: mouse and keyboard interactions must also work on touch
    screens, through Pointer Events, a tap/drag threshold, and primary-pointer
    checks.
  - Attribution: an idea taken from elsewhere is credited in one short line
    with a link, such as "Inspired by …" or "Remade from … in three.js".

## Validation

- ESLint reports no issues in `examples/mimicRoaming.js`, `extend/roaming`, and
  `test/roaming`. The repository-wide `pnpm run lint` has 0 errors.
- `pnpm test` passes 158 of 158 tests, and `pnpm run build-examples` succeeds.
- Headless Chrome (SwiftShader) runs showed no console errors. They covered:
  - The idle state and a zoomed-out view of the generated chunks: 25 chunks,
    315 boxes, tall walls, and stairs.
  - A click on a wall face, the anchor debug view, and a touch tap sent with
    `Input.dispatchTouchEvent`.
  - A goal behind a 3.6 m wall, which the creature climbed over.
  - A wall-to-wall run: after wall A, a click on wall B took the creature
    down A, across the floor, and onto B, where it stopped about 1.9 m up.
    New chunks loaded on the way.
  - A wander run at 5 m/s. Entering chunk (2, 0) along +x, the minimap flashed
    the new column green and the dropped column x = -1 red. The caption read
    30 loaded, +35, -5, matching the stats panel.
