# AyatRender

A local performance studio for 2D avatars. The renderer uses the [Ayatsuri2D](https://github.com/Ayatsuri2D/ayatsuri_2d/tree/c103e5331398ce66cbba872734e1615902940e0a) Rust runtime compiled to WebAssembly. The project includes a browser app, an Electron desktop app, an optional local plugin bridge, and the AyatLink iOS face tracker.

## Open the studio

**Linux x86-64 archive** — Extract the archive, keep the folder intact, and run the AyatRender executable inside. Use a graphical desktop with WebGL 2 and Chromium sandbox support. The archive is unsigned. The two models and local tracking assets are included. No account is needed.

**From source** — Use Node.js 24 or newer with npm. For the browser, run these in the project folder and open [the local studio](http://127.0.0.1:4187) in a current desktop Chromium browser.

```sh
npm ci
npm run dev
```

For the [desktop app](desktop/README.md), install both dependency sets. The desktop command builds the app and opens it on the computer running the command.

```sh
npm ci
npm --prefix desktop ci
npm run desktop
```

Use the same entry point each time. The desktop app, development server and production preview store their libraries separately. Browser storage can be cleared by the browser or operating system. Keep the original files.

## First performance

1. **Model** opens Kiko or Kiko Mint. Drag to place the model. Scroll or pinch to zoom and double-click to reset. Turn on Look at cursor to move the head without camera access.
2. **Camera** and **Mic** are off at startup. Turn them on separately. In Tracking, select devices, look straight ahead, and choose Set resting pose. Hand tracking is optional. A model needs rigged hand parameters to show finger movement.
3. **Mapping** connects inputs to model parameters and lets you change ranges, invert axes or hold values. **iPhone → Face Lab** adds per-input response curves, calibration, delay, smoothing, live monitoring, equation outputs and JSON profiles. After adding named outputs, run Map automatically again or assign individual outputs in Mapping. Automatic mapping replaces manual assignments.
4. **Perform** with 1–7 for expressions, 0 for neutral, Shift+1–4 for motions, Space to stop and R to reset. Reassign actions in Hotkeys. The desktop menu optionally enables global combinations with Ctrl, Alt or Meta. In a browser keep the studio tab visible and focused for shortcuts.
5. Add backgrounds, layers and effects. **Items → Live models** adds puppets driven by the same input stream, with up to three different extra rigs. Hide, lock, reorder, mirror or attach items to head movement. Save a named scene in Scenes. Reusing a name updates that scene. Scene JSON references local library IDs. It does not embed imported files.
6. **Output** opens the stage without controls. Use a window capture source in OBS. For reliable chroma keying select a solid green or blue backdrop. Desktop supports transparent window output when the compositor and capture method preserve alpha. In the browser, transparent PNGs preserve alpha even if window capture does not.
7. **Photo** downloads a PNG. **Record** starts recording and a second press saves the video. Enable Record microphone with Mic already on to record voice. Recording buffers data in memory, so use OBS for long sessions. FPS and resolution are targets and depend on the GPU and encoder.

### Import

Open a self-contained .aom, or a folder or ZIP containing one .model3.json, its .moc3, texture pages and sidecars. Keep paths intact. For multiple models use separate bundles. The studio loads physics, expressions and motions, with support depending on the particular rig. It rejects archives over 384 MiB uncompressed or 2,048 entries. Imported models, media, hotkeys, profile settings, per-model mappings and scenes stay in local storage. Animated images use ImageDecoder where supported. A static frame is the fallback.

## iPhone and iPad

Open [AyatLink.xcodeproj](ios/AyatLink.xcodeproj) on a Mac in Xcode 15 or newer, select your development team, sign, and run on an iOS 16+ device with ARKit face tracking. See [the device instructions](ios/README.md).

- Desktop users can enable **AyatRender → AyatLink phone relay (LAN)**. Browser users run `npm run link` in another terminal.
- Select **iPhone → Connect → AyatLink** and turn on Phone link. Enter the displayed private IPv4 address and six-digit code in AyatLink. The phone sends expression coefficients and pose, with no images or audio.
- Use only trusted private Wi-Fi. The pairing code and tracking frames travel in cleartext. UDP adapters have no authentication. Keep the code off stream and shut down the relay after use.
- The [relay guide](link/README.md) covers experimental external trackers, ports and the wire format. The desktop returns to webcam or idle control when phone frames expire.

## Connections

| Direction | Setup |
| --- | --- |
| Plugin into AyatRender | Enable Plugin bridge (local) in the desktop menu or run `npm run bridge`. Turn on Allow local plugins in Settings and approve expected requests only. [API subset and limits](bridge/README.md) |
| AyatRender into VTube Studio | In Face Lab → Send, select the actual VTube Studio API port and approve the connection in VTube Studio. Avoid running the local plugin bridge on that port. |
| AyatRender into a VMC receiver | Run the phone relay, enable Phone link and VMC in Face Lab, and receive expression values on 127.0.0.1 UDP 39539. [Profiles and equations](src/lab/README.md) |

All camera, microphone, LAN and plugin functions are opt-in. Avoid running multiple studios connected to the same receiver.

## Compatibility

This is an independent implementation. It covers part of the workflows described in [VTube Studio](https://denchisoft.com/), its [API](https://github.com/DenchiSoft/VTubeStudio), and [VBridger](https://store.steampowered.com/app/1898830/VBridger/). It does not provide complete product parity.

- There is no Steam Workshop or VNet session integration, native Twitch redeems, NVIDIA-specific tracker, virtual-camera driver, NDI or Spout output.
- Face Lab uses its own JSON and expression language. It cannot read proprietary VBridger settings. It targets one external VTube Studio instance at a time. VMC sends blend shapes only. Third-party tracking apps and VTS interoperation need testing with real devices and installed products.
- Single active expression and motion per main model. Attachments follow estimated head transforms, without individual art-mesh anchoring. Imported models vary. The [engine notes](engine/README.md) describe rendering limits, including omitted motion audio, events and pose3 switching.
- The iOS deliverable is source. Xcode compilation, signing and live ARKit capture require Apple hardware. Linux checks exercise Swift parsing, the portable tracking math and relay protocol. Automated browser tests use software WebGL, simulated camera and mic streams and synthetic phone frames.

## Development and verification

```sh
npm run build
npm test
npx playwright install chromium
npm run test:e2e
npm run test:tracking
npm run test:engine
npm --prefix desktop test
npm --prefix desktop run test:smoke
ios/Tests/check.sh
```

Stop the development server before running the end-to-end test, which uses port 4187. The engine fixture test needs Rust. The desktop smoke test needs a display. The portable iOS tests need Swift. The built app serves precompiled WASM. [Engine rebuild instructions](engine/README.md), [original rig sources](puppet/README.md) and [local tracking assets](public/tracking/SOURCES.txt) are included. Run `npm run package:linux` on Linux after installing both dependency sets to rebuild the archive.

## Ayatsuri2D licensing and credits

Ayatsuri2D uses different licenses for different components. At [the pinned revision](https://github.com/Ayatsuri2D/ayatsuri_2d/blob/c103e5331398ce66cbba872734e1615902940e0a/LICENSING.md), the four crates used here (`ayatsuri-core`, `ayatsuri-format`, `ayatsuri-import` and `openmoc3`) share the MIT license. The GPL-licensed editor and its example artwork are excluded.

When distributing the runtime, keep the [full MIT notice](public/engine/Ayatsuri2D-LICENSE.txt) with it, including the 2026 copyrights of the Sakura Motion Project and The Ayatsuri2D Project. The browser and desktop builds place this file beside `ayatrender.wasm`. The [engine notice](engine/NOTICE) preserves the upstream provenance for `openmoc3`. These component licenses do not assign a license to AyatRender's original code or artwork.

Other notices cover [runtime dependencies](public/engine/ThirdParty-LICENSES.txt), [frontend dependencies](public/Frontend-LICENSES.txt) and MediaPipe ([license](public/tracking/LICENSE), [notice](public/tracking/NOTICE)). The original Kiko art and generator are included. No proprietary Cubism SDK is bundled.
