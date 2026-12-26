import Foundation
import Network

@MainActor
final class USBLink {
    private let changed: (String?) -> Void
    private var listener: NWListener?
    private var retry: Task<Void, Never>?
    private var peer: NWConnection?
    private var watchdog: Task<Void, Never>?
    private var wire = USBProtocol(now: 0)
    private(set) var paired = false

    init(changed: @escaping (String?) -> Void) {
        self.changed = changed
    }

    func start() {
        // usbmuxd forwards to the phone's IPv4 loopback. Never open a LAN port.
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: 8124)
        do {
            let server = try NWListener(using: parameters)
            listener = server
            server.stateUpdateHandler = { [weak self, weak server] state in
                DispatchQueue.main.async { [weak self, weak server] in
                    guard let self, let server, listener === server else { return }
                    switch state {
                    case .failed(let error): retryListener(error)
                    case .waiting(let error): changed("Waiting for USB. \(error.localizedDescription)")
                    case .ready: changed(nil)
                    default: break
                    }
                }
            }
            server.newConnectionHandler = { [weak self, weak server] connection in
                DispatchQueue.main.async { [weak self, weak server] in
                    guard let self, let server, listener === server, peer == nil else {
                        return connection.cancel()
                    }
                    accept(connection)
                }
            }
            server.start(queue: .main)
        } catch {
            retryListener(error)
        }
    }

    func stop() {
        retry?.cancel()
        retry = nil
        listener?.cancel()
        listener = nil
        closePeer()
    }

    private func retryListener(_ error: Error) {
        stop()
        changed("Can't listen for USB on port 8124. Retrying. \(error.localizedDescription)")
        retry = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 2_000_000_000) } catch { return }
            self?.start()
        }
    }

    private func closePeer() {
        watchdog?.cancel()
        watchdog = nil
        peer?.cancel()
        peer = nil
        paired = false
    }

    private func disconnect(_ message: String) {
        closePeer()
        changed(message)
    }

    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    private func accept(_ connection: NWConnection) {
        peer = connection
        wire = USBProtocol(now: now)
        watchdog = Task { [weak self, weak connection] in
            while !Task.isCancelled {
                do { try await Task.sleep(nanoseconds: 500_000_000) } catch { return }
                guard let self, let connection, peer === connection else { return }
                if now >= wire.deadline {
                    return disconnect(paired ? "USB heartbeat lost." : "USB handshake timed out.")
                }
            }
        }
        connection.start(queue: .main)
        write(USBProtocol.hello, to: connection) { [weak self] in
            self?.read(connection)
        }
    }

    private func read(_ connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: USBProtocol.maxLine + 1) {
            [weak self] data, _, complete, error in
            DispatchQueue.main.async { [weak self] in
                guard let self, peer === connection else { return }
                guard error == nil, !complete, let data else {
                    return disconnect("USB disconnected. Check the cable and AyatRender.")
                }
                do {
                    let reply = try wire.receive(data, now: now)
                    if reply.isEmpty { return read(connection) }
                    // Send the acknowledgement before activating capture. Wait for the
                    // write before reading again to bound outstanding control traffic.
                    write(reply, to: connection) { [weak self] in
                        guard let self else { return }
                        if !paired {
                            paired = true
                            changed(nil)
                        }
                        read(connection)
                    }
                } catch USBProtocol.Failure.timeout {
                    disconnect("USB connection timed out.")
                } catch {
                    disconnect("Invalid USB message. Check the AyatRender version.")
                }
            }
        }
    }

    func send(_ text: String, completion: @escaping () -> Void) {
        guard paired, let peer else { return }
        write(USBProtocol.line(text), to: peer, completion: completion)
    }

    private func write(_ data: Data, to connection: NWConnection, completion: @escaping () -> Void) {
        connection.send(content: data, completion: .contentProcessed { [weak self] error in
            DispatchQueue.main.async { [weak self] in
                guard let self, peer === connection else { return }
                if let error {
                    return disconnect("USB send failed. \(error.localizedDescription)")
                }
                completion()
            }
        })
    }
}
