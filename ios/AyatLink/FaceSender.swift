import ARKit
import AVFoundation
import Combine
import UIKit

@MainActor
final class FaceSender: ObservableObject {
    @Published var host = ""
    @Published var code = ""
    @Published var fps = 30 {
        didSet {
            if fps != oldValue, let socket, connected { beginCapture(on: socket) }
        }
    }
    @Published private(set) var status = "Idle"
    @Published private(set) var isRunning = false
    @Published private(set) var connected = false
    @Published private(set) var faceFound = false
    @Published private(set) var error: String?
    @Published private(set) var measuredFPS = 0
    @Published private(set) var values: [String: Double] = [:]
    @Published private(set) var rotation = [0.0, 0.0, 0.0]
    var supported: Bool { ARFaceTrackingConfiguration.isSupported }

    private var background: AnyCancellable?
    private var worker: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?
    private var capture: FaceCapture?
    private var neutral: simd_float4x4?
    private var latest: FaceCapture.Sample?
    private var clock = FrameClock()
    private var sending = false
    private var sent = 0
    private var lastRateCheck: TimeInterval = 0
    private var lastSend: TimeInterval = 0

    init() {
        background = NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            .sink { [weak self] _ in self?.stop() }
    }

    func start() {
        guard !isRunning else { return }
        guard supported else { return fail("This device doesn't support ARKit face tracking.") }
        let address = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let pin = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let endpoint = LinkEndpoint(host: address, code: pin) else {
            return fail("Enter the computer's private IPv4 address and six-digit pairing code.")
        }
        error = nil
        isRunning = true
        status = "Checking camera"
        worker = Task { [weak self] in
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            guard let self, !Task.isCancelled else { return }
            guard granted else {
                return fail("Allow camera access for AyatLink in Settings, then start again.")
            }
            await connect(endpoint)
        }
    }

    func stop() {
        worker?.cancel()
        worker = nil
        disconnect()
        isRunning = false
        status = "Idle"
        error = nil
    }

    func calibrate() {
        guard let latest else { return }
        neutral = latest.transform
        rotation = [0, 0, 0]
    }

    private func fail(_ message: String) {
        stop()
        status = "Stopped"
        error = message
    }

    private func disconnect() {
        capture?.stop()
        capture = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        UIApplication.shared.isIdleTimerDisabled = false
        connected = false
        sending = false
        neutral = nil
        latest = nil
        faceFound = false
        values = [:]
        rotation = [0, 0, 0]
        measuredFPS = 0
    }

    private func connect(_ endpoint: LinkEndpoint) async {
        let config = URLSessionConfiguration.ephemeral
        config.allowsCellularAccess = false
        config.timeoutIntervalForRequest = 10
        let client = URLSession(configuration: config, delegate: RejectRedirects(), delegateQueue: nil)
        defer { client.invalidateAndCancel() }

        var delay: UInt64 = 1
        while !Task.isCancelled {
            let task = client.webSocketTask(with: endpoint.url)
            task.maximumMessageSize = 4096
            socket = task
            status = "Pairing"
            task.resume()

            // Bound both the handshake and a stalled connection that never closes.
            let watchdog = Task { [weak self] in
                while !Task.isCancelled {
                    try await Task.sleep(nanoseconds: 1_000_000_000)
                    guard let self, socket === task else { return }
                    if uptime - lastSend > (connected ? 5 : 12) {
                        task.cancel()
                        return
                    }
                }
            }
            defer { watchdog.cancel() }
            lastSend = uptime
            do {
                try await task.send(.string(endpoint.handshake))
                let reply = try await task.receive()
                guard socket === task else { return }
                guard case .string(let text) = reply, let response = LinkReply.parse(text) else {
                    return fail("Unexpected reply. Check the AyatLink address.")
                }
                guard response.paired == true else {
                    return fail(response.failure ?? "Pairing refused. Check the code shown by the computer.")
                }

                delay = 1
                error = nil
                connected = true
                UIApplication.shared.isIdleTimerDisabled = true
                beginCapture(on: task)
                // Keep reading so a remote close also ends capture immediately.
                while !Task.isCancelled {
                    let message = try await task.receive()
                    guard socket === task else { return }
                    if case .string(let text) = message, let failure = LinkReply.parse(text)?.failure {
                        return fail(failure)
                    }
                }
            } catch {
                guard socket === task, !Task.isCancelled else { return }
                if task.closeCode == .policyViolation {
                    return fail("Pairing refused. Check the code and disconnect any other phone.")
                }
                disconnect()
                status = "Reconnecting"
                self.error = "Check Wi-Fi, Local Network permission and the desktop link. \(error.localizedDescription)"
                do { try await Task.sleep(nanoseconds: delay * 1_000_000_000) }
                catch { return }
                delay = min(8, delay * 2)
            }
        }
    }

    private func beginCapture(on task: URLSessionWebSocketTask) {
        capture?.stop()
        status = "Looking for face"
        latest = nil
        neutral = nil
        faceFound = false
        values = [:]
        rotation = [0, 0, 0]
        clock = FrameClock()
        sent = 0
        measuredFPS = 0
        lastRateCheck = uptime
        lastSend = lastRateCheck
        let scene = UIApplication.shared.connectedScenes.first { $0 is UIWindowScene } as? UIWindowScene
        let camera = FaceCapture(orientation: scene?.interfaceOrientation ?? .portrait) {
            [weak self, weak scene] source, sample, timestamp in
            guard let self, capture === source, socket === task else { return }
            // A rotated display needs a new camera basis and a fresh neutral pose.
            if let current = scene?.interfaceOrientation, current != .unknown, current != source.orientation {
                return beginCapture(on: task)
            }
            process(sample, at: timestamp, on: task)
        } onFailure: { [weak self] source, message in
            guard let self, capture === source, socket === task else { return }
            fail(message)
        }
        capture = camera
        camera.run(fps: fps)
    }

    private var uptime: TimeInterval { ProcessInfo.processInfo.systemUptime }

    private func process(_ sample: FaceCapture.Sample?, at time: TimeInterval,
                         on task: URLSessionWebSocketTask) {
        guard clock.due(at: time, fps: fps) else { return }
        latest = sample
        let frame: TrackingFrame
        if let sample {
            let origin = neutral ?? sample.transform
            neutral = origin
            frame = sample.relative(to: origin)
        } else {
            frame = .lost
        }
        if faceFound != frame.face {
            faceFound = frame.face
            status = frame.face ? "Tracking" : "Looking for face"
        }
        values = frame.blendShapes
        rotation = frame.rotation

        // At most one pending write. Drop stale samples if the link slows down.
        guard !sending else { return }
        sending = true
        Task { [weak self] in
            do {
                try await task.send(.string(try frame.text()))
                guard let self, socket === task else { return }
                sending = false
                lastSend = uptime
                sent += 1
                let elapsed = lastSend - lastRateCheck
                if elapsed >= 1 {
                    measuredFPS = Int((Double(sent) / elapsed).rounded())
                    lastRateCheck = lastSend
                    sent = 0
                }
            } catch {
                task.cancel()
            }
        }
    }
}

private final class RejectRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
