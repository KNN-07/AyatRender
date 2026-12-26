# AyatLink connections

**Auto** chooses USB when AyatLink supplies a valid frame, then uses configured Wi-Fi if you unplug. To force a path, choose **USB only** or **Wi-Fi only** in Face Lab and use the same choice or Auto on the phone. The desktop can change modes while running. Stop tracking before changing the phone preference.

## Connect over USB

1. Connect the unlocked iPhone or iPad with a data cable. Only [trust a computer](https://support.apple.com/en-us/109054) you recognize.
2. Open AyatRender Desktop. For a browser instead, run `npm run usb` on the same computer as the browser and enable **Phone link** in Face Lab. This relay listens only on `127.0.0.1:8123` and rejects the LAN phone endpoint and other tracker sources.
3. Select **iPhone → Connect → AyatLink**. Leave both ends on Auto, open AyatLink on the device and tap **Start tracking**. Keep it in the foreground. No IP address or pairing code is needed over the cable.
4. Look for **USB · In use** in Face Lab. If you also want automatic network fallback, set up the LAN path below. In a browser use `npm run link` instead of `npm run usb` for both paths. Start just one relay.

| System | USB support |
| --- | --- |
| macOS | The built-in device service normally provides `/var/run/usbmuxd`. Check Finder for the unlocked phone. |
| Windows | Install Apple Devices and check that Apple Mobile Device Service is running. The local service uses TCP 27015. |
| Linux | Install [usbmuxd](https://github.com/libimobiledevice/usbmuxd) and check access to the service and connected device. |

A charge-only cable will not work. If the phone is detected but stays on **Waiting for Start**, check that both ends allow USB, unlock the phone and close other AyatRender windows using the cable. When several USB phones are connected, the first responding AyatLink sender wins. Stop the other phones to choose a specific one. Wi-Fi-synced devices are excluded from USB discovery.

### How the cable works

In the desktop app, the main process connects to the local device service and forwards validated tracking data through Electron IPC. It opens no LAN listener for USB. The browser relay uses the same reader for opted-in local clients. Unix installations can point `USBMUXD_SOCKET_ADDRESS` at an alternate local socket using `UNIX:/absolute/path`. TCP redirects are ignored. The Windows endpoint is fixed to loopback.

The reader implements the [usbmuxd protocol](https://github.com/libimobiledevice/libusbmuxd) for device enumeration and direct connections to port 8124 on the phone. It does not run a port forwarding tool. AyatLink's [local handshake and heartbeat](../ios/README.md#usb) identify the expected application. They do not authenticate it. Use a trusted computer and device. The studio does not receive device serial numbers. Frames expire after 500 ms. A face-lost frame releases the facial controls without changing the selected transport. The reader retries after a dropped connection or stalled stream. See [dependency notices](USB-LICENSES.txt).

## Wi-Fi and optional fallback

Use **only on a trusted private LAN**. WebSocket and UDP traffic is unencrypted, including the pairing code and facial data. UDP tracking has no authentication. Anyone who can observe traffic may read it, and UDP sender addresses can be spoofed. Keep the relay behind a firewall, restrict inbound traffic to your phone and never expose its ports through a router or public tunnel. Keep the console and Studio pairing code off stream.

### Pair on the LAN

1. Install the project dependencies from the repository root with `npm ci`. Run `npm run link` in its own terminal. Restarting the relay generates a new six-digit code.
2. Open Studio from `npm run dev` or the built preview on the same PC. Use HTTP on `localhost` or `127.0.0.1`, port 4187 (development), 4173 (preview) or 4188 (desktop). Enable the relay in Face Lab.
3. Connect the phone and PC to the same private network. Select the phone source. Enter the PC's private IPv4 address and pairing code from Studio or the terminal into the AyatLink iOS companion. If several addresses appear, choose the one on the phone's network. Allow inbound TCP 8123 from that phone.
4. Start tracking and calibrate in a neutral pose. One companion can pair at a time. To switch phones, disconnect the first. A stale connection can take up to 20 seconds to clear.

The relay runs until you press Ctrl+C. It keeps tracking frames in memory and writes no recordings. Pairing limits guessing. It provides no protection against interception or untrusted software on the PC. Five failed attempts from one address or 20 across all addresses block pairing until enough failures expire from the last minute.

## Third-party trackers

Choose the corresponding source in Face Lab and enter **the phone's private IPv4 address**. Only traffic from that address is processed. Allow the indicated inbound UDP port from the phone. Other programs using that port must release it first. These inputs are independent of the companion pairing code.

| App | Source | PC UDP port | Setup |
| --- | --- | --- | --- |
| [iFacialMocap](https://www.ifacialmocap.com/for-developer/) | `ifacial` | 49983 | Enable normal UDP streaming. AyatLink sends the documented start request to phone port 49983. |
| [FaceMotion3D](https://www.facemotion3d.net/english/for-developer/) | `facemotion` | 49993 | Use the standard UDP stream. AyatLink requests `FACEMOTION3D_OtherStreaming` on phone port 49993. |
| [VTube Studio for iOS](https://github.com/DenchiSoft/VTubeStudioBlendshapeUDPReceiverTest) | `vts` | 11125 | Enable **3rd Party PC Clients** with phone port 21412. AyatLink renews a five-second tracking request every two seconds. |
| [MeowFace](https://www.vnyan.net/docs/mocap/meowface/) (experimental) | `meow` | 12345 | [Set the destination manually](https://github.com/regzo2/VRCFaceTracking-MeowFace) in the Android app to the PC's LAN IP and port 12345. Requires the VTS-style JSON variant with named `BlendShapes` entries. |

- For the two delimited formats, AyatLink accepts `name-25` or `name&25`, including `_L` and `_R` suffixes, plus the six-value `=head#` field. Percentages are divided by 100 and clipped to 0–1. The two apps may continue streaming after the listener closes. Stop them on the phone.
- [VTube Studio's JSON payload](https://github.com/DenchiSoft/VTubeStudioBlendshapeUDPReceiverTest/blob/main/Assets/VTubeStudioBlendshapeDataReceiver/VTubeStudioRawTrackingData.cs) uses `FaceFound`, `Rotation`, `Position` and `BlendShapes` as an array of `{k,v}` entries. MeowFace may omit pose vectors or face presence, which default to zero vectors and present. MeowFace is no longer maintained and device support varies.
- Euler components X/Y/Z become yaw Y, pitch X and roll Z. The relay assumes degrees and metres and preserves the sender's signs. Calibrate for tracker offsets. Separate eye transforms, hotkeys, extra expressions, recorded data, TCP and v3 protocols are outside these adapters.
- Only literal RFC 1918 IPv4 addresses are accepted for external tracking. Tracker addresses ending in .0 or .255 are excluded. Ports are fixed. Each app can stream from one IP at a time across Studio windows. Switching the last subscriber away closes that listener. No tracker discovery, DNS or broadcast requests are used.

## Wire format

UTF-8 WebSocket text messages are limited to 16 KiB. Native clients connect to `ws://<PC-IP>:8123/phone` without a browser Origin header and send the first message within five seconds.

```json
{"pair":"123456"}
```

After `{"paired":true}`, send 30 or 60 frames per second. Use a subset or all 52 ARKit lower-camel-case channels in 0–1. Rotation is [yaw, pitch, roll] in degrees and position is [x, y, z] in metres. Each angle must be within ±360° and each coordinate within ±10 m. Send `{"face":false}` when tracking is lost.

```json
{"face":true,"blendShapes":{"jawOpen":0.15},"rotation":[12,-5,3],"position":[0.01,0,0]}
```

Studio connects to `ws://127.0.0.1:8123/studio` from a supported loopback origin. The initial status updates when the companion connects or disconnects, or when local private addresses change. The `phone` flag reports companion pairing independently of source selection. Forwarded frames add `"type":"frame"`. A lost face produces empty coefficients and zero vectors.

```json
{"type":"status","hosts":["192.168.1.8"],"code":"123456","phone":false}
```

Each Studio connection defaults to `phone`. Browser clients request USB discovery with `{"type":"source","source":"phone","usb":true,"wifi":true}`. Use `"wifi":false` for USB only or `"usb":false` for Wi-Fi only. Cable status messages use `{"type":"usb","status":"connected"}` with states `searching`, `waiting`, `unavailable` and `connected`. Cable frames carry `"transport":"usb"`. The host field is required for external sources and ignored for `phone`.

```json
{"type":"source","source":"vts","host":"192.168.1.24"}
```

Invalid commands return `{"type":"error","message":"..."}`. Malformed UDP frames are dropped. Binary messages, oversized messages and excessive WebSocket traffic close the connection.

## Send VMC expressions

Enable VMC in Studio and configure the receiver on the same computer to listen on **127.0.0.1 UDP 39539**. The relay sends one immediate [OSC bundle](https://opensoundcontrol.stanford.edu/spec-1_0.html) with one [VMC](https://protocol.vmc.info/english) `/VMC/Ext/Blend/Val` string and float per entry, followed by `/VMC/Ext/Blend/Apply`. Names are case-sensitive and must match the receiver's expressions. A packet can contain up to 180 normalized values with 1–64 ASCII letters, digits, underscores, periods or hyphens per name. Only expression output is implemented. Bone transforms, VRM preset conversion and delivery acknowledgements are unavailable.

```json
{"type":"vmc","port":39539,"values":{"jawOpen":0.5,"eyeBlinkLeft":0.1}}
```

## Verify locally

Run `node --test link/*.test.mjs` with the above UDP ports and 21412 free. Tests use WebSocket clients, synthetic tracker packets and a real loopback OSC receiver. The two tracker transport tests use the PC's own private interface and skip when none exists. Physical phones and specific VMC receivers require separate compatibility checks.
