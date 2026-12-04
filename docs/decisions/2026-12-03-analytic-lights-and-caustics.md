# Analytic lights and first-surface caustics

## Decision

Collect visible three.js point, spot, directional, and rectangular area lights
when compiling a scene. Repack their parameters in place while the light count
stays the same. Sample one light uniformly at each non-delta vertex. Use next
event estimation (NEE) for point, spot, and directional lights. For rectangular
lights, combine NEE with hits from BSDF-sampled rays using the power heuristic.
Environment and emissive-mesh lighting still come from path hits.

A rectangle emits from its front and lets rays continue past it. A real
fixture also has a housing and surfaces that block or scatter light. Model
those separately, as in the room's wall panel. The point and spot lights have
no visible emitting surface. Shadow rays filter thin glass with its
transmission, Fresnel loss, and tint. Solid glass bends light, so its
contribution requires sampling a refracted path.

## Caustic pass

The optional pass emits photons from the compiled lights and walks smooth
dielectric reflection and refraction. At the first non-delta surface, a path
with at least one direction-changing delta event can contribute if that
surface is visible to the perspective camera. Project the hit to the image,
apply the camera's pixel-area conversion, and average the result over the
emitted photons and completed passes. Add this average before tone mapping.

For that same path class, the camera integrator gives ownership of rectangular
emitter hits to the caustic pass when enabled. The current pass omits paths
that need another diffuse bounce to reach the camera or that reach it through
a specular chain. Smooth opaque metals use the existing GGX lobe and are not
traced as delta photon bounces. Full bidirectional sampling would cover more
paths. Camera-only tracing remains useful but cannot reach a point or spot
emitter through a specular chain by chance.

## Dispersion

Keep RGB transport until a dielectric event in dispersive solid glass. Then
sample one wavelength, apply its normalized linear-sRGB weight, and use
Cauchy's wavelength-dependent IOR for later dispersive interactions. In real
light, every wavelength has its own energy and material response. Here lights
and materials still carry RGB values, Cauchy's equation approximates the
change in IOR, polarization is ignored, and negative sRGB components from the
spectral conversion are clipped. Full spectral transport would require
spectral inputs and a different color pipeline.

## Reference scene

`pathTracingLights` uses a procedural closed room with a desk spot, a point
light inside an uplighter bowl, and a rectangular emitter with a housing on
the back wall. The glass egg makes the desk lamp's caustic easy to isolate.
All lighting comes from the fixtures. The camera allows a small orbit and zoom
around a front view. The example enables caustics by default for comparison
with the pass off. The renderer API defaults to off.
