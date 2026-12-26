# AyatLink for iPhone and iPad

AyatLink streams one person's facial expressions and head pose to AyatRender's Face Lab. The device runs ARKit locally. Each frame contains tracking state, 52 coefficients when tracked, and six pose numbers. The sender does not record images, audio, depth data or face meshes.

**Only connect to a computer you trust.** USB uses a local listener on the device while AyatLink is running. The handshake checks protocol compatibility and provides no application-level authentication. Other local software with access to that port could also receive frames.

**For Wi-Fi, use a trusted private network.** The WebSocket carries the code and tracking data in cleartext. The code controls access to the relay and does not authenticate the computer. Do not expose TCP 8123 to the internet. Stop streaming before moving to another network.

## Build and pair

1. Open `ios/AyatLink.xcodeproj` in Xcode 15 or newer on a Mac. The shared scheme is **AyatLink**. The project uses Swift 5 language mode with the Swift 5.9 toolchain or newer, iOS 16 or newer and Apple frameworks only.
2. Select the AyatLink target, open **Signing & Capabilities**, and choose your development team. Change the bundle identifier to a unique one if needed. Run on a physical iPhone or iPad. The app checks `ARFaceTrackingConfiguration.isSupported` at runtime. Use a device with TrueDepth for best results.
3. In AyatRender Desktop, open **iPhone → Face Lab** and select **AyatLink**. Enable the phone relay if using Wi-Fi. For browser development, run `npm ci`, then start Studio with `npm run dev` and the [relay](../link/README.md) in another terminal. Use `npm run link -- --usb-only` for local USB or `npm run link` to include LAN pairing.
4. Choose the connection on the phone. Leave the computer on Auto or use a compatible setting. Choose 30 or 60 fps and tap Start. Allow **Camera** when prompted. Wi-Fi also needs **Local Network** access.
5. Face the camera with your head centered. The first tracked pose establishes the origin. Recalibrate on the phone after repositioning to reset head rotation and translation. Expression coefficients stay raw so you can set their neutral levels independently in Face Lab.
6. Stop on the phone when finished. Moving the app to the background stops capture, closes both transports and restores screen sleep. Start again when you return.

## Choose a connection

| Mode | How to connect |
| --- | --- |
| Auto (default) | Start with no address or code to wait for USB. For Wi-Fi backup, enter both fields before starting. Auto gives USB a 1.5-second head start, then tries configured Wi-Fi while still listening for USB. A successful USB handshake takes over from Wi-Fi. Unplugging prompts a fresh Wi-Fi pairing attempt. |
| USB only | Use a data cable, unlock the device and trust the computer if prompted. The desktop discovers the running sender. No address, code or Wi-Fi connection is needed. The app keeps listening after unplugging. |
| Wi-Fi only | Join the same private network and enable the computer's phone relay. Enter its private IPv4 address (for example `192.168.1.20`) and the current six-digit code from Face Lab or the relay terminal, including leading zeros. The phone never opens its USB listener in this mode. |

To switch modes or change Wi-Fi details, stop and start again. A remembered address alone never enables Wi-Fi backup.

## Connection and troubleshooting

- For USB, check that the computer can see the unlocked device and that the USB device service is running. Use a data cable and ensure another app or relay hasn't already connected. Keep AyatLink in the foreground. No desktop port forwarding is needed.
- For Wi-Fi, the phone accepts decimal IPv4 addresses in `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`. The app disables cellular access and refuses HTTP redirects. Use the computer's active Wi-Fi or Ethernet address. Guest Wi-Fi isolation, a VPN, or a firewall may block the connection.
- If pairing fails, check the code and disconnect any other phone. Restarting the relay changes the code. Repeated bad codes can trigger a one-minute wait. For denied permissions, check the app in iOS Settings.
- While disconnected the phone pauses capture and restores screen sleep. Transient Wi-Fi failures retry with increasing delays up to eight seconds. A rejected code disables Wi-Fi until the next Start. Auto keeps listening for USB after rejection. Camera interruptions require a new start. Stop cancels all retries.
- The rate display counts completed frame sends. Camera format availability, device temperature and network congestion may lower this rate. When a write is pending the sender skips samples to avoid building a backlog. Try 30 fps for lower power consumption.

## Wire format

### USB

Only after Start and camera permission does the phone listen on TCP `127.0.0.1:8124`, using Network.framework's [requiredLocalEndpoint](https://developer.apple.com/documentation/network/nwparameters/requiredlocalendpoint). The computer uses usbmuxd with a USB device. The phone accepts one peer at a time. It never binds the port to a LAN address.

Each message is one UTF-8 JSON object terminated by LF, including each tracking frame. The exchange proceeds in this order.

| Sender | Message |
| --- | --- |
| Phone | `{"hello":"AyatLink","version":1}` |
| Computer | `{"start":"AyatRender","version":1}` |
| Phone | `{"paired":true}` followed by tracking frames |
| Computer | `{"ping":true}` once per second |
| Phone | `{"pong":true}` for each ping |

The phone closes the peer on malformed input, an incoming line longer than 256 bytes excluding LF, or five seconds without the expected start or heartbeat. The listener stays available for a new connection.

### Wi-Fi

The phone opens `ws://<private-ipv4>:8123/phone`, sends the text message `{"pair":"001234"}` with the actual code, and waits for `{"paired":true}` before running the camera. A relay error has the form `{"type":"error","message":"Invalid pairing code."}`.

### Tracking frames

Both transports send the same JSON payload. The tracked example abbreviates the coefficient dictionary.

```jsonl
{"face":true,"blendShapes":{"jawOpen":0.15,"eyeBlinkLeft":0.02},"rotation":[12.1,3.2,-1.4],"position":[0.01,0,-0.05]}
{"face":false,"blendShapes":{},"rotation":[0,0,0],"position":[0,0,0]}
```

Tracked frames include all 52 [Apple blend shapes](https://developer.apple.com/documentation/arkit/arfaceanchor/blendshapelocation), keyed by their lower-camel-case raw values. Left and right refer to the person being tracked. Values are clamped to 0…1 and unavailable coefficients are zero. Rotation is yaw, pitch and roll in degrees with the same signs as AyatRender's webcam inputs. Position is x, y and z in meters, relative to the neutral pose in camera space aligned to the display. Losing the face clears the live values and preserves the neutral pose until disconnection. Rotating the display or changing the capture rate resets the neutral pose.

## SwiftUI contract

The app entry point constructs `ContentView()`. The view owns one `@StateObject private var sender = FaceSender()`. The observable model exposes the following interface.

```swift
@MainActor final class FaceSender: ObservableObject {
    @Published var transport: LinkTransport  // .auto, .usb or .wifi
    @Published private(set) var activeTransport: LinkTransport?
    @Published var host: String
    @Published var code: String
    @Published var fps: Int  // 30 or 60
    @Published private(set) var status: String
    @Published private(set) var isRunning: Bool
    @Published private(set) var connected: Bool
    @Published private(set) var faceFound: Bool
    @Published private(set) var error: String?
    @Published private(set) var measuredFPS: Int
    @Published private(set) var values: [String: Double]
    @Published private(set) var rotation: [Double]  // yaw, pitch, roll
    var supported: Bool { get }
    func start()
    func stop()
    func calibrate()
}
```

`isRunning` includes permission checks, pairing and retries. `connected` means a handshake succeeded. `activeTransport` is then `.usb` or `.wifi` and is otherwise `nil`. `faceFound` means ARKit currently tracks a face. Host and code are read on start. Calibration requires a tracked face.

## Verification

From the repository root run `ios/Tests/check.sh` with Swift 5.9 or newer and Node.js. It parses the Swift sources and tests the portable sender logic, including mode selection and fallback, USB line fragmentation, handshakes, timeouts, invalid input, private address validation, Wi-Fi pairing, frame pacing, axis signs and JSON compatibility with the desktop relay. It checks the 52 declared channel names using sample values. The test does not load ARKit.

Use this command for an unsigned build on macOS.

```sh
xcodebuild -project ios/AyatLink.xcodeproj -scheme AyatLink \
  -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

On a physical device, verify denial and recovery for both permissions, a bad code, tracking and calibration, independent left and right blinks, jaw movement, head turns, face loss and reacquisition, both rates, Wi-Fi interruption, Stop and backgrounding. Confirm the camera indicator turns off and the desktop releases tracking when the sender stops.

With a device and the computer, also verify the following.

- Start in USB only with Wi-Fi disabled. Connect, unplug and reconnect without restarting the sender. Check that port 8124 is unreachable through the device's LAN address.
- Start in Auto over Wi-Fi and attach USB. Confirm a single active stream switches to USB. Unplug and check that Wi-Fi pairs again. Repeat with a rejected code and verify USB remains available.
- Start in Wi-Fi only with the cable attached. Confirm USB discovery cannot connect. Stop or background the app during pairing and confirm neither transport restarts.
