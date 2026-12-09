# Change Log

## Entries

- [2026-12-08 · Add an optional SDF surface to the path tracer and the SDF Clay example](./2026-12-08-path-tracing-sdf-clay.md)
- [2026-12-07 · Add the SDF Fractal Architecture example](./2026-12-07-sdf-fractals.md)
- [2026-12-05 · Switch README media to WebP and update several examples](./2026-12-05-webp-media-and-example-updates.md)
- [2026-12-04 · Add the Ink Wash example and a reusable ink wash pass](./2026-12-04-ink-wash.md)
- [2026-12-04 · Add the Mimic Roaming example and an endless roaming world](./2026-12-04-mimic-roaming.md)
- [2026-12-03 · Add analytic lighting and a caustic room example](./2026-12-03-analytic-lights-and-caustics.md)
- [2026-11-26 · Add animated path tracing and morph target normals](./2026-11-26-animated-path-tracing.md)
- [2026-11-26 · Add a generic BVH, path tracing transmission and README example GIFs](./2026-11-26-generic-bvh-and-transmission.md)
- [2026-11-23 · Upgrade three to r187, add CI checks and path tracing diagnostics](./2026-11-23-three-r187-upgrade.md)

## Adding an entry

- Add one entry per push to `main`. Group all commits in that push into the
  same entry.
- Name the file `YYYY-MM-DD-topic.md` using the date the batch lands on `main`
  and a short, lowercase English topic. Add it to the top of the index.

## Commit messages

- Write a short, single-line subject that summarizes the change.
- Put motivation, implementation details, and validation in the change log.
- Use a single `See docs/changes/YYYY-MM-DD-topic.md` line as the body of the
  last commit in the push, with the actual path to the entry.

## Entry template

    # Short change summary

    ## Motivation

    Explain why the batch was needed.

    ## Changes

    - Group related changes by feature or subsystem.

    ## Validation

    - Record the checks run and their results.

    ## Compatibility and migration

    Describe any action readers need to take. Omit this section when it does
    not apply.
