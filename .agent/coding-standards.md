# Coding Standards

## Comment Language

- All code comments and documentation comments must be written in English.
- This rule applies to source files, shaders, tests, scripts, and configuration
  files.
- Translate a non-English comment when modifying the surrounding code.
- User-facing documentation may use another language when the intended audience
  requires it.

## Comment Quality

- Explain intent, invariants, mathematical reasoning, and non-obvious tradeoffs.
- Do not restate code that is already self-explanatory.
- Keep terminology consistent with the identifiers and APIs used by the code.

## Simplicity and Trust

- Trust documented platform APIs, library contracts, and project-internal
  invariants. Do not add speculative guards for states those contracts exclude.
- Do not use redundant `typeof`, `Number.isFinite`, method-existence, or similar
  checks around values whose types are already established.
- Prefer default parameters, destructuring, optional chaining, and nullish
  coalescing over fallback wrappers and repeated validation.
- Validate values once at genuine boundaries such as user input, persisted data,
  external assets, and numerical algorithms that can produce non-finite values.
- Fail clearly when a required contract is violated instead of silently coercing
  an invalid value into a default.
- Extract a helper only when it names a meaningful concept or removes substantial
  duplication. Keep one-line expressions inline when they remain readable.

## Project Scope

- Focus on engineering and graphics prototype validation.
- Keep features and abstractions small enough to understand and experiment with.
- Avoid detailed production engineering systems unless explicitly requested;
  add only what the prototype needs to demonstrate its behavior.

## Examples

- Each example in `examples/` is exactly one HTML file and one JS file with
  the same base name, for example `bvhCompare.html` and `bvhCompare.js`.
- A worker entry used only by one example sits beside it, named
  `<example>_<name>.js`, for example `bvhCompare_bvhWorker.js`. Do not add
  other source files to `examples/`.
- Reusable code belongs in `extend/` next to the module it serves, written so
  other pages can reuse it. Example-specific settings stay in the example's
  JS file and are passed in.
- Load example models from online sources instead of adding them to the
  repository: the three.js example models at the pinned release
  (`https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/models/gltf/`)
  or the Khronos glTF Sample Assets
  (`https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/`).
  Load Draco decoders the same way, from the pinned three.js release. Only when
  no online model fits, generate geometry procedurally in the example's JS
  file, as `bvhCompare.js` does with its generated tube.

## Example Inspection Panels

- Every inspection panel in the top-left corner of an example (stats, timings,
  scene info) must be collapsible to its title line. Add a button for it to the
  GUI panel, for example `Collapse / expand stats`, and make the panel title
  toggle it with a `▾` / `▸` marker, as `pathTracing.js` does.
- Collapsing keeps the title line visible. Skip the stats refresh while the
  panel is collapsed.
- Use a different control, such as a switch that hides the whole panel, only
  when the user asks for it explicitly for that example. Record that request
  in the example's change log entry. `pathTracingLights.js` hides its panel
  this way at the user's request.

## Example Input

- Every mouse and keyboard interaction in an example must also work on touch
  screens, so the same page runs on PC and on mobile.
- Use Pointer Events (`pointerdown`, `pointermove`, `pointerup`,
  `pointercancel`) instead of separate mouse and touch handlers. They cover
  mouse, touch, and pen.
- Separate a tap or click from a drag with a small movement threshold, for
  example 6 CSS pixels between `pointerdown` and `pointerup`, so orbiting the
  camera does not also trigger a click action.
- Act only on the primary pointer (`event.isPrimary`). Cancel a pending tap
  when a second pointer goes down, so pinch and two-finger pan stay camera
  gestures. `mimicRoaming.js` follows this pattern.
- Do not rely on hover or on the keyboard alone. Give every keyboard shortcut
  an equivalent GUI control, and make hover-only feedback reachable by a tap.
- Keep `touch-action: none` on the canvas so the browser does not scroll or
  zoom the page during a gesture. `OrbitControls` sets it on its element.

## Attribution

- When an example or feature comes from someone else's idea, tutorial, or
  work, credit it in one short line with a link in the README entry and in
  the change log entry. Examples: "Inspired by …", "Originated from …",
  "Remade from … in three.js".
- Repeat the credit in the example's header comment.

## WSL Workspace Links

- When the repository is opened through a Windows-hosted Codex workspace backed
  by WSL, use Windows UNC paths for clickable file links in responses, for
  example: `\\wsl$\Ubuntu-26.04\home\user\project\src\file.js`.
- Do not use WSL-internal paths such as `/home/user/project/src/file.js` as
  clickable links in the Windows desktop app; the host-side link resolver may
  report that the file does not exist.
- Linux paths remain appropriate for commands executed inside WSL. This rule
  applies specifically to user-facing file links resolved by the Windows app.

## WSL Preview Server

- When developing in WSL, preview examples at
  `http://localhost:1234/<example>.html` and use this prefix for every
  preview link given to the user. `http://localhost:1234/` lists every
  example. WSL forwards `localhost` to Windows. Do not link the WSL VM IP; it
  changes when WSL restarts.
- `getAssetURL()` sends `localhost` pages to the asset origin
  `http://localhost:2000/`, so two servers must run: the Parcel dev server
  for `examples/` on 1234 and `http-server -p 2000 -c-1 --cors` in `assets/`,
  the same two servers `pnpm start` runs.
- `.proxyrc.js` adds the example list at `/` to the Parcel dev server. It
  also redirects a page requested in another letter case, or under the old
  `/examples/bundle/` prefix, to the page Parcel serves.
- Run both as enabled systemd user services so they start with WSL, and enable
  lingering once with `loginctl enable-linger <user>`. This needs
  `systemd=true` under `[boot]` in `/etc/wsl.conf`. Do not use transient
  `systemd-run` units or background shell jobs; they vanish when WSL restarts.
  User services do not load nvm, so `ExecStart` takes absolute paths:

  ```ini
  # ~/.config/systemd/user/three-chamber-preview.service
  [Unit]
  Description=three-chamber Parcel dev server for examples on 1234

  [Service]
  WorkingDirectory=/home/<user>/<repo>/examples
  ExecStart=/home/<user>/.nvm/versions/node/<version>/bin/node /home/<user>/<repo>/node_modules/parcel/lib/bin.js serve ./*.html --dist-dir ./dev-bundle/ --port 1234 --no-cache
  Restart=on-failure

  [Install]
  WantedBy=default.target
  ```

  The asset service runs `node_modules/http-server/bin/http-server -p 2000
  -c-1 --cors` with `WorkingDirectory` set to `/home/<user>/<repo>/assets`.
  Enable both with `systemctl --user enable --now <service>`. Stop the
  preview service before running `pnpm start`; both use port 1234.
- Parcel rebuilds on save, so a browser refresh loads the change. A build
  error in any example makes every example page show the error, while the
  list at `/` still loads. Run `pnpm run build-examples` only to check the
  production bundle.
- If a link does not respond, WSL may have shut down while idle. Open any WSL
  shell to start it, then check `systemctl --user status <service>`.
