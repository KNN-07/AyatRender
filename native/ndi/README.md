# AyatRender Desktop video output via [NDI®](https://ndi.video/)

NDI® is a registered trademark of Vizrt NDI AB.

**Network visibility** — Enabling this output advertises a video source in the runtime's default discovery groups. Other receivers on the network may discover and view the video, even if OBS is on the same machine. Use a trusted network and stop the output when finished.

## Install the runtime

Install the official NDI 6 Runtime for the same architecture as AyatRender, then restart AyatRender. The desktop helper loads it only when you start this output. No SDK headers, runtime binaries or NDI tools are bundled or downloaded by this crate.

| Platform | Installation and discovery |
| --- | --- |
| Windows x64 | Use the [NDI 6 Runtime installer](https://ndi.link/NDIRedistV6). The loader looks for `Processing.NDI.Lib.x64.dll` in `NDI_RUNTIME_DIR_V6` and under `Program Files\NDI\NDI 6 Runtime`, including its `v6` subdirectory. |
| macOS | Use the [NDI 6 Runtime package](https://ndi.link/NDIRedistV6Apple). The default location is `/usr/local/lib/libndi.dylib`. |
| Linux | Obtain the [official NDI SDK for Linux](https://ndi.video/for-developers/ndi-sdk/), review the terms and follow its installation instructions. Select the matching architecture's `libndi.so.6`. The loader checks `/usr/local/lib`, `/usr/lib`, `/usr/lib64` and Debian's x86-64 and ARM64 multiarch directories. |

For a nonstandard installation, set `NDI_RUNTIME_DIR_V6` to the absolute directory containing the library. Alternatively, set `AYAT_NDI_LIBRARY` to its **absolute file path** in the environment used to launch AyatRender. The file override takes precedence and disables fallback. Use only a trusted official library, as it runs inside the output process. If loading fails, check that the file, architecture and required system dependencies match the helper.

## Receive in OBS Studio

1. Install [DistroAV for OBS](https://github.com/DistroAV/DistroAV/wiki/1.-Installation) and the runtime on the receiving machine. Check the [current OBS and runtime requirements](https://github.com/DistroAV/DistroAV) for your plugin release. Restart OBS.
2. In AyatRender Desktop, choose a transparent background, give the output a short, unique name and enable NDI.
3. In OBS, open **Sources → + → NDI Source** and select **COMPUTER (your source name)**. Place it above a colored source to check transparency. If the source is missing, check that the sender is running and that both machines allow NDI discovery on the same trusted network.

## Sender contract

`Sender::open(width, height, fps, name)` accepts even dimensions from 256 through 3840 and 24, 30 or 60 fps. The name is UTF-8. Avoid control characters and the punctuation reserved by [NDI Send](https://docs.ndi.video/all/developing-with-ndi/sdk/ndi-send).

`send` takes exactly `width × height × 4` bytes of tightly packed, top-to-bottom [straight RGBA8](https://docs.ndi.video/all/developing-with-ndi/sdk/frame-types). The synchronous video-v2 call uses a positive row stride, progressive scan, square pixels, runtime-synthesized timecode and video clocking. It can block for pacing. A successful return means the caller may reuse the buffer. The API provides no receipt from the receiver. There is no audio. Dropping the sender closes the source before releasing the runtime.

## Verification and distribution

Run `cargo test -p ayat-ndi` from the parent native workspace. On Unix, the tests use `cc` to build a local C test double. They check the sender and frame layouts, RGBA order, alpha, stride, timing, buffer validation, missing or incompatible libraries, initialization and creation failures, and teardown order. No test needs a real runtime or receiver.

Verified on Linux x86-64 with the mock and the desktop helper. The crate also passed compile checks for Windows x64 and macOS ARM64. Live NDI transmission, OBS reception and native execution on Windows and macOS remain unverified.

The Rust declarations cover only the public sender C ABI. See [dynamic loading](https://docs.ndi.video/all/developing-with-ndi/sdk/dynamic-loading-of-ndi-libraries), [startup and shutdown](https://docs.ndi.video/all/developing-with-ndi/sdk/startup-and-shutdown) and [NDI licensing](https://docs.ndi.video/all/developing-with-ndi/sdk/licensing). Review the applicable NDI terms and preserve the required links and attribution when distributing the application. The runtime remains separately licensed. The Rust loader uses [libloading 0.8.9 under ISC](https://github.com/nagisa/rust_libloading/blob/f4ec9e702de2d0778bccff8525dc44e4cacac2d1/LICENSE).
