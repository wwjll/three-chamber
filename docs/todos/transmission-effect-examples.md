# Dedicated examples for caustics, dispersion, and scattering

`examples/pathTracingTransmission.html` is a test bed for refraction and
Beer-Lambert absorption in solid glass: a prism, DragonAttenuation, and
A Beautiful Game under an HDR environment and one point light.
`examples/pathTracingLights.html` is a room for analytic lights. Caustics,
dispersion, and scattering each need their own example. Those two scenes are
not built to show these effects, so they would render too faintly or noisily
to judge. Do not add the effects back to either example.

## Caustics

The photon pass in `extend/path-tracing/Caustics.js` stays in the library,
off by default, and no example turns it on. The lights room used to enable it
for the glass egg under the desk lamp; it was removed there so the room stays
a lighting reference. A caustic example needs a small, bright light, a smooth
glass or metal caster, and a plain receiver close by. It should compare the
pass on and off at the same sample count, show the cost per frame, and take
over the caustic cost work in [Light room follow-ups](./lights-and-caustics.md).

## Dispersion

The transmission example no longer edits dispersion: colored fringes are hard
to see on its HDR background. Loaded models still render the dispersion they
were authored with. A dispersion example needs a narrow beam of white light
through a prism or faceted gem onto a dark receiver, so the spectrum spreads
into visible bands. It should show how fast the single-wavelength paths
converge.

## Scattering

The path tracer has no participating media. A solid dielectric only absorbs
along each segment, and the `subsurface` term in `brdf.glsl.js` is a diffuse
approximation, not volume scattering. A scattering example comes after the
medium model: scattering and absorption coefficients with free-flight
sampling inside closed meshes. Show it with materials where light visibly
spreads under the surface, such as wax, jade, milk, or skin, lit from behind
or from one side.

Pick each item up when the effect it shows is next changed. Add the example to
the README with its own animation (WebP), as described in the
[demo media standards](../../.agent/demo-media-standards.md).
