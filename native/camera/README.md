# ayat-camera

`Sender::open(width, height, fps, name)` connects to an existing virtual camera.
It accepts even dimensions from 256 through 3840 on each axis and 24, 30 or
60 fps. Call `send(&rgba)` at the selected cadence with exactly
`width * height * 4` bytes per frame, top row first, straight RGBA8. Transparent
pixels are composited over black. The output is limited-range BT.601 NV12
video without audio. Drop the sender to stop.

Start AyatRender output before opening the camera in a receiving app. The
receiver may negotiate or scale to a different size or frame rate. The crate
does not install software, register drivers, or request elevated privileges.

## Linux

Use a preconfigured [v4l2loopback](https://github.com/v4l2loopback/v4l2loopback)
device with read/write access for your account. For browser clients, ask the
system administrator to enable `exclusive_caps=1`. Such a device can appear
as a capture camera only after the producer starts.

- `auto` tries virtual video nodes in numerical order under
  `/sys/devices/virtual/video4linux`. If sysfs is unavailable, specify the
  device directly, for example `/dev/video2`.
- Only canonical `/dev/videoN` paths are accepted. The opened character device
  must identify itself through `VIDIOC_QUERYCAP` as the loopback driver and
  advertise video output and read/write support. A matching card label alone
  is insufficient. The same file descriptor is used for setup and streaming.
- If negotiation fails, stop other producers, close camera consumers and
  check the device's size limits and `keep_format`. The device must accept
  tightly packed NV12 at the chosen resolution and frame rate.
- Each frame is one [nonblocking write](https://docs.kernel.org/userspace-api/media/v4l/func-write.html).
  A busy device can drop a frame. A short write is an error.

## Windows

Install [OBS Studio](https://obsproject.com/) with its **OBS Virtual Camera**
component. Stop the virtual camera in OBS first. Choose `auto` in AyatRender
and **OBS Virtual Camera** in your receiving application. OBS itself can stay
closed.

AyatRender checks the registered DirectShow filter and its DLL path, then
publishes frames using the [OBS shared-memory protocol](https://github.com/obsproject/obs-studio/blob/master/plugins/win-dshow/shared-memory-queue.c).
Only one producer can own the mapping. If it stays busy after switching
producers, close the receiving app and try again. The sender never changes
OBS settings or loads its DLL. The protocol is internal to OBS and may change
between versions.

## macOS

The optional adapter runs a separate, user-provided Python 3 environment.
On macOS 13 or newer use OBS 30 or newer and
[pyvirtualcam](https://github.com/letmaik/pyvirtualcam#macos-obs) 0.14 or
newer. Enable the OBS camera extension, start and stop the virtual camera in
OBS once, then close OBS. Select `auto` in AyatRender.

Install pyvirtualcam and NumPy in a Python virtual environment and set
`AYAT_CAMERA_PYTHON` in the desktop app's environment to the absolute path
of that environment's Python executable. Otherwise the adapter uses
`python3` on the app's PATH. Python runs in isolated mode, so packages
installed only in the user site directory are unavailable.

The helper opens only the OBS backend. It reports startup failures before
the sender becomes ready. A stalled socket write fails the stream to prevent
partial frames from being reused. Restart the output after a failure.

## Dependencies and verification

The Rust dependencies are `yuv` (BSD-3-Clause or Apache-2.0), `libc` on Linux
and `windows-sys` on Windows (both MIT or Apache-2.0). No OBS, kernel module,
Python interpreter or pyvirtualcam binaries or sources are bundled. The
macOS helper imports the separately installed GPLv2 pyvirtualcam package
in its own process.

From the native workspace, run the following checks.

```sh
cargo test -p ayat-camera
cargo check -p ayat-camera --all-targets --target x86_64-pc-windows-gnu
# Unix with Python 3 available, using in-memory stand-ins for the packages
cargo test -p ayat-camera helper_opens_obs -- --ignored
```

The tests cover negotiation and rejection with simulated driver responses,
RGBA conversion, frame boundaries, shutdown, the Windows queue layout and
the macOS helper protocol. They do not require a camera. For live verification,
start output with a scene containing text, saturated colors and transparency,
then select the camera in a second application. Check orientation, color and
black transparent areas, stop the sender and verify it can reopen.
