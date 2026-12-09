# three-chamber

A collection of three.js experiments, from robot kinematics and camera tooling
to physically based rendering and shader effects.

Each demo in `examples/` is a single page. The reusable parts behind them live
in `extend/`: kinematic solvers and robot rigs, a WebGL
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
server for `assets/` on port `2000`. Open `http://localhost:1234/` to choose
an example. If models or textures fail to load, check that the asset server is
running and port `2000` is reachable.

# Kinematics and Robotics

-   **IK Model Pick**

    UR3e + Robotiq pick-and-place demo with recorded full-chain keyframes, configurable orientation constraints, DLS IK, staged motion, and physics-based cube grasp/release.

    [Preview](https://wwjll.github.io/three-chamber/ikModelPick.html)

    ![IK Model Pick](./assets/webp/IKModelPick.webp)

# Rendering

-   **Path Tracing**

    Progressive WebGL path tracer for glTF scenes with HDR environment lighting and PBR materials, traced through the typed-array BVH in `extend/partition`.
    Tiled rendering splits each frame into an adjustable grid, and a stats panel reports load, compile, BVH and GPU data timings.

    [Preview](https://wwjll.github.io/three-chamber/pathTracing.html)

    ![Path Tracing](./assets/webp/PathTracing.webp)

-   **Path Tracing Transmission**

    Test bed for glass and other transmissive materials in the path tracer.
    A prism (the default) on a checker floor makes refraction easy to read, and the DragonAttenuation and Khronos A Beautiful Game models add real `KHR_materials_transmission` and `KHR_materials_volume` assets.
    The panel edits color, IOR, thickness and attenuation, plus a point light above the model. Tiles split each sample over several frames to keep heavy scenes responsive.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingTransmission.html)

    ![Path Tracing Transmission](./assets/webp/PathTracingTransmission.webp)

-   **Path Tracing Animated**

    Path tracing of animated glTF models with BrainStem selected by default and Michelle available in the model menu. If a model fails to load, the demo uses the same procedurally generated bending tube as BVH Compare.
    Each frame refits the BVH and rebuilds it only when its SAH cost drifts past a threshold, and the stats panel compares that with rebuilding every frame.
    Playback is drawn by the three.js rasterizer. Press `Render (path trace)` to freeze the current pose and path trace it, and `Play (raster)` to resume.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingAnimated.html)

    ![Path Tracing Animated](./assets/webp/PathTracingAnimated.webp)

-   **Path Tracing Lights**

    A procedural room lit by a desk spotlight, a point uplighter, and a rectangular wall panel, each with its own controls.

    [Preview](https://wwjll.github.io/three-chamber/pathTracingLights.html)

    ![Path Tracing Lights](./assets/webp/PathTracingLights.webp)

-   **SDF Fractal Architecture**

    Fly through an endless fractal temple and Menger sponge, built from signed distance fields in a single shader.
    Based on Inigo Quilez's [articles](https://iquilezles.org/articles/).

    [Preview](https://wwjll.github.io/three-chamber/sdfFractals.html) · [Change log](./docs/changes/2026-12-07-sdf-fractals.md)

    ![SDF Fractal Architecture](./assets/webp/SdfFractals.webp)

-   **Path Tracing SDF Clay**

    Sculpt clay from smoothly blended spheres, boxes, capsules and tori, path traced together with the rest of the scene.
    Based on Inigo Quilez's [smooth minimum](https://iquilezles.org/articles/smin/).

    [Preview](https://wwjll.github.io/three-chamber/pathTracingClay.html) · [Change log](./docs/changes/2026-12-08-path-tracing-sdf-clay.md)

    ![Path Tracing SDF Clay](./assets/webp/PathTracingClay.webp)

# Space Partition

-   **BVH Compare**

    Side-by-side comparison of BVH build settings on the same model, the animated Soldier by default: SAH or center splits, bin counts, and leaf sizes, in a grid of up to 3×3 views.
    Shows bounding boxes level by level, a traversal-cost heat map, single-ray picks, and refit versus rebuild while the model animates.
    Builds run in Web Workers on the reusable typed-array BVH in `extend/partition`.
    The BVH draws on ideas from [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) by Garrett Johnson.

    [Preview](https://wwjll.github.io/three-chamber/bvhCompare.html)

    ![BVH Compare](./assets/webp/BVHCompare.webp)

# Visual Effects

-   **Outline Styles**

    Compare six adjustable outline styles with the original render, from technical illustration to pencil sketch.

    [Preview](https://wwjll.github.io/three-chamber/outlineStyles.html) · [Change log](./docs/changes/2026-12-03-analytic-lights-and-caustics.md)

    ![Outline Styles](./assets/webp/OutlineStyles.webp)

-   **Ink Wash**

    Inspired by Bennett Poh's [Forgotten Colors: Capturing Sumi-e in 3D](https://bentobaux.github.io/posts/forgotten-colors-capturing-sumi-e-in-3d).

    A reusable pass that paints 3D scenes as Chinese ink wash, with ink shades, brush strokes, mist and paper bleed. Switch between a procedural shan shui landscape and Littlest Tokyo, in pure ink or traditional colour palettes.

    Models: Littlest Tokyo by Glen Fox (CC BY 4.0) and Stork by mirada via the three.js examples.

    [Preview](https://wwjll.github.io/three-chamber/inkWash.html) · [Change log](./docs/changes/2026-12-04-ink-wash.md)

    ![Ink Wash](./assets/webp/InkWash.webp)

-   **Dissolve**

    Custom dissolve shader injected through three.js `onBeforeCompile` for art-directed fades.

    [Preview](https://wwjll.github.io/three-chamber/dissolve.html)

    ![Dissolve](./assets/webp/Dissolve.webp)

-   **Mimic Roaming**

    Inspired by Cartesian Caramel's [How to make the Mini Mimic Effect in Blender 3.2](https://www.youtube.com/watch?v=dtmostVVuv8), remade in three.js.

    Click or tap to guide a tentacled creature up walls and stairs in an endless world.

    [Preview](https://wwjll.github.io/three-chamber/mimicRoaming.html) · [Change log](./docs/changes/2026-12-04-mimic-roaming.md)

    ![Mimic Roaming](./assets/webp/MimicRoaming.webp)

-   **Tower Motion**

    Exploded floor view for BIM-style buildings. Floors above the chosen level lift one after another with an adjustable stagger and easing, fade to see-through ghosts, and the uncovered floor lights up.
    A new level can be picked mid-animation, and a stats panel shows each floor's lift and the draw cost.

    [Preview](https://wwjll.github.io/three-chamber/towerMotion.html)

    ![Tower Motion](./assets/webp/TowerMotion.webp)

# Blog

More articles on my [Juejin blog](https://juejin.cn/user/46634010687316/posts).

# Example Index

-   **Kinematics and Robotics**
    -   [IK Model Pick](https://wwjll.github.io/three-chamber/ikModelPick.html)
    -   [Simple IK](https://wwjll.github.io/three-chamber/ik.html)
    -   [DH Links](https://wwjll.github.io/three-chamber/dhLinks.html)
-   **Editors**
    -   [Camera Editor](https://wwjll.github.io/three-chamber/cameraEditor.html)
-   **Rendering**
    -   [Path Tracing](https://wwjll.github.io/three-chamber/pathTracing.html)
    -   [Path Tracing Transmission](https://wwjll.github.io/three-chamber/pathTracingTransmission.html)
    -   [Path Tracing Animated](https://wwjll.github.io/three-chamber/pathTracingAnimated.html)
    -   [Path Tracing Lights](https://wwjll.github.io/three-chamber/pathTracingLights.html)
    -   [Path Tracing Diagnostics](https://wwjll.github.io/three-chamber/pathTracingDiagnostics.html)
    -   [SDF Fractal Architecture](https://wwjll.github.io/three-chamber/sdfFractals.html)
    -   [Path Tracing SDF Clay](https://wwjll.github.io/three-chamber/pathTracingClay.html)
-   **Space Partition**
    -   [BVH Compare](https://wwjll.github.io/three-chamber/bvhCompare.html)
-   **Visual Effects**
    -   [Outline Styles](https://wwjll.github.io/three-chamber/outlineStyles.html)
    -   [Ink Wash](https://wwjll.github.io/three-chamber/inkWash.html)
    -   [Dissolve](https://wwjll.github.io/three-chamber/dissolve.html)
    -   [Mimic Roaming](https://wwjll.github.io/three-chamber/mimicRoaming.html)
    -   [Tower Motion](https://wwjll.github.io/three-chamber/towerMotion.html)
