import Foundation

struct LinkEndpoint {
    let url: URL
    let pair: String

    init?(host: String, code: String) {
        // Require canonical decimal octets. Never resolve arbitrary host names or
        // allow user-supplied credentials, ports, paths or public destinations.
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        let ip = parts.compactMap { UInt8($0) }
        guard ip.count == 4, ip.map(String.init).joined(separator: ".") == host,
              ip[0] == 10 || (ip[0] == 172 && (16...31).contains(ip[1])) ||
              (ip[0] == 192 && ip[1] == 168),
              code.utf8.count == 6, code.utf8.allSatisfy({ (48...57).contains($0) }),
              let url = URL(string: "ws://\(host):8123/phone") else { return nil }
        self.url = url
        self.pair = code
    }

    var handshake: String { #"{"pair":"\#(pair)"}"# }
}

struct LinkReply: Decodable {
    let paired: Bool?
    let type: String?
    let message: String?

    static func parse(_ text: String) -> LinkReply? {
        try? JSONDecoder().decode(Self.self, from: Data(text.utf8))
    }

    var failure: String? {
        guard type == "error", let message else { return nil }
        return "AyatRender: " + message.prefix(180)
    }
}

struct TrackingFrame: Encodable {
    let face: Bool
    let blendShapes: [String: Double]
    let rotation: [Double]
    let position: [Double]

    static let lost = TrackingFrame(face: false, blendShapes: [:],
                                    rotation: [0, 0, 0], position: [0, 0, 0])

    // Rz * Ry * Rx decomposition, with signs matching AyatRender's webcam inputs.
    static func degrees(x: SIMD3<Float>, y: SIMD3<Float>, z: SIMD3<Float>) -> [Double] {
        let yaw = atan2(-x.z, hypot(x.x, x.y))
        let pitch = -atan2(y.z, z.z)
        let roll = -atan2(x.y, x.x)
        return [yaw, pitch, roll].map { Double($0) * 180 / .pi }
    }

    func text() throws -> String {
        String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
    }
}

struct FrameClock {
    private var next: TimeInterval?

    // Use a running deadline so timestamp jitter doesn't halve the rate.
    mutating func due(at timestamp: TimeInterval, fps: Int) -> Bool {
        let period = 1 / Double(fps == 60 ? 60 : 30)
        let deadline = next ?? timestamp
        guard timestamp >= deadline - period * 0.2 else { return false }
        next = max(deadline + period, timestamp + period * 0.8)
        return true
    }
}
