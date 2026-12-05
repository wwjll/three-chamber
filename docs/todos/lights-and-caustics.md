# Light room follow-ups

## Reduce fireflies in the room example

Use `pathTracingLights` with a fixed camera, lights, render scale, and sample
count. The room no longer runs the caustic pass, so bright outliers come from
camera paths. Measure highlight outliers and compare the mean against a long
reference render so variance improvements preserve the intended lighting.

## Make smooth-surface caustics cheaper

Do this in the [dedicated caustic example](./transmission-effect-examples.md#caustics)
once it exists. Profile photon tracing, camera visibility checks, and
accumulation separately. Improve time to reach comparable noise on its
caustic. Record frame time and the caustic's mean brightness at a fixed view
and resolution before and after the change.

After each improvement, refresh the affected README animation (WebP) and update the
decision or change log with the measured results.
