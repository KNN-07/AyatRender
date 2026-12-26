// Run from ios/ with Swift 5.9 or later. The executable prints the sample
// WebSocket messages so the desktop protocol can check them as well.
import Foundation

let endpoint = LinkEndpoint(host: "192.168.1.2", code: "001234")!
precondition(endpoint.url.absoluteString == "ws://192.168.1.2:8123/phone")
precondition(endpoint.handshake == #"{"pair":"001234"}"#)
precondition(LinkReply.parse(#"{"paired":true}"#)?.paired == true)
precondition(LinkReply.parse(#"{"paired":"true"}"#) == nil)
precondition(LinkReply.parse(#"{"type":"error","message":"Invalid pairing code."}"#)?.failure != nil)
for host in ["10.0.1.2", "172.16.0.1", "172.31.0.1"] {
    precondition(LinkEndpoint(host: host, code: "123456") != nil)
}
for host in ["example.org", "8.8.8.8", "127.0.0.1", "172.32.0.1", "172.15.0.1",
             "192.168.1.2:8123", "10.0.0.1@example.org", "10.010.0.1", "10.0.0.256"] {
    precondition(LinkEndpoint(host: host, code: "123456") == nil)
}
for pin in ["", "12345", "1234567", "12345a", "１２３４５６"] {
    precondition(LinkEndpoint(host: "10.0.0.2", code: pin) == nil)
}

for fps in [30, 60] {
    var clock = FrameClock()
    let count = (0..<600).filter { i in
        let jitter = Double(i % 3) * 0.0005
        return clock.due(at: Double(i) / 60 + jitter, fps: fps)
    }.count
    precondition(count == fps * 10)
    precondition(clock.due(at: 11, fps: fps))
    precondition(!clock.due(at: 11.001, fps: fps))
}

let s: Float = 0.5, c = sqrt(1 - s * s)
let yaw = TrackingFrame.degrees(x: [c, 0, -s], y: [0, 1, 0], z: [s, 0, c])
let pitch = TrackingFrame.degrees(x: [1, 0, 0], y: [0, c, s], z: [0, -s, c])
let roll = TrackingFrame.degrees(x: [c, s, 0], y: [-s, c, 0], z: [0, 0, 1])
precondition(abs(yaw[0] - 30) < 0.001 && yaw[1] == 0 && yaw[2] == 0)
precondition(abs(pitch[1] + 30) < 0.001 && pitch[0] == 0 && pitch[2] == 0)
precondition(abs(roll[2] + 30) < 0.001 && roll[0] == 0 && roll[1] == 0)

let names = CommandLine.arguments.dropFirst()
precondition(names.count == 52 && Set(names).count == 52)
let values = Dictionary(uniqueKeysWithValues: names.map { ($0, 0.15) })
let frame = TrackingFrame(face: true, blendShapes: values, rotation: yaw, position: [0.01, 0, -0.1])
print(endpoint.handshake)
print(try frame.text())
print(try TrackingFrame.lost.text())
