# Local tracking

The webcam and hand detectors require WebGL to upload images to MediaPipe, including with CPU inference. The app checks for a suitable context before requesting camera permission. Without one, try enabling hardware acceleration. The microphone, manual input and AyatLink tracking work independently.

Create one `Tracker(onError)` in the browser. Call `startCamera(deviceId?)` and
`startMic(deviceId?)` from a user gesture over HTTPS or localhost. Each start
replaces that input. Errors during start or later disconnection stop the
affected input and call `onError(source, message)`. The promises settle after
startup or error handling. Check `video.srcObject` and `micStream` for an active
stream. To record audio, clone the microphone track and stop the clone when the
recording ends. The tracker owns its original tracks.

Call `setHands(true)` before or after camera startup. The setting persists
across camera changes. Call `sample()` on each render frame, even when the
preview is hidden. It submits the latest frame to each available worker and
returns `{ face, hand, level, values }` immediately. Each worker processes one
frame at a time. Results expire after 500 ms. Call `calibrate()` while looking
straight ahead to center head pose and gaze. It returns false without a recent
face detection. Calibration resets when the camera stops.

Use `stopCamera()` and `stopMic()` independently, and `dispose()` at teardown.
The tracker processes video and audio locally. It loads the models and WASM
from the site's tracking directory. See [asset provenance](../../public/tracking/SOURCES.txt).

## Inputs

Face values are absent without a face. Left and right refer to the subject.
Horizontal face movement follows the unmirrored video. Positive Y points up.

- `FaceAngleX/Y/Z` give yaw, pitch and clockwise roll in degrees. Each slash
  indicates a separate key, such as `FaceAngleX`.
- `FacePositionX/Y/Z`, `EyeLeftX/Y`, `EyeRightX/Y` and `MouthX` range from
  −1 to 1. Positive Z moves toward the camera.
- `EyeOpenLeft`, `EyeOpenRight`, `BrowLeftY`, `BrowRightY`, `Brows`,
  `MouthOpen` and `MouthSmile` range from 0 to 1. Open eyes are 1.
- All original MediaPipe blend shape scores retain their case and values,
  including `jawOpen`, `mouthSmileLeft`, `eyeBlinkRight` and `_neutral`.

Hand signals remain available independently of face detection. Substitute
`Left` or `Right` for `{side}`.

- `Hand{side}Found` and `BothHandsFound` are 0 or 1. `HandDistance` is
  normalized by frame width and appears only with two hands.
- `Hand{side}PositionX/Y/Z` range from −10 to 10. Positive means outward,
  upward and closer. Depth is an estimate from apparent palm size.
- `Hand{side}AngleX/Z` give palm rotation and lean in degrees.
- `Hand{side}Open` is the mean of `Hand{side}Finger_1_Thumb`, `_2_Index`,
  `_3_Middle`, `_4_Ring`, `_5_Pinky` with 1 for a straight finger.

Microphone values range from 0 to 1 and are absent while the mic is off.
`VoiceVolume` matches `level`. For microphone-only lip sync, drive the mouth
with this value. `VoiceA`, `VoiceI`, `VoiceU`, `VoiceE`, `VoiceO` and
`VoiceSilence` are approximate animation weights from spectral peaks and
loudness. They vary with the speaker and background noise. `VoiceFrequency`
combines I and E as a mouth-width cue. `VoiceVolumePlusMouthOpen` and
`VoiceFrequencyPlusMouthSmile` add the corresponding face signal when present.

## Checks

Run `node --test src/tracking/signals.test.mjs` with a Node version supporting
TypeScript type stripping. Run `node src/tracking/smoke.mjs` with Playwright
Chromium installed to exercise the production bundle using simulated devices.
