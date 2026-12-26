import Foundation

enum LinkTransport: String, CaseIterable {
    case auto, usb, wifi
}

// Snapshot the user's choices for one Start/Stop session.
struct LinkPlan {
    let listensForUSB: Bool
    private(set) var wifi: LinkEndpoint?

    init?(transport: LinkTransport, host: String, code: String) {
        listensForUSB = transport != .wifi
        wifi = transport == .usb ? nil : LinkEndpoint(
            host: host.trimmingCharacters(in: .whitespacesAndNewlines),
            code: code.trimmingCharacters(in: .whitespacesAndNewlines)
        )
        if !listensForUSB && wifi == nil { return nil }
    }

    mutating func refuseWiFi() {
        // Never keep submitting a rejected code, including after a USB disconnect.
        wifi = nil
    }

    func route(usbPaired: Bool, wifiPaired: Bool) -> LinkTransport? {
        if listensForUSB && usbPaired { return .usb }
        if wifi != nil && wifiPaired { return .wifi }
        return nil
    }
}

struct USBProtocol {
    static let hello = line(#"{"hello":"AyatLink","version":1}"#)
    static let paired = line(#"{"paired":true}"#)
    static let pong = line(#"{"pong":true}"#)
    static let maxLine = 256

    static func line(_ text: String) -> Data { Data((text + "\n").utf8) }

    enum Failure: Error { case invalid, oversized, timeout }
    private var pending = Data()
    private(set) var paired = false
    private(set) var deadline: TimeInterval

    init(now: TimeInterval) { deadline = now + 5 }

    // TCP may split or coalesce lines. Only complete, valid commands buy more time.
    mutating func receive(_ bytes: Data, now: TimeInterval) throws -> Data {
        guard now < deadline else { throw Failure.timeout }
        var replies = Data()
        for byte in bytes {
            if byte != 10 {
                guard pending.count < Self.maxLine else { throw Failure.oversized }
                pending.append(byte)
                continue
            }

            // Match the two fixed JSON commands strictly, including key types.
            // Allow either key order, reject unknown or duplicate keys and trailing data.
            guard pending.allSatisfy({ $0 == 9 || $0 == 13 || (32...126).contains($0) }),
                  let text = String(data: pending, encoding: .utf8) else { throw Failure.invalid }
            if paired {
                guard text.range(of: #"^\s*\{\s*"ping"\s*:\s*true\s*\}\s*$"#,
                                 options: .regularExpression) != nil else { throw Failure.invalid }
                replies.append(Self.pong)
            } else {
                let start = #""start"\s*:\s*"AyatRender""#
                let version = #""version"\s*:\s*1"#
                let pattern = #"^\s*\{\s*(?:\#(start)\s*,\s*\#(version)|\#(version)\s*,\s*\#(start))\s*\}\s*$"#
                guard text.range(of: pattern, options: .regularExpression) != nil else { throw Failure.invalid }
                paired = true
                replies.append(Self.paired)
            }
            pending.removeAll(keepingCapacity: true)
            deadline = now + 5
        }
        return replies
    }
}
