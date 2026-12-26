# AyatRender Desktop

This optional Electron shell runs the production studio from this checkout. It needs a graphical desktop, a recent Node.js release compatible with the root build and Electron (at least 22.12), and npm. The root dependencies include `ws`, `plist` and Playwright for the smoke tests. The separate desktop lockfile pins Electron. Its first launch can download the platform binary.

Run from the repository root.

```sh
npm ci
npm run build
npm run build:outputs
npm --prefix desktop ci
npm --prefix desktop start
```

Use current stable Rust with Cargo to build the video helper. Rebuild after changing the web app or the helper. Keep the checkout and root dependencies in place. This is a source launch without a packaged installer. Linux needs Electron's desktop libraries, a working display and Chromium sandbox support.

The studio serves only the built assets on `http://127.0.0.1:4188`. If the port is occupied, close the other instance or application. The desktop profile has separate local storage from your browser. Use the studio's normal import controls to bring in models and media. The main studio can access camera and microphone for tracking, subject to OS privacy settings. PNG, JSON, WebM and MP4 exports use native save dialogs.

## Platform builds

Use `npm run package:desktop` after installing both dependency sets. It builds the web studio and native video helper for this machine. The first build downloads the matching Electron runtime if needed. Release archives are written to `release/`. Linux and Windows archives contain an executable. The macOS archive contains an ad-hoc signed app bundle without Developer ID notarization. The desktop workflow builds Linux x64, Windows x64 and separate Apple silicon and Intel macOS archives. These are development builds. Operating system policies may require a signed build from a trusted developer.

## Automatic iOS tracking

Desktop detects connected iPhones and iPads directly through the Apple USB service. In **iPhone → Connect**, select **AyatLink** and leave **Auto** selected. Unlock the device, plug in a data cable and tap **Start tracking** in the companion. The LAN relay can remain off. On Windows install Apple Devices, on Linux run usbmuxd, and on macOS use the built-in service. See [connection modes](../link/README.md) for manual overrides and Wi-Fi backup.

## Send the stage to another app

In the left sidebar, **Output → Send to other apps** starts virtual camera, Spout2 on Windows, or [NDI®](https://ndi.video/) video. Each has a Setup section. See [receiver setup and platform requirements](../native/README.md). NDI video is visible on the network. Use it only on a trusted network. NDI® is a registered trademark of Vizrt NDI AB.

## Capture and controls

- Choose **Transparent** in Backdrop for alpha. Click **Output** in the studio or press **O** with the default bindings. Capture **AyatRender Output** in OBS. The frameless window starts at 960 × 540. Drag the canvas to reposition it. The studio's **Output** menu changes the window size, centers it or keeps it on top. Studio render resolution is independent.
- Press **Esc** with the output focused, use **Ctrl+W** (**Cmd+W** on macOS), or toggle **Output** in the studio to close it. Closing the studio quits the app. Background throttling is off for both windows.
- Compositors and capture software vary in alpha support. Use a solid background and chroma key if necessary. Wayland can limit positioning, always-on-top and global hotkeys. A clean window does not install a virtual camera.

## Optional features

The **AyatRender** menu starts each session with global keys and both services off.

- Assign a binding such as **Ctrl+Alt+9** in **Hotkeys**, then select **Enable global hotkeys**. A global binding needs Ctrl, Alt or Meta, optionally Shift, plus a letter, digit, F1–F24, arrow, Space or Enter. Bare and Shift-only keys stay local. Common system shortcuts are excluded. **Global hotkey status** shows registrations and unavailable combinations. Up to 64 can be active. Disable global keys before rebinding a combination already captured by the OS.
- **Plugin bridge (local)** listens on `127.0.0.1:8001`. Also turn on **Settings → Allow local plugins** in the studio and approve trusted clients. Leave this bridge off if VTube Studio is using that port. See the [bridge guide](../bridge/README.md).
- **AyatLink phone relay (LAN)** asks before listening on IPv4 TCP port 8123. Use only a trusted private network. Pairing and tracking data are unencrypted. Connect from **Face Lab** and follow the [AyatLink guide](../link/README.md).
- Uncheck a service to disconnect its clients. If you started a relay separately, leave the matching menu option off. The shell only shuts down services it started.

The sandboxed, context-isolated renderer has no Node access. The preload exposes shortcut registration, action and status subscriptions, a USB tracking subscription, the platform name and controls for the three video senders. The studio can open its blank output window and the bundled engine license. The NDI information link opens in the system browser. Other external navigation is blocked.

## Checks

```sh
npm --prefix desktop test
npm --prefix desktop run test:smoke
npm --prefix desktop run test:usb
```

The first command runs syntax, HTTP confinement, relay lifecycle and shortcut tests. The relay tests use ephemeral loopback ports. The smoke test needs a current build, free port 4188 and a display (Xvfb works on Linux). It uses a temporary profile, simulated media inputs and a mock shortcut registrar to avoid taking host shortcuts. It exercises the real Electron preload, studio action, PNG download, local license and clean output. Check native hotkey availability, physical devices and OBS compositing on the target computer.

The USB smoke test substitutes a local socket for usbmuxd and a loopback relay for Wi-Fi. It verifies cable detection, fallback, reconnection, both overrides and persistence across reloads. It requires a display and free ports 4188 and 8123. On Windows it also needs loopback port 27015. It stops before launch if the real Apple service owns that port.
