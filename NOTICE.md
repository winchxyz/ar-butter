# Third-party notices

`ar-butter` bundles or depends on the following components. Each keeps its own
licence; nothing in [LICENSE.md](LICENSE.md) modifies them, and all of them are
permissive enough to be redistributed inside a noncommercial or a commercial
build. Their attribution requirements, however, survive both — you must ship
these notices with any distributed build.

Versions are those resolved at the time of writing; re-check when upgrading.

## Runtime dependencies

| component | version | licence | notes |
|---|---|---|---|
| [three.js](https://threejs.org) | 0.185.1 | MIT | Copyright © 2010–2025 three.js authors |
| [Rapier](https://rapier.rs) (`@dimforge/rapier3d-compat`) | 0.20.0 | Apache-2.0 | Copyright © Dimforge. Ships a WASM blob. |
| [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) (`@mediapipe/tasks-vision`) | 1.0.1 | Apache-2.0 | Copyright © Google LLC |
| [d3-delaunay](https://github.com/d3/d3-delaunay) | 6.0.4 | ISC | Copyright © Mike Bostock |
| [Delaunator](https://github.com/mapbox/delaunator) | 5.1.0 | ISC | Copyright © Mapbox |
| [robust-predicates](https://github.com/mourner/robust-predicates) | 3.0.3 | Unlicense | Public domain dedication |

Apache-2.0 requires that you retain the licence, the copyright notices, and any
`NOTICE` file contents from those projects, and that you state significant
changes if you modify them. This project does not modify either Apache-2.0
component — both are consumed unmodified from npm.

## Vendored model weights

`npm run vendor` downloads the MediaPipe **hand_landmarker** task bundle
(float16) from Google's model storage into `public/mediapipe/models/`. It is
covered by Apache-2.0 and by Google's model terms, and it is **not** committed to
this repository — `.gitignore` excludes `public/mediapipe/`, and the script
regenerates it. A distributed build does include it, so the Apache-2.0
attribution above applies to any release.

The same script vendors the MediaPipe WASM runtime out of `node_modules` so the
game has no network dependency at run time, which is a requirement for an
offline desktop build.

## Development dependencies

TypeScript (Apache-2.0), Vite (MIT), Vitest (MIT) and `@types/*` packages
(MIT, via DefinitelyTyped) are build-time only and are not redistributed in a
build output.

## Not covered here

`public/models/butter.glb` is an authored asset with no recorded provenance or
licence. It is excluded from this repository and is not covered by this file. See
[COPYRIGHT.md](COPYRIGHT.md) for why that matters before any release.
