# AyatLink for iPhone and iPad

AyatLink streams one person's facial expressions and head pose to AyatRender's Face Lab. The device runs ARKit locally. The phone sends only the pairing code, tracking state, 52 coefficients and six pose numbers. The sender does not record images, audio, depth data or face meshes.

**Use a trusted private network.** The WebSocket carries the code and tracking data in cleartext. The code controls access to the relay and does not authenticate the computer. Do not expose TCP 8123 to the internet. Stop streaming before moving to another network.

## Build and pair

1. Open `ios/AyatLink.xcodeproj` in Xcode 15 or newer on a Mac. The shared scheme is **AyatLink**. The project uses Swift 5 language mode with the Swift 5.9 toolchain or newer, iOS 16 or newer and Apple frameworks only.
2. Select the AyatLink target, open **Signing & Capabilities**, and choose your development team. Change the bundle identifier to a unique one if needed. Run on a physical iPhone or iPad. The app checks `ARFaceTrackingConfiguration.isSupported` at runtime. Use a device with TrueDepth for best results.
3. Connect your device and computer to the same trusted LAN. From the repository root, install the desktop dependencies with `npm ci`, run `npm run link` and keep it open. Run `npm run dev` in another terminal and open AyatRender on the computer at `http://127.0.0.1:4187`.
4. In AyatRender open **iPhone → Face Lab**, select **AyatLink** and enable the link. Use the computer's private IPv4 address and current six-digit code displayed in Face Lab or the relay terminal. On the phone, enter just the address (for example `192.168.1.20`) and all six digits including any leading zeros. Choose 30 or 60 fps and start.
5. Allow **Camera** and **Local Network** when prompted. Face the camera with your head centered. The first tracked pose establishes the origin. Recalibrate on the phone after repositioning to reset head rotation and translation. Expression coefficients stay raw so you can set their neutral levels independently in Face Lab.
6. Stop on the phone when finished. Moving the app to the background stops the session and restores screen sleep. Start again when you return.

## Connection and troubleshooting

- The phone accepts decimal IPv4 addresses in `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`. The app disables cellular access and refuses HTTP redirects. Use the computer's active Wi-Fi or Ethernet address. Guest Wi-Fi isolation, a VPN, or a firewall may block the connection.
- If pairing fails, check the code and disconnect any other phone. Restarting the relay changes the code. Repeated bad codes can trigger a one-minute wait. For denied permissions, check the app in iOS Settings.
- On a connection failure, the phone pauses capture, restores screen sleep and retries with increasing delays up to eight seconds. Stop to cancel retries. A camera interruption or explicit pairing refusal requires a new start.
- The rate display counts completed frame sends. Camera format availability, device temperature and network congestion may lower this rate. When a write is pending the sender skips samples to avoid building a backlog. Try 30 fps for lower power consumption.

## Wire format

The phone opens `ws://<private-ipv4>:8123/phone`, sends the text message `{"pair":"001234"}` with the actual code, and waits for `{"paired":true}` before running the camera. A relay error has the form `{"type":"error","message":"Invalid pairing code."}`.

Each subsequent text message has the following shape. The tracked example abbreviates the coefficient dictionary.

```jsonl
{"face":true,"blendShapes":{"jawOpen":0.15,"eyeBlinkLeft":0.02},"rotation":[12.1,3.2,-1.4],"position":[0.01,0,-0.05]}
{"face":false,"blendShapes":{},"rotation":[0,0,0],"position":[0,0,0]}
```

Tracked frames include all 52 [Apple blend shapes](https://developer.apple.com/documentation/arkit/arfaceanchor/blendshapelocation), keyed by their lower-camel-case raw values. Left and right refer to the person being tracked. Values are clamped to 0…1 and unavailable coefficients are zero. Rotation is yaw, pitch and roll in degrees with the same signs as AyatRender's webcam inputs. Position is x, y and z in meters, relative to the neutral pose in camera space aligned to the display. Losing the face clears the live values and preserves the neutral pose until disconnection. Rotating the display or changing the capture rate resets the neutral pose.

## SwiftUI contract

The app entry point constructs `ContentView()`. The view owns one `@StateObject private var sender = FaceSender()`. The observable model exposes the following interface.

```swift
@MainActor final class FaceSender: ObservableObject {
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

`isRunning` includes permission checks, pairing and retries. `connected` means the relay accepted the code. `faceFound` means ARKit currently tracks a face. Host and code are read on start. Calibration requires a tracked face.

## Verification

From the repository root run `ios/Tests/check.sh` with Swift 5.9 or newer and Node.js. It parses the Swift sources and tests the portable sender logic, including private address validation, pairing, frame pacing, axis signs and JSON compatibility with the desktop relay. It checks the 52 declared channel names using sample values. The test does not load ARKit.

Use this command for an unsigned build on macOS.

```sh
xcodebuild -project ios/AyatLink.xcodeproj -scheme AyatLink \
  -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

On a physical device, verify denial and recovery for both permissions, a bad code, tracking and calibration, independent left and right blinks, jaw movement, head turns, face loss and reacquisition, both rates, Wi-Fi interruption, Stop and backgrounding. Confirm the camera indicator turns off and the desktop releases tracking when the sender stops.
