// Run from ios/ with Swift 5.9 or later. The executable prints the sample
// WebSocket and USB messages for the desktop protocol checks.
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

let host = "192.168.1.2", pin = "001234"
let cable = LinkPlan(transport: .usb, host: host, code: pin)!
precondition(cable.listensForUSB && cable.wifi == nil)
precondition(cable.route(usbPaired: false, wifiPaired: true) == nil)
precondition(cable.route(usbPaired: true, wifiPaired: false) == .usb)
precondition(LinkPlan(transport: .wifi, host: host, code: "") == nil)
let wireless = LinkPlan(transport: .wifi, host: host, code: pin)!
precondition(!wireless.listensForUSB && wireless.wifi != nil)
precondition(wireless.route(usbPaired: true, wifiPaired: false) == nil)
precondition(wireless.route(usbPaired: true, wifiPaired: true) == .wifi)
for (address, code) in [("", ""), ("8.8.8.8", pin), (host, "123")] {
    let automatic = LinkPlan(transport: .auto, host: address, code: code)!
    precondition(automatic.listensForUSB && automatic.wifi == nil)
    precondition(automatic.route(usbPaired: true, wifiPaired: false) == .usb)
}
var automatic = LinkPlan(transport: .auto, host: " \(host) ", code: " \(pin) ")!
precondition(automatic.listensForUSB && automatic.wifi?.handshake == endpoint.handshake)
precondition(automatic.route(usbPaired: false, wifiPaired: false) == nil)
precondition(automatic.route(usbPaired: false, wifiPaired: true) == .wifi)
precondition(automatic.route(usbPaired: true, wifiPaired: true) == .usb)
precondition(automatic.route(usbPaired: true, wifiPaired: false) == .usb)
precondition(automatic.route(usbPaired: false, wifiPaired: true) == .wifi)
automatic.refuseWiFi()
precondition(automatic.wifi == nil && automatic.route(usbPaired: false, wifiPaired: true) == nil)
precondition(automatic.route(usbPaired: true, wifiPaired: false) == .usb)

let start = USBProtocol.line(#"{"start":"AyatRender","version":1}"#)
let ping = USBProtocol.line(#"{"ping":true}"#)
for split in 0..<start.count {
    var wire = USBProtocol(now: 0)
    let partial = try wire.receive(start.prefix(split), now: 1)
    precondition(partial.isEmpty && !wire.paired && wire.deadline == 5)
    let result = try wire.receive(start.dropFirst(split) + ping, now: 4)
    precondition(result == USBProtocol.paired + USBProtocol.pong && wire.paired && wire.deadline == 9)
    let heartbeats = try wire.receive(ping + ping, now: 7)
    precondition(heartbeats == USBProtocol.pong + USBProtocol.pong && wire.deadline == 12)
}
var wire = USBProtocol(now: 10)
let ack = try wire.receive(USBProtocol.line(#" { "version" : 1, "start": "AyatRender" } "#), now: 11)
precondition(wire.paired && ack == USBProtocol.paired)

func reject(_ data: Data, from state: USBProtocol, at time: TimeInterval, _ failure: USBProtocol.Failure) {
    var session = state
    do {
        _ = try session.receive(data, now: time)
        preconditionFailure("Invalid USB input accepted")
    } catch {
        precondition(error as? USBProtocol.Failure == failure)
    }
}
let fresh = USBProtocol(now: 10)
reject(ping, from: fresh, at: 11, .invalid)
reject(start, from: fresh, at: 15, .timeout)
reject(start, from: wire, at: 12, .invalid)
reject(ping, from: wire, at: 16, .timeout)
reject(Data([255, 10]), from: fresh, at: 11, .invalid)
reject(Data(repeating: 32, count: USBProtocol.maxLine + 1), from: wire, at: 12, .oversized)
var partial = wire
let padding = try partial.receive(Data(repeating: 32, count: USBProtocol.maxLine), now: 15)
precondition(padding.isEmpty && partial.deadline == 16)
reject(Data([32]), from: partial, at: 15, .oversized)
reject(ping, from: partial, at: 16, .timeout)
for text in ["", "not JSON", #"{"start":"AyatRender","version":true}"#,
             #"{"start":"AyatRender","version":2}"#, #"{"start":"other","version":1}"#,
             #"{"start":"AyatRender","version":1,"version":1}"#,
             #"{"start":"AyatRender","version":1,"ping":true}"#] {
    reject(USBProtocol.line(text), from: fresh, at: 11, .invalid)
}
for text in [#"{"ping":false}"#, #"{"ping":1}"#, #"{"ping":true}garbage"#] {
    reject(USBProtocol.line(text), from: wire, at: 12, .invalid)
}

for line in [USBProtocol.hello, ack, USBProtocol.pong, try USBProtocol.line(frame.text()),
             try USBProtocol.line(TrackingFrame.lost.text())] {
    precondition(line.last == 10 && !line.dropLast().contains(10))
    print(String(decoding: line, as: UTF8.self), terminator: "")
}
