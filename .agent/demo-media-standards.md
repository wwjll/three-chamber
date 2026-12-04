# Demo Media Standards

## Browser Captures

- Capture example screenshots and GIFs with an exact browser viewport of 1280
  by 800 pixels.
- Preserve the full viewport in screenshots and every GIF frame; do not crop
  or stretch the capture.
- Show the front of the scene or subject whenever possible, not its back or a
  steep side view. If the default camera does not face the front, move the
  camera before recording. For animated subjects that turn, time the key
  moment of the recording, such as a pause or a converged frame, to land on a
  front-facing pose.
- Store final media in `assets/pics/` and reference those files from
  `README.md`.

## Animated GIFs

- Encode GIFs as an infinite loop and keep the interaction readable at normal
  playback speed.
- Reset the example to a deterministic initial state before recording.
- Every GIF is exactly 960 by 600 pixels: the 1280 by 800 capture scaled
  uniformly by 0.75. Do not change the size to save file size. There is no
  file size limit, but report the size of each GIF to the user.
- Keep each GIF between 5 and 8 seconds long, unless the user asks for
  something else.
- Show only the example's core feature from its default state. Do not switch
  GUI options during the recording unless the user asks for a specific
  switch.
- Favor sharpness. Use 256 colors and keep at least about 5 frames per second
  of real time. Make sure text in the stats overlay is legible at 960 by 600.
- Path tracing scenes that converge slowly may be shown as a time-lapse. Cap
  the delay of each frame so the GIF stays within 8 seconds. Long loading
  stalls may be shortened the same way. Say so in the change log entry.
- Encoding: use one global palette without dithering, built from the first,
  middle, and last frames. Write only the pixels that changed since the
  previous frame and mark the rest transparent. Size the change threshold by
  brightness, so that faint ghosts cannot linger on dark backgrounds. Keep the
  threshold low enough that it does not visibly blur moving detail.

## Updating Media Before a Push

- Before committing or pushing a batch to `main`, list the examples whose
  appearance or interaction changed in the batch, together with their media
  in `assets/pics/`.
- Ask the user whether to recapture the screenshot or record a new GIF for
  each listed example. Wait for the answer before committing.
- Include recaptured media in the same batch and mention it in the change log
  entry.
