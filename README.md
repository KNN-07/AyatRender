<h1 align="center"><img src="docs/brand/banner.png" width="100%" alt="AyatRender — Real-time 2D avatar studio"></h1>

<p align="center">
  Bring a 2D avatar to life with your webcam, microphone or iPhone.<br>
  Build a scene, perform with hotkeys and send the finished picture to OBS.
</p>

<p align="center">
  <a href="#get-started"><b>Get started</b></a> ·
  <a href="#explore-the-studio">Studio tour</a> ·
  <a href="#stream-to-obs">OBS setup</a> ·
  <a href="#track-with-an-iphone-or-ipad">iPhone tracking</a> ·
  <a href="docs/brand/README.md">Brand kit</a>
</p>

[![AyatRender with Kiko on the Apricot stage, the model library on the left and expression and motion controls below](docs/media/studio.png)](docs/media/studio.png)

AyatRender runs locally in a browser or as a desktop app. It uses the [Ayatsuri2D runtime](https://github.com/Ayatsuri2D/ayatsuri_2d/tree/c103e5331398ce66cbba872734e1615902940e0a) to animate rigged **AOM** and **Live2D Cubism** models. Two versions of Kiko are included, so you can try the studio without importing a model or turning on a camera.

## Get started

### Try it in your browser

Use Node.js 24 or newer, npm and a desktop Chromium browser. WebGL 2 is recommended for streaming. A lower-resolution [software renderer](engine/README.md#software-rendering) handles systems without WebGL. Webcam face and hand tracking require WebGL. AyatLink USB and Wi-Fi tracking, microphone lip sync and manual controls remain available without it.

```sh
git clone https://github.com/KNN-07/AyatRender.git
cd AyatRender
npm ci
npm run dev
```

Open [the local studio](http://127.0.0.1:4187). In **Model**, enable **Look at cursor**, then move across the stage. Press **2** to wink and **Shift + 3** to bounce. Press **0** to return to neutral.

### Run the desktop app

The desktop client targets **Windows, macOS and Linux**. It adds automatic USB tracking, global hotkeys, an always-on-top output window and direct video feeds.

| Platform | Desktop build | USB tracking prerequisite |
| --- | --- | --- |
| Windows | x64 | [Apple Devices](https://support.apple.com/en-us/109054) with Apple Mobile Device Service running |
| macOS | Apple silicon (arm64) or Intel (x64) | Built-in Apple device service |
| Linux | x64 | [usbmuxd](https://github.com/libimobiledevice/usbmuxd) running with access to the device |

See the [desktop builds](https://github.com/KNN-07/AyatRender/actions/workflows/desktop.yml) for per-platform checks and archives. To build locally, install current stable Rust with Cargo, then run these commands from the same checkout after `npm ci`.

```sh
npm --prefix desktop ci
npm run desktop
```

If you have a portable desktop archive, extract the whole folder and launch **AyatRender** inside it. The native video helper is included. Camera drivers and receiver plugins are separate. [Desktop setup](desktop/README.md) · [Video output requirements](native/README.md)

## Explore the studio

### Dress the scene

Drag your avatar into position and scroll or pinch to zoom. Pin a crown to the head, layer animated images, add another puppet or switch to a video backdrop. Save the arrangement in **Scenes** and assign it a key in **Hotkeys**.

[![Kiko Mint winks on the Midnight stage with a crown attached to her head and sparkles on a separate layer](docs/media/items.png)](docs/media/items.png)

| During a performance | Default control |
| --- | --- |
| Trigger an expression or clear it | **1–7** or **0** |
| Play Nod, Shake, Bounce or Sway | **Shift + 1–4** |
| Stop a motion | **Space** |
| Reset the model position | **R** or double-click the stage |
| Take a PNG photo | **P** |
| Toggle the clean output window | **O** |

The [compact browser layout](docs/media/mobile-web.png) keeps the performance controls below the stage. Desktop users can enable global combinations with Ctrl, Alt or Meta in the AyatRender menu.

### Tune a performance in Face Lab

Turn on **Camera** for face tracking or **Mic** for lip sync. In **Tracking**, face forward and choose **Set resting pose**. Enable hand tracking if your model has the matching controls. **Mapping** lets you assign signals to model parameters, invert a range or hold a value.

Open **Tracking → Face Lab** to adjust how a movement reaches the rig. For example, shape the jaw curve to ignore small resting movements, then use a formula to combine jaw opening and microphone volume.

| [![The jawOpen curve with tracked and adjusted signals](docs/media/curves.png)](docs/media/curves.png) | [![The MouthOpen formula with a live face preview](docs/media/equations.png)](docs/media/equations.png) |
| --- | --- |
| **Inputs** · Edit a response curve and watch the result. | **Outputs** · Combine inputs, set limits and save a profile. |

These screenshots use simulated face movements. [Explore the formula reference, presets and JSON format](src/lab/README.md).

### Bring your own model

Choose **Model → Import file** for a self-contained `.aom` or ZIP. Use **Folder** for an unpacked model. Keep the `.model3.json`, `.moc3`, texture pages, physics, expressions and motions together with their original paths.

- Use one model per bundle. The import limit is 384 MiB uncompressed and 2,048 entries.
- **Items → Live models** adds up to three more distinct rigs that follow the same inputs.
- Models, media and settings stay in local browser or desktop storage. Each app origin has a separate library. Scene JSON references local assets, so keep the original files.

## Stream to OBS

The **top-bar Output button** opens a clean window. The **Output panel in the sidebar** controls video feeds, resolution, frame rate and recording.

| Destination | Choose this when | Receiver setup |
| --- | --- | --- |
| [Clean window](https://obsproject.com/kb/window-capture-sources) | You want a quick browser or desktop setup | Capture **AyatRender Output** in OBS. Use a solid backdrop and chroma key if window transparency is unavailable. |
| [Virtual camera](native/camera/README.md) | You need a webcam source for OBS or a video call | Start it in AyatRender, then select the device in the receiving app. Requires v4l2loopback on Linux, OBS Virtual Camera on Windows, or OBS plus a Python adapter on macOS. |
| [Spout2](native/spout/README.md) | You want transparent video on the same Windows PC | Install the [OBS Spout2 plugin](https://github.com/Off-World-Live/obs-spout2-plugin/releases), add **Spout2 Capture** and select the sender on the same GPU. |
| [NDI®](https://ndi.video/) | You want another computer on your network to receive the stage | Install the [NDI 6 runtime](native/ndi/README.md) and use [DistroAV](https://github.com/DistroAV/DistroAV) in OBS. Start the named sender on a trusted network only. |

[![The Linux desktop Output panel with virtual camera and NDI controls and the Windows-only Spout2 indicator](docs/media/desktop-output.png)](docs/media/desktop-output.png)

**For transparent video**, set **Backdrop → Transparent** and use Spout2 or NDI. Virtual cameras composite transparent pixels over black. The three direct outputs send video only. Route audio separately in OBS. NDI sources can be discovered and viewed by other receivers on your network.

**For calls**, use either the AyatRender virtual camera or [OBS Virtual Camera](https://obsproject.com/kb/virtual-camera-guide) after composing your scene in OBS. Only one app can produce the same virtual camera feed at a time.

**For a local clip**, press **Record** and press it again to save. Turn on **Mic** and **Record microphone** first for voice. Use OBS for long sessions since local recording buffers video in memory.

## Track with an iPhone or iPad

<img src="ios/AyatLink/Assets.xcassets/AppIcon.appiconset/AppIcon.png" align="right" width="82" alt="AyatLink app icon">

**AyatLink** sends head pose and 52 ARKit expression coefficients. Camera images and audio stay on the device.

1. Open the [Xcode project](ios/AyatLink.xcodeproj) on a Mac. Sign and run AyatLink on an iOS 16+ device with ARKit face tracking.
2. Open AyatRender Desktop and connect your unlocked device with a USB data cable. [Trust the computer](https://support.apple.com/en-us/109054) only if you recognize it.
3. Leave both apps on **Auto** and tap **Start tracking** in AyatLink. In the studio, **iPhone → Connect** shows the active path. USB needs no IP address, code, hotspot or LAN relay.

[![Face Lab showing Auto, USB only and Wi-Fi only with a simulated USB connection in use](docs/media/usb.png)](docs/media/usb.png)

**Choose your connection.** Auto prefers USB whenever the cable is carrying valid tracking frames. For wireless backup, enable **AyatRender → AyatLink phone relay (LAN)**, open **Wi-Fi fallback** in Face Lab and switch on **Phone link**. Enter the computer address and current six-digit code on the phone before starting. With fallback configured, unplugging switches to Wi-Fi and reconnecting restores USB.

Select **USB only** or **Wi-Fi only** to override Auto. Leave one side on Auto or choose matching modes. You can change the desktop preference live. Stop tracking before changing the phone preference. Both apps remember the mode.

**Browser users** can run `npm run usb` in a separate terminal for a loopback-only USB relay, or `npm run link` for USB and Wi-Fi. Enable **Phone link** in Face Lab. Use one relay at a time. Wi-Fi pairing and tracking traffic are unencrypted, so use trusted private networks only.

[iOS setup](ios/README.md) · [USB troubleshooting and other trackers](link/README.md)

## Connect other tools

| Workflow | How to connect |
| --- | --- |
| Control AyatRender from a plugin | Enable **Plugin bridge (local)** in the desktop menu or run `npm run bridge`. Turn on **Settings → Allow local plugins** and approve the expected client. [Supported requests](bridge/README.md) |
| Drive VTube Studio | Use **Face Lab → Send** and authorize the plugin in VTube Studio. Keep the inbound bridge off if both programs use port 8001. |
| Send VMC expressions | Enable the phone relay and VMC in Face Lab. The local receiver listens on UDP port 39539. [Signal routing](src/lab/README.md) |

## Compatibility

AyatRender is an independent project. The [VTube Studio API](https://github.com/DenchiSoft/VTubeStudio) integration covers a subset of requests. Face Lab uses its own profiles and cannot load proprietary [VBridger](https://store.steampowered.com/app/1898830/VBridger/) settings. Steam Workshop, VNet multiplayer, Twitch redeems and NVIDIA-specific tracking are outside this build.

- The main model plays one expression and one motion at a time. Head attachments estimate the head transform. See [engine limitations](engine/README.md) for motion audio, events and pose switching.
- Direct video output is experimental. Linux tests use simulated camera and NDI endpoints. Window capture, global shortcuts and camera availability depend on the operating system. Physical devices, real OBS receivers and network video still need verification on each target system.
- The iOS companion is provided as source. [Xcode checks](https://github.com/KNN-07/AyatRender/actions/workflows/ios.yml) build it without signing. USB tests simulate the cable and phone. Actual ARKit tracking requires a signed app on a compatible Apple device.

<details>
<summary><strong>Development, tests and packaging</strong></summary>

The browser build includes a precompiled WebAssembly runtime. Automatic upstream sync is disabled. Check the engine and puppet pins with `npm run sync:engine -- --check`. See [manual updates and optional daily sync](engine/README.md#keep-the-runtime-in-sync). Rust is required to rebuild it, run the fixture test and compile the desktop video helper.

```sh
npm run build
npm test
npx playwright install chromium
npm run test:e2e
npm run test:tracking
npm run test:engine
npm run build:outputs
npm run test:outputs
npm --prefix desktop test
npm --prefix desktop run test:smoke
npm --prefix desktop run test:outputs
npm --prefix desktop run test:usb
ios/Tests/check.sh
```

Use `npm run package:desktop` to build for the current platform. To create portable archives on Linux, run `npm run package:linux` or `npm run package:windows` after installing both npm dependency sets. The Windows cross-build requires the `x86_64-pc-windows-gnu` Rust target, MinGW-w64 linker, curl, unzip and Python 3. It verifies the Electron distribution against the installed package's checksum list.

Stop the dev server before running browser tests on port 4187. Electron tests need a display. The desktop output test uses Linux and a C compiler. The USB integration test uses a simulated device service and a local relay on port 8123. The portable iOS checks need Swift. Run `npm run docs:media` to regenerate the brand graphics and browser screenshots. The Linux output test saves its desktop capture in `desktop/test-results/outputs.png`.

[Engine build](engine/README.md) · [Native senders](native/README.md) · [Puppet generator](puppet/README.md) · [Tracking assets](public/tracking/SOURCES.txt) · [Brand assets](docs/brand/README.md)

</details>

## Ayatsuri2D licensing and credits

Ayatsuri2D uses different licenses for different components. At [the pinned revision](https://github.com/Ayatsuri2D/ayatsuri_2d/blob/c103e5331398ce66cbba872734e1615902940e0a/LICENSING.md), the four crates used here (`ayatsuri-core`, `ayatsuri-format`, `ayatsuri-import` and `openmoc3`) share the MIT license. The GPL-licensed editor and its example artwork are excluded.

When distributing the runtime, keep the [full MIT notice](public/engine/Ayatsuri2D-LICENSE.txt) with it, including the 2026 copyrights of the Sakura Motion Project and The Ayatsuri2D Project. The browser and desktop builds place this file beside `ayatrender.wasm`. The [engine notice](engine/NOTICE) preserves the upstream provenance for `openmoc3`. These component licenses do not assign a license to AyatRender's original code or artwork.

Other notices cover [runtime dependencies](public/engine/ThirdParty-LICENSES.txt), [frontend dependencies](public/Frontend-LICENSES.txt) and MediaPipe ([license](public/tracking/LICENSE), [notice](public/tracking/NOTICE)). The original Kiko art and generator are included. No proprietary Cubism SDK is bundled.

The native senders and USB transport include [output notices](native/THIRD-PARTY.txt) and [USB notices](link/USB-LICENSES.txt). NDI® is a registered trademark of Vizrt NDI AB.
