# AyatRender browser engine

The application serves `public/engine/ayatrender.wasm` directly. The player requires WebAssembly. It prefers WebGL 2 and uses Canvas 2D when a WebGL device cannot be created. Rust is only needed to rebuild the engine or generate the integration test fixtures.

## Keep the runtime in sync

**Automatic updates are off.** Starting the app, pushing commits, and opening pull requests do not run the [engine sync workflow](https://github.com/KNN-07/AyatRender/blob/main/.github/workflows/sync-engine.yml). The checked-in WASM remains the runtime until a maintainer accepts an update.

### Check locally

Run these commands from the repository root with Node.js 24+ and Git. A check needs no npm packages or Rust installation.

```sh
npm run sync:engine -- --check
npm run sync:engine
```

The first command reports the proposed revision without writing files. The second updates the working tree only when the upstream HEAD differs from a pin in either Cargo manifest or either lockfile. Both exit before installs or compilation when everything matches. For a specific reviewed commit, add `--rev=<full-40-character-SHA>` after the npm separator `--`. The `--dry-run` flag is an alias for `--check`.

For updates, install the project's locked dependencies, Chromium test browser and the Rust toolchain listed in [toolchain.txt](https://github.com/KNN-07/AyatRender/blob/main/engine/toolchain.txt). Run these commands from the repository root.

```sh
npm ci
npx playwright install --only-shell chromium
rustup toolchain install "$(cat engine/toolchain.txt)" --profile minimal --target wasm32-unknown-unknown
npm run sync:engine
git diff --stat
```

Use a reviewed upstream revision. Compiling third-party dependencies can execute their build scripts. A temporary build directory protects against partial updates, but is not a security sandbox. The command makes no commit or push. Review the result on a branch and submit a pull request.

### What gets checked

1. Resolve both dependency graphs in a temporary directory. Keep the selected git revision fixed across the engine and puppet generator.
2. Check the four runtime crates against the existing MIT text and the upstream openmoc3 provenance against [NOTICE](NOTICE). A changed copyright, license, provenance, unexpected git crate or registry dependency change requires a separate human review. Review [upstream licensing](https://github.com/Ayatsuri2D/ayatsuri_2d/blob/main/LICENSING.md) and applicable third-party notices before updating the baseline.
3. Rebuild the release WASM with the pinned Rust toolchain and locked dependencies. Run the Kiko rig tests and the browser fixtures for AOM and MOC3 on both WebGL and the software renderer.
4. Only after success, copy back the two manifests, lockfiles, compiled module and revision references in both READMEs and the notice. No avatar files are regenerated. A failed check leaves those files alone.

### Optional GitHub workflow

Before requesting a sync PR, confirm your repository permits GitHub Actions to create pull requests in **Settings → Actions → General → Workflow permissions**. This setup does not change repository permissions.

- **Manual** — Choose **Actions → Sync Ayatsuri2D → Run workflow** on `main`.
- **Daily** — Uncomment the two schedule lines under `on` in [sync-engine.yml](https://github.com/KNN-07/AyatRender/blob/main/.github/workflows/sync-engine.yml) and commit on `main`. The daily check is at 04:17 UTC. Each check consumes some runner time even when no update exists.
- **Turn daily checks off** — Comment out both schedule lines again. Manual dispatch remains available.

The workflow runs a lightweight check first. A matching revision or an open sync PR for that revision skips the build and publication jobs. Candidate builds have read-only permissions. A separate runner can propose the tested files in a **draft PR**, without running candidate code or merging it. If the permission to open PRs is disabled, prefer the local command and open a PR yourself.

## Rebuild

To rebuild the existing revision, run these from this directory with Node.js and rustup.

```sh
rustup toolchain install "$(cat toolchain.txt)" --profile minimal --target wasm32-unknown-unknown
./build.sh
```

The script builds the locked release and updates the public WASM file. Keep that file in sync with changes to the bridge and its TypeScript consumer.

## Browser test

After installing the app's npm dependencies and Playwright Chromium, run the following from this directory with Node.js 22.13 or newer.

```sh
cargo run --locked --example fixture
node test.mjs
AYAT_SOFTWARE=1 node test.mjs
```

The fixture generator writes a small original rig to `target/fixture` in AOM and MOC3 formats. The Chromium test runs the public WASM against both versions. It checks texture lookup, clipping by a hidden mesh, offscreen compositing, parameter changes, expressions, motion looping, physics, disposal and malformed inputs. Playwright intercepts the test requests locally.

## Integration

`src/engine/index.ts` exposes `loadModel(files, entry?)`. Pass unpacked files with relative paths in their names or `webkitRelativePath`. The optional entry selects a particular AOM or model3.json. The loader resolves all model references locally. It does not fetch remote model assets.

Each rig owns a WASM instance and a private WebGL 2 canvas. The Rust bridge imports the payload and sidecars, reports static geometry and metadata once, then exposes typed buffers for each frame. The host writes parameter values, using authored defaults for omitted values. The bridge applies animation, expressions and optional physics before evaluating the puppet. Render with elapsed seconds on a transformed 2D context. The model canvas is centered on the local origin and is 1000 units tall. Pass an empty motion name to stop or a null expression to return to neutral. Dispose of the rig when replacing it.

The renderer uses premultiplied textures, mask surfaces and offscreen layers. It caps the private render target at 2048 by 1440 pixels and allows up to 16 nested offscreen layers. The host controls output dimensions, effects and the scene transform. Motion audio, user-data events, pose3 part switching and editor compositions are outside this bridge.

## Software rendering

When WebGL 2 is unavailable at startup, the CPU path rasterizes the same textured triangles and masks from the WASM player. It uses a render surface of up to 960 × 640 pixels per rig, nearest-neighbor texture samples and Canvas 2D blending. Advanced blend modes and edge filtering can differ from the GPU path. The final stage still uses the chosen output dimensions. Expect a lower frame rate in software, particularly with several models. A working GPU is recommended for streaming.

## Credits

The engine links the MIT-licensed `ayatsuri-core`, `ayatsuri-format`, `ayatsuri-import` and `openmoc3` crates from [Ayatsuri2D 0.6.6](https://github.com/Ayatsuri2D/ayatsuri_2d/tree/c103e5331398ce66cbba872734e1615902940e0a). Paint-document import is disabled. The browser renderer follows the color and alpha equations in the MIT runtime's `compose` module.

See [the shared MIT license](../public/engine/Ayatsuri2D-LICENSE.txt), [openmoc3 provenance](NOTICE) and [dependency licenses](../public/engine/ThirdParty-LICENSES.txt). The upstream contributors credit Sakura Motion's PurismCore. Live2D and Cubism are trademarks of Live2D Inc. This independent implementation includes no Cubism SDK or third-party model artwork.
