# three-chamber

A collection of three.js experiments, from robot kinematics and camera tooling
to physically based rendering and shader effects.

Each demo in `examples/` is a single page. The reusable parts behind them live
in `extend/`: kinematic solvers and robot rigs, motion controllers, a WebGL
path tracer, and a typed-array BVH that can refit animated geometry. The
demos are kept as small, readable prototypes rather than production systems.

Recent examples are built with AI coding agents (Codex and Claude). The
conventions they follow are in
[.agent](https://github.com/wwjll/three-chamber/blob/main/.agent/README.md).

[Change Log](https://github.com/wwjll/three-chamber/blob/main/docs/changes/README.md)

# Running Locally

```shell
pnpm run start
```

This starts the Parcel dev server for `examples/` on port `1234` and a static
server for `assets/` on port `2000`. If models or textures fail to load, check
that the asset server is running and port `2000` is reachable.

# Kinematics and Robotics

-   **IK Model Pick**

    UR3e + Robotiq pick-and-place demo with recorded full-chain keyframes, configurable orientation constraints, DLS IK, staged motion, and physics-based cube grasp/release.

    [Preview](https://wwjll.github.io/three-chamber/ikModelPick.html)

    ![IK Model Pick](./assets/pics/IKModelPick.gif)

-   **Simple IK**

    Position-target IK demo with draggable end-effector control, selectable DLS/basic IK, and convergence statistics.
    Supports KUKA KR5 and UR3e robot profiles with procedural or loaded model visualization.

    [Preview](https://wwjll.github.io/three-chamber/ik.html)

    ![Simple IK](./assets/pics/SimpleIK.gif)

# Editors

-   **Camera Editor**

    Spline-based camera animation editor for smooth, programmable shots.

    [Preview](https://wwjll.github.io/three-chamber/cameraEditor.html)

    ![Camera Editor](./assets/pics/CameraEditor.gif)

# Rendering

-   **Path Tracing**

    Progressive WebGL path tracer for glTF scenes with HDR environment lighting and PBR materials, traced through the typed-array BVH in `extend/partition`.
    Tiled rendering splits each frame into an adjustable grid, and a stats panel reports load, compile, BVH and GPU data timings.

    [Preview](https://wwjll.github.io/three-chamber/pathTracing.html)

    ![Path Tracing](./assets/pics/PathTracing.gif)

-   **Path Tracing Transmission**

    Test bed for glass and other transmissive materials in the path tracer.
    A prism (the default) and a sphere on a checker floor make refraction easy to read, and the DragonAttenuation model adds colored volume absorption through `KHR_materials_transmission` and `KHR_materials_volume`.
    The panel edits color, IOR, thickness and attenuation, and a raster view renders the same scene with three.js transmission as a reference.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingTransmission.html)

    ![Path Tracing Transmission](./assets/pics/PathTracingTransmission.gif)

-   **Path Tracing Animated**

    Path tracing of animated glTF models with BrainStem selected by default and Michelle available in the model menu. If a model fails to load, the demo uses the same procedurally generated bending tube as BVH Compare.
    Each frame refits the BVH and rebuilds it only when its SAH cost drifts past a threshold, and the stats panel compares that with rebuilding every frame.
    Playback is drawn by the three.js rasterizer. Press `Render (path trace)` to freeze the current pose and path trace it, and `Play (raster)` to resume.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingAnimated.html)

    ![Path Tracing Animated](./assets/pics/PathTracingAnimated.gif)

-   **Path Tracing Lights**

    A procedural room lit by a desk spotlight, a point uplighter, and a rectangular wall panel. Toggle the caustic pass to compare how the glass egg focuses light onto the table.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingLights.html)

    ![Path Tracing Lights](./assets/pics/PathTracingLights.gif)

# Space Partition

-   **BVH Compare**

    Side-by-side comparison of BVH build settings on the same model, the animated Soldier by default: SAH or center splits, bin counts, and leaf sizes, in a grid of up to 3×3 views.
    Shows bounding boxes level by level, a traversal-cost heat map, single-ray picks, and refit versus rebuild while the model animates.
    Builds run in Web Workers on the reusable typed-array BVH in `extend/partition`.
    The BVH draws on ideas from [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) by Garrett Johnson.

    [Preview](https://wwjll.github.io/three-chamber/bvhCompare.html)

    ![BVH Compare](./assets/pics/BVHCompare.gif)

# Animation

-   **Tower Motion**

    Lightweight animation controller for BIM models with timeline-friendly motion.

    [Preview](https://wwjll.github.io/three-chamber/towerMotion.html)

    ![Tower Motion](./assets/pics/TowerMotion.gif)

# Visual Effects

-   **Outline Styles**

    White-background post-processing with six presets: technical illustration, clay model, patent line art, cartoon ink, comic halftone, and pencil sketch. Compare with the original render and adjust the outlines.
    The demo loads Khronos's [Sponza](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Sponza) and the animated Michelle from the three.js examples; skinned meshes are outlined every frame while they play. A procedural arcade courtyard is shown while scenes load and when they are unavailable.

    [Preview](https://wwjll.github.io/three-chamber/outlineStyles.html)

    ![Outline Styles](./assets/pics/OutlineStyles.gif)

-   **Ink Wash**

    Inspired by Bennett Poh's [Forgotten Colors: Capturing Sumi-e in 3D](https://bentobaux.github.io/posts/forgotten-colors-capturing-sumi-e-in-3d).

    A reusable pass that paints 3D scenes as Chinese ink wash, with ink shades, brush strokes, mist and paper bleed. Switch between a procedural shan shui landscape and Littlest Tokyo, in pure ink or traditional colour palettes.

    Models: Littlest Tokyo by Glen Fox (CC BY 4.0) and Stork by mirada via the three.js examples.

    [Preview](https://wwjll.github.io/three-chamber/inkWash.html) · [Change log](./docs/changes/2026-12-04-ink-wash.md)

    ![Ink Wash](./assets/webp/InkWash.webp)

-   **Dissolve**

    Custom dissolve shader injected through three.js `onBeforeCompile` for art-directed fades.

    [Preview](https://wwjll.github.io/three-chamber/dissolve.html)

    ![Dissolve](./assets/pics/Dissolve.gif)

-   **Mimic Roaming**

    Inspired by Cartesian Caramel's [How to make the Mini Mimic Effect in Blender 3.2](https://www.youtube.com/watch?v=dtmostVVuv8), remade in three.js.

    A tentacle creature that runs the Geometry Nodes "mini mimic" setup in real time in an endless world. Click or tap a spot to mark it red, and the creature walks there. The world is generated in 16 m chunks around the creature by `extend/roaming`: walls of mixed heights, pillars, stairs to a landing, and low blocks. Each chunk is hashed from its coordinates, so it comes back unchanged after it is unloaded. A minimap in the bottom-left corner flashes chunks green as they load and red as they unload. The creature walks on a smoothed distance field of the scene. It climbs walls, moves from wall to wall, and takes stairs like a ramp. Floor anchors are hashed per grid cell, and wall anchors are scattered once per face. Each anchor's leg curve is mixed toward the core, and the anchor's distance trims how far the curve grows. Legs whose path to the core is blocked by a wall retract. Ends-masked noise and the tapered tube are computed in one instanced vertex shader, which also drives the shadow pass.

    [Preview](https://wwjll.github.io/three-chamber/mimicRoaming.html)

    ![Mimic Roaming](./assets/pics/MimicRoaming.gif)

# Blog

More articles on my [Juejin blog](https://juejin.cn/user/46634010687316/posts).
