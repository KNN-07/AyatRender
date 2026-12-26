# AyatRender browser engine

The application serves `public/engine/ayatrender.wasm` directly. The player requires WebAssembly. It prefers WebGL 2 and uses Canvas 2D when a WebGL device cannot be created. Rust is only needed to rebuild the engine or generate the integration test fixtures.

## Rebuild

Run the following from this directory with a recent Rust toolchain.

```sh
rustup target add wasm32-unknown-unknown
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
