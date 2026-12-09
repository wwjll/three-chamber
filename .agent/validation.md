# Validation

Run validation in tiers. Cheap checks always cover the whole repository;
expensive checks run only when a change can affect what they measure.

## Every Change

- Run `pnpm test`. The complete unit suite runs in under a second, so do not
  select a subset by changed file; contract tests intentionally span modules.
- Run `pnpm run lint`.
- Revisit this tier only if the suite grows beyond roughly ten seconds.

## Scoped Checks

- Changes under `examples/`, page entry points, or bundling configuration:
  run `pnpm run build-examples`.
- Shader or rendering changes: also follow
  [Required Validation for Path Tracer Changes](./path-tracer-roadmap.md#required-validation-for-path-tracer-changes).
- Before merging a change that affects rendering, run every applicable scoped
  check once more on the final revision.

## Browser Checks

- Check pages in the Codex in-app browser. Its tabs close at the end of the
  turn, so no browser processes outlive the check.
- `playwright.evaluate` runs in a read-only scope without
  `requestAnimationFrame`, `performance` or WebGL, and times out after about
  three seconds. Read the example's stats panel in short calls and time the
  interval from outside, for example samples per second between two reads.
- Use the browser's `viewport` capability for a specific size and reset it
  afterwards. The override forces a device pixel ratio of 1.
- To see which GPU renders a page, read the Windows
  `\GPU Engine(*engtype_3D)\Utilization Percentage` counter per process.
- Launch a separate headless browser only when a check needs something the
  in-app browser lacks, such as another device pixel ratio or the WebGL
  renderer string. Kill its whole process tree on every exit path, including
  interrupts (`taskkill /T /F` on Windows), and confirm that no headless
  browser remains afterwards; a leaked one keeps rendering and competes for
  the GPU.

## Continuous Integration

- The project works directly on `main` without other branches.
  `.github/workflows/deploy.yml` runs lint, tests, the Pages build and the
  deployment on every push to `main`. A manual run deploys only from `main`.
- CI reads the Node version from `.nvmrc` and the pnpm version from the
  `packageManager` field. Change those two sources instead of the workflow.
- Local Node is managed with nvm; run `nvm use` in the repository root.
