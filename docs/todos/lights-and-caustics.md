# Light room follow-ups

## Reduce fireflies in the room example

Use `pathTracingLights` with a fixed camera, lights, render scale, and sample
count. Compare camera-only and combined output to identify whether bright
outliers come from camera paths or photon splats. Measure highlight outliers
and compare the mean and the glass egg's caustic against a long reference
render so variance improvements preserve the intended lighting.

## Make smooth-surface caustics cheaper

Profile photon tracing, camera visibility checks, and accumulation separately
in the room. Improve time to reach comparable noise on the glass egg's
caustic. Record frame time and the caustic's mean brightness at a fixed view
and resolution before and after the change.

After both improvements, refresh the README GIF and update the decision or
change log with the measured results.
