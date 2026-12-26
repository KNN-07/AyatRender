import ARKit
import UIKit
import simd

// ARKit owns the image buffers. Extract just the transform and coefficients
// synchronously on the serial delegate queue, then release the frame.
final class FaceCapture: NSObject, ARSessionDelegate {
    struct Sample {
        let transform: simd_float4x4
        let values: [String: Double]

        func relative(to neutral: simd_float4x4) -> TrackingFrame {
            let basis = (transform * simd_inverse(neutral)).columns
            let offset = transform.columns.3 - neutral.columns.3
            let rotation = TrackingFrame.degrees(x: basis.0.xyz, y: basis.1.xyz, z: basis.2.xyz)
            return TrackingFrame(face: true, blendShapes: values, rotation: rotation,
                                 position: [Double(offset.x), Double(offset.y), Double(offset.z)])
        }
    }

    private static let channels: [ARFaceAnchor.BlendShapeLocation] = [
        .browDownLeft, .browDownRight, .browInnerUp, .browOuterUpLeft, .browOuterUpRight,
        .cheekPuff, .cheekSquintLeft, .cheekSquintRight,
        .eyeBlinkLeft, .eyeBlinkRight, .eyeLookDownLeft, .eyeLookDownRight,
        .eyeLookInLeft, .eyeLookInRight, .eyeLookOutLeft, .eyeLookOutRight,
        .eyeLookUpLeft, .eyeLookUpRight, .eyeSquintLeft, .eyeSquintRight,
        .eyeWideLeft, .eyeWideRight,
        .jawForward, .jawLeft, .jawOpen, .jawRight,
        .mouthClose, .mouthDimpleLeft, .mouthDimpleRight, .mouthFrownLeft, .mouthFrownRight,
        .mouthFunnel, .mouthLeft, .mouthLowerDownLeft, .mouthLowerDownRight,
        .mouthPressLeft, .mouthPressRight, .mouthPucker, .mouthRight,
        .mouthRollLower, .mouthRollUpper, .mouthShrugLower, .mouthShrugUpper,
        .mouthSmileLeft, .mouthSmileRight, .mouthStretchLeft, .mouthStretchRight,
        .mouthUpperUpLeft, .mouthUpperUpRight, .noseSneerLeft, .noseSneerRight, .tongueOut
    ]

    let orientation: UIInterfaceOrientation
    private let session = ARSession()
    private let onFrame: @MainActor (FaceCapture, Sample?, TimeInterval) -> Void
    private let onFailure: @MainActor (FaceCapture, String) -> Void

    init(orientation: UIInterfaceOrientation,
         onFrame: @escaping @MainActor (FaceCapture, Sample?, TimeInterval) -> Void,
         onFailure: @escaping @MainActor (FaceCapture, String) -> Void) {
        self.orientation = orientation
        self.onFrame = onFrame
        self.onFailure = onFailure
        super.init()
        session.delegateQueue = DispatchQueue(label: "AyatLink.capture", qos: .userInitiated)
        session.delegate = self
    }

    func run(fps: Int) {
        let config = ARFaceTrackingConfiguration()
        config.maximumNumberOfTrackedFaces = 1
        config.isLightEstimationEnabled = false
        config.worldAlignment = .camera
        if let format = ARFaceTrackingConfiguration.supportedVideoFormats.first(where: {
            $0.framesPerSecond == fps
        }) {
            config.videoFormat = format
        }
        session.run(config, options: [.resetTracking, .removeExistingAnchors])
    }

    func stop() {
        session.delegate = nil
        session.pause()
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let time = frame.timestamp
        let face = frame.anchors.first { $0 is ARFaceAnchor } as? ARFaceAnchor
        guard let face, face.isTracked else {
            DispatchQueue.main.async { self.onFrame(self, nil, time) }
            return
        }
        let pose = frame.camera.viewMatrix(for: orientation) * face.transform
        let shapes = face.blendShapes
        var values = [String: Double](minimumCapacity: Self.channels.count)
        for channel in Self.channels {
            let value = shapes[channel]?.doubleValue ?? 0
            values[channel.rawValue] = value.isFinite ? min(1, max(0, value)) : 0
        }
        let sample = Sample(transform: pose, values: values)
        DispatchQueue.main.async { self.onFrame(self, sample, time) }
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        let message = "Camera error. \(error.localizedDescription)"
        DispatchQueue.main.async { self.onFailure(self, message) }
    }

    func sessionWasInterrupted(_ session: ARSession) {
        DispatchQueue.main.async {
            self.onFailure(self, "Camera interrupted. Return to AyatLink and start again.")
        }
    }
}

private extension SIMD4 where Scalar == Float {
    var xyz: SIMD3<Float> { SIMD3(x, y, z) }
}
