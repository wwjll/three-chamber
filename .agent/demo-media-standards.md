# Demo Media Standards

## Browser Captures

- Capture example screenshots and recordings with an exact browser viewport
  of 1280 by 800 pixels.
- Preserve the full viewport in screenshots and every animation frame; do not
  crop or stretch the capture.
- Show the front of the scene or subject whenever possible, not its back or a
  steep side view. If the default camera does not face the front, move the
  camera before recording. For animated subjects that turn, time the key
  moment of the recording, such as a pause or a converged frame, to land on a
  front-facing pose.
- Reset the example to a deterministic initial state before recording.
- Save each recording first as a lossless master video in `assets/videos/`,
  named after the example, such as `assets/videos/bvhCompare.mkv`. Keep it at
  1280 by 800 and the capture frame rate. The directory is ignored by Git, so
  masters stay local and can be encoded again without reopening the example.
- Store final screenshots and animations as WebP in `assets/webp/`, and
  reference those files from `README.md`. Encode screenshots with FFmpeg as
  lossy WebP at quality 85 and the full 1280 by 800 capture size.

## Capture Size Pitfalls

- Device metrics emulation does not change what the CDP screencast
  (`Page.startScreencast`) captures: it records the real window viewport.
  An emulated 1280 by 800 viewport in a smaller window gives frames of the
  window size, which then look stretched once scaled to 960 by 600.
- Size the real window instead. Start headless browsers with a screen
  larger than the capture, such as `--screen-info={1920x1200}`, then resize
  the window until `innerWidth` and `innerHeight` read exactly 1280 by 800.
  Window chrome makes the outer size larger than the viewport, so read the
  viewport back and adjust instead of assuming an offset.
- Calling `Page.bringToFront` can shrink the viewport again. Bring the page
  to front first, then resize, then check the viewport, and start the
  screencast last.
- Check the size of every captured frame, not only the first, before
  building the master. Discard the recording if any frame is not 1280 by
  800 rather than scaling it to fit.
- Clean up headless browsers as described under Browser Checks in
  [`validation.md`](./validation.md).

## Animated WebP

- Encode with FFmpeg only. Do not write or keep a custom encoder, palette
  builder, or frame-differencing code in the repository. FFmpeg is not a
  project dependency; use a build on the `PATH` that includes `libwebp` and
  `libx264`.
- Build the master from the captured frames at their real timestamps, for
  example frames listed with their durations in an FFmpeg concat file:

  ```sh
  ffmpeg -f concat -safe 0 -i frames.txt -vf fps=60 -t 8 \
    -c:v libx264rgb -crf 0 assets/videos/bvhCompare.mkv
  ```

- Encode README animations from the master as lossy animated WebP at quality
  85, 15 frames per second, exactly 960 by 600 pixels (the capture scaled
  uniformly by 0.75), looping forever, without audio:

  ```sh
  ffmpeg -i assets/videos/bvhCompare.mkv \
    -vf "fps=15,scale=960:600:flags=lanczos" \
    -c:v libwebp_anim -lossless 0 -quality 85 -compression_level 6 \
    -loop 0 -an assets/webp/BVHCompare.webp
  ```

- Name each WebP like the GIF it replaces, such as `IKModelPick.webp` for
  `IKModelPick.gif`.

- Do not lower the size, frame rate, or quality to save file size. There is
  no file size limit, but report the size of each file to the user.
- Keep each animation between 5 and 8 seconds long, unless the user asks for
  something else. Keep the interaction readable at normal playback speed.
- Show only the example's core feature from its default state. Do not switch
  GUI options during the recording unless the user asks for a specific
  switch.
- Path tracing scenes that converge slowly may be shown as a time-lapse:
  speed up the master with FFmpeg, for example with `setpts`, so the result
  stays within 8 seconds. Long loading stalls may be shortened the same way.
  Say so in the change log entry.
- After encoding, check with FFmpeg that the file is 960 by 600, loops, and
  has the expected duration and frame count. Extract a frame and check that
  text in the stats overlay is legible and thin colored lines keep their
  color.

## Updating Media Before a Push

- Before committing or pushing a batch to `main`, list the examples whose
  appearance or interaction changed in the batch, together with their media
  in `assets/webp/`.
- Ask the user whether to recapture the screenshot or record a new animation
  for each listed example. Wait for the answer before committing.
- Include recaptured media in the same batch and mention it in the change log
  entry.
