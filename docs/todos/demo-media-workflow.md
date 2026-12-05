# Reusable demo media workflow

Browser screenshots and README animations currently require one-off capture
steps. Before the next batch of demo media, turn the capture into a repository
CLI with reusable example presets. Encoding stays with FFmpeg; the repository
does not keep its own encoder. A skill can document how to invoke the CLI and
review its output if the workflow needs to be reused across projects.

## Capture, encode, and review

- Keep the URL, initial camera, ready condition, input sequence, and timing in
  per-example presets. Share the browser capture code. Capture a full
  1280 × 800 viewport as lossless frames with their timestamps and write the
  lossless master video to `assets/videos/`.
- Call FFmpeg with the commands in the [demo media standards](../../.agent/demo-media-standards.md)
  for the master and the 960 × 600 looping WebP. Do not add palette,
  dithering, or frame-differencing code.
- Validate dimensions, duration, frame count, and looping with FFmpeg, and
  report output size. Review an extracted frame for the stats text and thin
  colored lines. Try the same CLI with presets for `mimicRoaming` and
  `ikModelPick`.
