# AyatRender Spout2 output

The Windows desktop helper sends a local Direct3D 11 texture to Spout2 receivers.
It needs a hardware GPU with a working Direct3D 11 driver. The sender uses Windows
system libraries directly, so users need no Spout SDK, Spout DLL or separate sender
installation. Other platforms return an unsupported-platform error.

## Receive in OBS Studio

1. Close OBS, install the [Off World Live Spout2 plugin release for your OBS version](https://github.com/Off-World-Live/obs-spout2-plugin/releases), then restart OBS with Direct3D 11.
2. In AyatRender Desktop, choose a unique Spout2 sender name and start the output.
3. In OBS, add **Spout2 Capture** to Sources. Select that name under **Spout Senders**.
4. For transparent backgrounds, set **Composite mode** to **Default**. Place a
   contrasting color source beneath the capture to check the edges and transparency.
   The plugin's **Opaque** setting ignores alpha.

If the sender appears but the image is black, use Windows Graphics settings to put
OBS and the AyatRender output helper (`ayat-output.exe`) on the same GPU. Restart
both applications in the same Windows session. If another sender owns the name,
close it or choose a new name. Short ASCII names work across Windows code pages.

## Build and verify

From the parent `native` directory on Windows with a current Rust toolchain,
Visual Studio Build Tools for C++ and a Windows SDK, run `cargo build --release -p ayat-output`.
The desktop package should include the notices below alongside its other licenses.

- `cargo test -p ayat-spout` checks the shared records, name management and input validation.
- `cargo check -p ayat-spout --all-targets --target x86_64-pc-windows-gnu`
  checks the Windows implementation and test code from Linux with that target installed.
- On Windows with a GPU, run
  `cargo test -p ayat-spout shared_texture_round_trip -- --ignored` in an isolated
  session. This temporarily changes the active Spout sender. A second Direct3D
  device opens the published handle and reads back all rows, including transparent
  and translucent pixels. The test also checks name collisions and reopening after drop.
- For end-to-end verification, check the live output in OBS with motion, red and
  blue details, and a transparent background. Stop the output, confirm the name
  disappears, then restart with the same name.

## Protocol and provenance

The caller provides tightly packed, top-down straight RGBA8 at 24, 30 or 60 fps.
Each dimension must be even and between 256 and 3840 inclusive. The caller sets
the pace. Receivers measure frame cadence via the named frame counter. The helper
uploads each row unchanged to `DXGI_FORMAT_R8G8B8A8_UNORM`, flushes the device and
increments the counter while holding the Spout access mutex. It unregisters on drop.

This is a Rust implementation of the Direct3D sender protocol documented in
[SpoutDX](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutDirectX/SpoutDX.pdf).
Reference sources at Spout2 revision `2bd42d21cd18` include
[SendImage and CheckSender](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutDirectX/SpoutDX/SpoutDX.cpp),
[SharedTextureInfo](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutGL/SpoutSenderNames.h),
[sender discovery](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutGL/SpoutSenderNames.cpp),
[shared memory](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutGL/SpoutSharedMemory.cpp)
and [frame synchronization](https://github.com/leadedge/Spout2/blob/2bd42d21cd18/SPOUTSDK/SpoutGL/SpoutFrameCount.cpp).
See [Spout2 BSD-2-Clause notice](LICENSE-Spout2.txt).

Microsoft's [windows-rs](https://github.com/microsoft/windows-rs) supplies Rust
bindings under the [MIT license](LICENSE-windows-rs.txt). The
[legacy shared handle](https://learn.microsoft.com/windows/win32/api/dxgi/nf-dxgi-idxgiresource-getsharedhandle)
is valid for the texture lifetime. The [OBS receiver](https://github.com/Off-World-Live/obs-spout2-plugin/blob/6fcd49fe0482/source/win-spout-source.cpp)
is installed separately. No third-party binaries are bundled in this crate.
