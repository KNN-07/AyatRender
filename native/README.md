# Desktop video outputs

Choose **Output** in the left sidebar, below Hotkeys. Set your canvas size and target rate before starting an output. Each sender uses the same clean stage, including effects, items and background. None captures the studio UI, the tracking camera preview or audio.

| Destination | Where it runs | How to receive it |
| --- | --- | --- |
| [Virtual camera](camera/README.md) | Windows with OBS Virtual Camera, Linux with v4l2loopback, macOS with OBS and a separate Python adapter | Choose the camera in a video call or as an OBS video capture device. Transparent pixels are black. |
| [Spout2](spout/README.md) | Windows with Direct3D 11 | Use the OBS Spout2 Capture plugin on the same GPU. Choose the sender and Default compositing for alpha. |
| [NDI®](https://ndi.video/) | Windows, macOS and Linux with the separately installed NDI 6 runtime | Follow the [NDI setup guide](ndi/README.md). Receive the named source in an NDI-capable app such as OBS with DistroAV. |

**Network privacy** — An NDI source is discoverable by other receivers. Only start it on a trusted network. A virtual camera or Spout2 can serve a local receiver without enabling network video. All senders start off, including after reopening a project.

## Use with OBS

1. Choose **Backdrop → Transparent** for Spout2 or NDI, or use a solid background for the virtual camera. Stop any existing virtual camera producer, including OBS's own **Start Virtual Camera** output.
2. In **Output → Send to other apps**, expand **Setup** for your destination. Provide a sender name or choose a Linux camera device. Click **Start**.
3. Select that source in OBS. The **Live** label means the sender accepted a frame. Check the image in the receiving application to confirm reception. The rate is measured at the sender, not at the receiver.
4. Click the live indicator to return to Output. Stop all senders and recording to change the size or frame rate. If a driver rejects a high resolution, try 1280 × 720 at 30 fps.

The **Output** button in the top bar opens a separate clean window. It works without any of these drivers and can also be used for OBS Window Capture.

## Build and test

Use current stable Rust and Cargo. From the project root run `npm run build:outputs` to build the host's native helper. The source desktop launcher looks for `native/target/release/ayat-output` or its Windows .exe equivalent. Packaged builds include the executable under `resources/app/native/bin`. The desktop app never installs camera drivers or downloads the NDI runtime.

```sh
npm run test:outputs
npm --prefix desktop test
# Linux, with a display, cc, a production studio build and the release helper
npm --prefix desktop run test:outputs
```

The Linux Electron test replaces the NDI runtime with a local test library and verifies the frame dimensions, transparent corners and opaque center. It also checks that a camera startup failure leaves the other output running. No test sends images to the network. The [Spout2 guide](spout/README.md) includes a separate GPU test for Windows.

## Frame delivery

Each active output has an independent Rust child process. It accepts a destination, dimensions, target fps and a device or sender name. The desktop waits for `AYAT/1 READY`, sends tightly packed, top-down straight RGBA8 pixels to stdin, then waits for `AYAT/1 SENT`. Closing stdin releases the destination. A crash or timeout stops that output.

The Electron preload reads the completed stage only when the helper is ready. Multiple ready senders share one readback. Slow destinations skip frames. This is a CPU readback path even when the receiver gets a shared Direct3D texture. Actual throughput depends on canvas size, GPU, CPU and receiver.

See [third-party notices](THIRD-PARTY.txt) for the helper. NDI® is a registered trademark of Vizrt NDI AB.
