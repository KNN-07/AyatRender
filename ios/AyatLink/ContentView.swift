import AVFoundation
import SwiftUI
import UIKit

@MainActor
struct ContentView: View {
    private enum Phase: Equatable { case setup, connecting, searching, live }
    private enum Field: Hashable { case host, code }
    private struct Link: Equatable { let phase: Phase, transport: LinkTransport? }

    @StateObject private var sender = FaceSender()
    @AppStorage("host") private var savedHost = ""
    @AppStorage("fps") private var savedFPS = 30
    @AppStorage("transport") private var savedTransport = LinkTransport.auto

    @Environment(\.horizontalSizeClass) private var horizontalSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL

    // Drafts stay here until start, so a remembered address never reaches the sender by itself.
    @State private var host = ""
    @State private var code = ""
    @State private var showsFallback = false
    @FocusState private var focus: Field?
    @State private var showsProblems = false
    @State private var showsGuide = false
    @State private var leftWhileRunning = false
    @State private var stoppedAway = false
    @State private var calibration: Task<Void, Never>?
    @State private var countdown: Int?
    @State private var calibrated = false

    private var phase: Phase {
        guard sender.isRunning else { return .setup }
        guard sender.connected else { return .connecting }
        return sender.faceFound ? .live : .searching
    }

    private var link: Link { Link(phase: phase, transport: sender.activeTransport) }

    // Size classes, unlike the available height, don't change with the keyboard.
    private var isWide: Bool { horizontalSize == .regular || verticalSize == .compact }

    var body: some View {
        GeometryReader { geometry in
            if isWide {
                wideLayout(geometry.size)
            } else {
                tallLayout(geometry.size)
            }
        }
        .background(Palette.base.ignoresSafeArea())
        .foregroundStyle(Palette.text)
        .tint(Palette.apricot)
        .preferredColorScheme(.dark)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.25), value: sender.isRunning)
        .sheet(isPresented: $showsGuide) { GuideView() }
        .onAppear(perform: restore)
        .onChange(of: host) { value in
            let clean = Self.cleanHost(value)
            if clean != value { host = clean }
        }
        .onChange(of: code) { value in
            let clean = String(value.filter { $0.isASCII && $0.isNumber }.prefix(6))
            if clean != value { code = clean }
            if clean.count == 6, focus == .code { focus = nil }
        }
        .onChange(of: sender.fps) { savedFPS = $0 }
        .onChange(of: sender.transport) { transport in
            savedTransport = transport
            showsProblems = false
            focus = nil
        }
        .onChange(of: link) { [old = link] in linkChanged(from: old, to: $0) }
        .onChange(of: scenePhase, perform: scenePhaseChanged)
    }

    // MARK: Layout

    private func tallLayout(_ size: CGSize) -> some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(spacing: 0) {
                    stage.frame(height: sender.isRunning
                        ? max(220, size.height * 0.42)
                        : min(260, max(110, size.height * 0.23)))
                    if sender.isRunning { statusText.padding(.top, 8) }
                    panel.padding(.top, sender.isRunning ? 18 : 12)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) { actions }
        }
    }

    private func wideLayout(_ size: CGSize) -> some View {
        HStack(spacing: 0) {
            VStack(spacing: 0) {
                header
                stage.frame(maxWidth: 560, maxHeight: 560)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                if sender.isRunning {
                    statusText
                        .padding(.horizontal, 20)
                        .padding(.vertical, 12)
                }
            }
            ScrollView {
                panel
                    .padding(.horizontal, 20)
                    .padding(.vertical, 18)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) { actions }
            .frame(width: min(460, size.width * 0.5))
        }
    }

    private var header: some View {
        HStack {
            Text("AyatLink")
                .font(.headline.weight(.bold))
                .fontWidth(.expanded)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button { showsGuide = true } label: {
                Image(systemName: "questionmark.circle")
                    .font(.title3)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .foregroundStyle(Palette.muted)
            .accessibilityLabel("Setup steps and privacy")
        }
        .padding(.leading, 20)
        .padding(.trailing, 10)
        .padding(.vertical, 4)
    }

    // MARK: Fox

    // The mark and the tracker are one drawing. It winks at rest, turns to an outline
    // while there is no face, and raises its ears once the computer is linked.
    private var stage: some View {
        FoxFace(pose: pose,
                isSolid: phase == .live || phase == .setup,
                showsNeutral: phase == .live)
            .animation(reduceMotion ? nil : .spring(response: 0.45, dampingFraction: 0.7), value: phase)
            .accessibilityHidden(true)
    }

    private var pose: FoxPose {
        switch phase {
        case .setup: return .wink
        case .connecting: return .unlinked
        case .searching: return .neutral
        case .live: return FoxPose(values: sender.values, rotation: sender.rotation)
        }
    }

    // MARK: Status

    private var headline: String {
        if let countdown { return "Hold still, \(countdown)" }
        if calibrated { return "Neutral pose set" }
        switch phase {
        case .setup: return ""
        case .connecting: return sender.status
        case .searching: return "Looking for your face"
        case .live: return "Live"
        }
    }

    private var detail: String {
        if countdown != nil { return "Relax your face and look at your screen." }
        switch phase {
        case .setup: return ""
        case .connecting:
            switch sender.transport {
            case .auto where !sender.host.isEmpty:
                return sender.error == nil ? "Wi-Fi fallback at \(sender.host)" : "USB can still connect by itself."
            case .auto, .usb: return "No address or code needed"
            case .wifi: return "Computer address \(sender.host)"
            }
        case .searching: return "Face the front camera in even light."
        case .live:
            guard sender.measuredFPS > 0 else { return "Starting" }
            return "Sending \(sender.measuredFPS) of \(sender.fps) fps"
        }
    }

    // The link in use, which in Auto can differ from the last one.
    private var linkName: String? {
        switch sender.activeTransport {
        case .none, .some(.auto): return nil
        case .some(.usb): return "Connected over USB"
        case .some(.wifi): return "Connected over Wi-Fi to \(sender.host)"
        }
    }

    private var statusText: some View {
        VStack(spacing: 4) {
            HStack(spacing: 10) {
                if phase == .connecting { ProgressView().tint(Palette.apricot) }
                Text(headline)
                    .font(.title.weight(.bold))
                    .fontWidth(.expanded)
                    .monospacedDigit()
            }
            if let linkName, let active = sender.activeTransport {
                (Text(Image(systemName: active.symbol)) + Text("  " + linkName))
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
            }
            Text(detail)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(Palette.muted)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(headline)
        .accessibilityValue([linkName, detail].compactMap { $0 }.joined(separator: ". "))
        .accessibilityAddTraits(.updatesFrequently)
    }

    // MARK: Panel

    private var panel: some View {
        VStack(alignment: .leading, spacing: 18) {
            if let error = sender.error { errorNotice(error) }
            switch phase {
            case .setup:
                if sender.supported { setupForm } else { unsupported }
            case .connecting:
                connectionChecks
            case .searching, .live:
                ExpressionMeters(values: sender.values)
                HeadAngles(rotation: sender.rotation)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func errorNotice(_ message: String) -> some View {
        let cameraDenied = AVCaptureDevice.authorizationStatus(for: .video) == .denied
        return VStack(alignment: .leading, spacing: 4) {
            ProblemText(message)
            // Settings also holds the Local Network switch, which can't be queried.
            // USB doesn't need it.
            if cameraDenied || (sender.isRunning && !sender.host.isEmpty) {
                Button("Open Settings", action: openSettings)
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
            }
        }
    }

    private var unsupported: some View {
        VStack(alignment: .leading, spacing: 8) {
            title("This device can't track faces")
            Text("AyatLink needs an iPhone or iPad that supports ARKit face tracking. In AyatRender, you can use a webcam instead.")
                .foregroundStyle(Palette.muted)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    // Waiting is normal over USB, so say what the computer side still needs.
    private var connectionChecks: some View {
        VStack(alignment: .leading, spacing: 14) {
            if sender.transport != .wifi {
                check("cable.connector", "Plug this device into the computer with a cable that carries data.")
                check("lock.open", "Keep it unlocked. If asked, tap Trust and enter your passcode.")
            }
            if !sender.host.isEmpty {
                check("wifi", "For Wi-Fi, join the computer’s network and turn on its phone relay.")
            }
            check("desktopcomputer", desktopCheck)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.raised, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // The computer has its own choice of link. Opposite choices would wait forever.
    private var desktopCheck: String {
        switch sender.transport {
        case .auto: return "Open AyatRender Desktop. In Face Lab, choose AyatLink."
        case .usb: return "Open AyatRender Desktop. In Face Lab, choose AyatLink and Auto or USB only."
        case .wifi: return "In AyatRender’s Face Lab, choose AyatLink and Auto or Wi-Fi only, then turn on the phone link."
        }
    }

    private func check(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: symbol)
                .foregroundStyle(Palette.apricot)
                .frame(width: 24)
                .accessibilityHidden(true)
            Text(text)
        }
        .font(.subheadline)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }

    private var setupForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                title("Link your computer")
                Text(setupSummary)
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                Button("Setup steps") { showsGuide = true }
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
            }
            .fixedSize(horizontal: false, vertical: true)

            if stoppedAway {
                Label("Tracking stopped when you left AyatLink.", systemImage: "info.circle.fill")
                    .font(.subheadline)
                    .foregroundStyle(Palette.apricot)
            }

            VStack(spacing: 0) {
                transportRow
                Hairline()
                if sender.transport == .auto {
                    fallbackRow
                    Hairline()
                }
                if sender.transport == .wifi || (sender.transport == .auto && showsFallback) {
                    hostRow
                    Hairline()
                    codeRow
                    Hairline()
                }
                rateRow
            }
            .background(Palette.raised, in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            Label {
                Text(privacySummary)
            } icon: {
                Image(systemName: "lock.shield")
            }
            .font(.footnote)
            .foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var setupSummary: String {
        sender.transport == .wifi
            ? "In AyatRender’s Face Lab, turn on the phone link. Then enter the address and code it shows."
            : "Plug this device into your computer, keep it unlocked and open AyatRender Desktop. USB needs no address or code."
    }

    private var privacySummary: String {
        let video = "Camera video stays on this device. Your computer gets face values and head pose only."
        return usesWiFi
            ? video + " Wi-Fi isn’t encrypted, so use a private network you trust."
            : video + " They travel through the cable, not your network."
    }

    private func title(_ text: String) -> some View {
        Text(text)
            .font(.title2.weight(.bold))
            .fontWidth(.expanded)
            .accessibilityAddTraits(.isHeader)
    }

    private var transportRow: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Connection").accessibilityHidden(true)
            Picker("Connection", selection: $sender.transport) {
                ForEach(LinkTransport.allCases, id: \.self) { Text($0.choice).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            Text(transportSummary)
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var transportSummary: String {
        switch sender.transport {
        case .auto: return "USB when it’s available. Wi-Fi only if you set up the fallback."
        case .usb: return "Never uses Wi-Fi, even if the cable is unplugged."
        case .wifi: return "Always uses Wi-Fi, even with a cable plugged in."
        }
    }

    private var fallbackRow: some View {
        Button {
            focus = nil
            showsFallback.toggle()
        } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Wi-Fi fallback")
                    if showsFallback {
                        Text("Enter the address and code from Face Lab. Clear the code to turn this off.")
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                    }
                }
                Spacer(minLength: 16)
                Text(fallbackState)
                    .foregroundStyle(wifiIsValid ? Palette.apricot : Palette.muted)
                Image(systemName: "chevron.down")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.muted)
                    .rotationEffect(.degrees(showsFallback ? 180 : 0))
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Wi-Fi fallback, optional")
        .accessibilityValue("\(fallbackState), \(showsFallback ? "expanded" : "collapsed")")
        .accessibilityHint("Shows or hides the computer address and pairing code")
    }

    private var fallbackState: String {
        if code.isEmpty { return "Off" }
        return wifiIsValid ? "Ready" : "Incomplete"
    }

    private var hostRow: some View {
        fieldRow("Computer address", field: .host,
                 problem: showsProblems && !hostIsValid
                    ? "Enter a private IPv4 address, such as 192.168.1.20." : nil) {
            TextField("Computer address", text: $host, prompt: Text("192.168.1.20"))
                .keyboardType(.decimalPad)
                .submitLabel(.next)
                .onSubmit { focus = .code }
        }
    }

    private var codeRow: some View {
        fieldRow("Pairing code", field: .code,
                 problem: showsProblems && !codeIsValid
                    ? (sender.transport == .auto ? "Enter all 6 digits, or clear them to use USB only." : "Enter all 6 digits.")
                    : nil) {
            TextField("Pairing code", text: $code, prompt: Text("6 digits"))
                .keyboardType(.numberPad)
                .kerning(code.isEmpty ? 0 : 5)
                .onSubmit { start() }
        }
    }

    private func fieldRow<Input: View>(_ label: String, field: Field, problem: String?,
                                       @ViewBuilder input: () -> Input) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(focus == field ? Palette.apricot : Palette.muted)
                .accessibilityHidden(true)
            input()
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .focused($focus, equals: field)
                .accessibilityLabel(label)
                .accessibilityHint(problem ?? "")
            if let problem { ProblemText(problem) }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture { focus = field }
    }

    private var rateRow: some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                Text("Frame rate")
                Spacer(minLength: 16)
                ratePicker.frame(width: 160)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Frame rate")
                ratePicker
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private var ratePicker: some View {
        Picker("Frame rate", selection: $sender.fps) {
            Text("30 fps").tag(30)
            Text("60 fps").tag(60)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
    }

    // MARK: Actions

    @ViewBuilder private var actions: some View {
        if sender.isRunning || sender.supported {
            Group {
                if sender.isRunning {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { runningButtons }
                        VStack(spacing: 10) { runningButtons }
                    }
                } else {
                    Button(action: start) {
                        Label(startLabel, systemImage: "play.fill")
                    }
                    .buttonStyle(BarButton(isPrimary: true))
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .background(Palette.base.ignoresSafeArea())
        }
    }

    @ViewBuilder private var runningButtons: some View {
        if sender.connected {
            Button(action: toggleCalibration) {
                if countdown == nil {
                    Label("Calibrate", systemImage: "scope")
                } else {
                    Label("Cancel", systemImage: "xmark")
                }
            }
            .buttonStyle(BarButton(isPrimary: true))
            .disabled(phase != .live)
            .accessibilityHint("Sets your current head pose as neutral after 3 seconds")
        }
        Button(action: stop) {
            Label("Stop", systemImage: "stop.fill")
        }
        .buttonStyle(BarButton(isPrimary: false))
        .accessibilityHint("Turns off the camera and disconnects")
    }

    private var startLabel: String {
        switch sender.transport {
        case .auto: return "Start tracking"
        case .usb: return "Start over USB"
        case .wifi: return "Start over Wi-Fi"
        }
    }

    private var hostIsValid: Bool { LinkEndpoint(host: host, code: "000000") != nil }
    private var codeIsValid: Bool { code.count == 6 }
    private var wifiIsValid: Bool { hostIsValid && codeIsValid }

    // The code is never saved, so in Auto it separates a fallback the user wants now
    // from an address remembered from last time.
    private var usesWiFi: Bool {
        switch sender.transport {
        case .auto: return !code.isEmpty
        case .usb: return false
        case .wifi: return true
        }
    }

    // The button stays enabled so an incomplete form can say what's missing.
    private func start() {
        guard !usesWiFi || wifiIsValid else {
            showsProblems = true
            showsFallback = true
            // The fields may only appear with this update.
            Task { focus = hostIsValid ? .code : .host }
            return
        }
        focus = nil
        showsProblems = false
        stoppedAway = false
        sender.host = usesWiFi ? host : ""
        sender.code = usesWiFi ? code : ""
        sender.start()
    }

    private func stop() {
        cancelCalibration()
        sender.stop()
    }

    private func toggleCalibration() {
        let wasCounting = countdown != nil
        cancelCalibration()
        guard !wasCounting else { return }
        // Tapping the device moves both it and the user, so wait for them to settle.
        calibration = Task {
            for second in [3, 2, 1] {
                countdown = second
                announce(second == 3 ? "Hold still, 3" : "\(second)")
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard !Task.isCancelled else { return }
            }
            countdown = nil
            guard phase == .live else { return }
            sender.calibrate()
            calibrated = true
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            announce("Neutral pose set")
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled else { return }
            calibrated = false
        }
    }

    private func cancelCalibration() {
        calibration?.cancel()
        calibration = nil
        countdown = nil
        calibrated = false
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }

    // MARK: Lifecycle

    private func restore() {
        if host.isEmpty { host = savedHost }
        sender.transport = savedTransport
        sender.fps = savedFPS == 60 ? 60 : 30
    }

    // One announcement per change, since a second would cut off the first.
    private func linkChanged(from old: Link, to new: Link) {
        if new.phase != .live { cancelCalibration() }
        if new.transport == .wifi { savedHost = sender.host }
        switch new.phase {
        case .setup: announce(sender.error ?? "Tracking stopped")
        case .connecting: announce("\(headline). \(detail)")
        case .searching, .live:
            let name = new.transport == old.transport ? nil : linkName
            announce([name, headline].compactMap { $0 }.joined(separator: ". "))
        }
    }

    // FaceSender stops itself in the background. Explain that on return.
    private func scenePhaseChanged(_ scene: ScenePhase) {
        if scene == .active {
            stoppedAway = leftWhileRunning && !sender.isRunning && sender.error == nil
            leftWhileRunning = false
        } else if sender.isRunning {
            leftWhileRunning = true
        }
    }

    private func announce(_ message: String) {
        UIAccessibility.post(notification: .announcement, argument: message)
    }

    // Accept a pasted ws:// address, and the comma some regions put on the decimal pad.
    private static func cleanHost(_ value: String) -> String {
        var host = value.replacingOccurrences(of: ",", with: ".")
        if let scheme = host.range(of: "://") { host = String(host[scheme.upperBound...]) }
        host = String(host.prefix { $0 != ":" && $0 != "/" })
        return String(host.filter { ($0.isASCII && $0.isNumber) || $0 == "." }.prefix(15))
    }
}

private extension LinkTransport {
    var choice: String {
        switch self {
        case .auto: return "Auto"
        case .usb: return "USB only"
        case .wifi: return "Wi-Fi only"
        }
    }

    var symbol: String { self == .wifi ? "wifi" : "cable.connector" }
}

// MARK: - Live readouts

private struct ExpressionMeters: View {
    let values: [String: Double]
    @ScaledMetric(relativeTo: .footnote) private var labelWidth: CGFloat = 84

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Text("Your left")
                Spacer()
                Text("Your right")
            }
            .font(.caption)
            .foregroundStyle(Palette.muted)
            .accessibilityHidden(true)
            row("Blink", "eyeBlinkLeft", "eyeBlinkRight")
            row("Brow raise", "browOuterUpLeft", "browOuterUpRight")
            row("Smile", "mouthSmileLeft", "mouthSmileRight")
            row("Jaw open", "jawOpen", "jawOpen")
            row("Pucker", "mouthPucker", "mouthPucker")
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    // Bars grow outwards from the middle, matching the mirrored face above them.
    private func row(_ name: String, _ leftKey: String, _ rightKey: String) -> some View {
        let left = values[leftKey] ?? 0
        let right = values[rightKey] ?? 0
        return HStack(spacing: 8) {
            bar(left, alignment: .trailing)
            Text(name)
                .font(.footnote)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: labelWidth)
            bar(right, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(leftKey == rightKey
            ? percent(left) : "Left \(percent(left)), right \(percent(right))")
        .accessibilityAddTraits(.updatesFrequently)
    }

    private func bar(_ value: Double, alignment: Alignment) -> some View {
        GeometryReader { geometry in
            Capsule()
                .fill(Palette.apricot)
                .frame(width: geometry.size.width * CGFloat(min(1, max(0, value))))
                .frame(maxWidth: .infinity, alignment: alignment)
        }
        .frame(height: 8)
        .background(Palette.control, in: Capsule())
    }

    private func percent(_ value: Double) -> String { "\(Int((value * 100).rounded())) percent" }
}

private struct HeadAngles: View {
    let rotation: [Double]

    var body: some View {
        VStack(spacing: 12) {
            Hairline()
            HStack {
                angle("Turn", at: 0)
                angle("Nod", at: 1)
                angle("Tilt", at: 2)
            }
        }
    }

    private func angle(_ name: String, at index: Int) -> some View {
        let degrees = rotation.indices.contains(index) ? Int(rotation[index].rounded()) : 0
        return VStack(spacing: 2) {
            Text("\(degrees)°")
                .font(.title3.weight(.semibold))
                .monospacedDigit()
            Text(name)
                .font(.footnote)
                .foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue("\(degrees) degrees")
        .accessibilityAddTraits(.updatesFrequently)
    }
}

// MARK: - Guide

private struct GuideView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 32) {
                    section("Connect with USB") {
                        step(1, "Plug this device into the computer with a cable that carries data. Some cables only charge.")
                        step(2, "Unlock this device. If asked, tap Trust and enter your passcode.")
                        step(3, "Open AyatRender Desktop, which finds this device by itself. If you use AyatRender in a browser, run this command in its folder and turn on the phone link in Face Lab.") {
                            command("npm run usb")
                        }
                        step(4, "In Face Lab, choose AyatLink. Leave its connection on Auto or USB only.")
                        step(5, "Leave Connection on Auto or choose USB only, then tap Start tracking. Allow camera access when asked.")
                        Text("USB doesn’t need an address, a code or the LAN phone relay.")
                    }
                    section("Connect with Wi-Fi") {
                        step(1, "In AyatRender Desktop, open the AyatRender menu and turn on AyatLink phone relay (LAN). If you use AyatRender in a browser, run this command in its folder instead.") {
                            command("npm run link")
                        }
                        step(2, "In Face Lab, choose AyatLink and turn on the phone link.")
                        step(3, "Connect this device to the same Wi-Fi network as the computer.")
                        step(4, "Choose Wi-Fi only, or open Wi-Fi fallback in Auto. Enter the address and 6-digit code from Face Lab.")
                        step(5, "Tap the start button. Allow camera and local network access when asked.")
                    }
                    section("Which connection to choose") {
                        Text("Auto prefers USB. It uses Wi-Fi only after you enter an address and code.")
                        Text("USB only and Wi-Fi only stay on that connection. AyatRender has the same choice in Face Lab, so leave one side on Auto or pick the same connection on both.")
                    }
                    section("Get steady tracking") {
                        Text("Prop the device at eye height, about an arm’s length away. Light your face evenly and keep your eyes and mouth visible.")
                        Text("Tap Calibrate whenever you move the device or change how you sit. The current head pose becomes neutral after 3 seconds.")
                        Text("Keep AyatLink open. Tracking stops when you switch apps or lock the device.")
                    }
                    section("If USB won’t connect") {
                        Text("Try another cable or port. Keep this device unlocked with AyatLink open.")
                        Text("Check that the computer itself can see this device. Windows needs Apple’s device support, which comes with iTunes or the Apple Devices app. Linux needs usbmuxd.")
                    }
                    section("If Wi-Fi won’t connect") {
                        Text("Check that the phone relay is still running, and that the computer’s firewall allows port 8123 on your private network.")
                        Text("The code changes when the relay restarts. Guest Wi-Fi and VPNs often block devices from reaching each other.")
                        Text("In Settings, open AyatLink and make sure Camera and Local Network are on.")
                    }
                    section("Privacy") {
                        Text("ARKit reads your face on this device. Camera video is never sent or saved by AyatLink.")
                        Text("Your computer gets expression values plus the angle and position of your head, only while tracking is on.")
                        Text("Over USB, those values travel through the cable. AyatLink doesn’t open a connection to your network.")
                        Text("Wi-Fi is used only if you set it up, and it isn’t encrypted. Use a private network you trust, and don’t share the pairing code.")
                    }
                }
                .frame(maxWidth: 560, alignment: .leading)
                .padding(20)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.base.ignoresSafeArea())
            .navigationTitle("Setup")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .foregroundStyle(Palette.text)
        .tint(Palette.apricot)
        .preferredColorScheme(.dark)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title)
                .font(.title3.weight(.bold))
                .fontWidth(.expanded)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func command(_ text: String) -> some View {
        Text(text)
            .font(.body.monospaced().weight(.medium))
            .textSelection(.enabled)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Palette.control, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func step(_ number: Int, _ text: String) -> some View {
        step(number, text) { EmptyView() }
    }

    private func step<Extra: View>(_ number: Int, _ text: String,
                                   @ViewBuilder extra: () -> Extra) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(number)")
                .font(.headline)
                .monospacedDigit()
                .foregroundStyle(Palette.apricot)
            VStack(alignment: .leading, spacing: 8) {
                Text(text)
                extra()
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Shared pieces

private enum Palette {
    static let base = hex(0x19191C)
    static let raised = hex(0x242428)
    static let control = hex(0x303036)
    static let line = hex(0x3A3A40)
    static let text = hex(0xF6F1EC)
    static let muted = hex(0xABA59F)
    static let apricot = hex(0xFFA25E)
    static let apricotLight = hex(0xFFB47A)
    static let apricotDeep = hex(0xFF8A45)
    static let ember = hex(0xD9622B)
    static let cream = hex(0xFFF0E2)
    static let ink = hex(0x241510)
    static let problem = hex(0xFF9A94)

    private static func hex(_ value: UInt32) -> Color {
        Color(red: Double((value >> 16) & 0xFF) / 255,
              green: Double((value >> 8) & 0xFF) / 255,
              blue: Double(value & 0xFF) / 255)
    }
}

private struct Hairline: View {
    var body: some View {
        Rectangle().fill(Palette.line).frame(height: 1)
    }
}

private struct ProblemText: View {
    let message: String

    init(_ message: String) { self.message = message }

    var body: some View {
        Label(message, systemImage: "exclamationmark.triangle.fill")
            .font(.subheadline)
            .foregroundStyle(Palette.problem)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct BarButton: ButtonStyle {
    let isPrimary: Bool
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .lineLimit(1)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(isPrimary && isEnabled ? Palette.ink : (isEnabled ? Palette.text : Palette.muted))
            .background(isPrimary && isEnabled ? Palette.apricot : Palette.control,
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

// MARK: - Fox

private struct FoxPose: VectorArithmetic {
    private var storage = SIMD16<Double>()

    // Left and right are the user's own, drawn on the same side as in a mirror.
    var openLeft: Double { get { storage[0] } set { storage[0] = newValue } }
    var openRight: Double { get { storage[1] } set { storage[1] = newValue } }
    var browLeft: Double { get { storage[2] } set { storage[2] = newValue } }
    var browRight: Double { get { storage[3] } set { storage[3] = newValue } }
    var browInner: Double { get { storage[4] } set { storage[4] = newValue } }
    var jaw: Double { get { storage[5] } set { storage[5] = newValue } }
    var smileLeft: Double { get { storage[6] } set { storage[6] = newValue } }
    var smileRight: Double { get { storage[7] } set { storage[7] = newValue } }
    var pucker: Double { get { storage[8] } set { storage[8] = newValue } }
    var gazeX: Double { get { storage[9] } set { storage[9] = newValue } }
    var gazeY: Double { get { storage[10] } set { storage[10] = newValue } }
    var mouthX: Double { get { storage[11] } set { storage[11] = newValue } }
    var yaw: Double { get { storage[12] } set { storage[12] = newValue } }
    var pitch: Double { get { storage[13] } set { storage[13] = newValue } }
    var roll: Double { get { storage[14] } set { storage[14] = newValue } }
    var earLift: Double { get { storage[15] } set { storage[15] = newValue } }

    static let zero = FoxPose()

    static let neutral: FoxPose = {
        var pose = FoxPose()
        pose.openLeft = 1
        pose.openRight = 1
        pose.smileLeft = 0.3
        pose.smileRight = 0.3
        pose.earLift = 1
        return pose
    }()

    static let unlinked: FoxPose = {
        var pose = neutral
        pose.smileLeft = 0
        pose.smileRight = 0
        pose.earLift = 0
        return pose
    }()

    static let wink: FoxPose = {
        var pose = neutral
        pose.openRight = 0
        pose.smileLeft = 0.7
        pose.smileRight = 0.9
        return pose
    }()

    private init() {}

    init(values: [String: Double], rotation: [Double]) {
        func value(_ key: String) -> Double { values[key] ?? 0 }
        func open(_ side: String) -> Double {
            let closed = (value("eyeBlink" + side) - 0.08) * 1.3
            return min(1, max(0, 1 - closed)) + value("eyeWide" + side) * 0.25
        }
        func brow(_ side: String) -> Double { value("browOuterUp" + side) - value("browDown" + side) }
        func smile(_ side: String) -> Double { value("mouthSmile" + side) - value("mouthFrown" + side) }
        func angle(_ index: Int, limit: Double) -> Double {
            guard rotation.indices.contains(index) else { return 0 }
            return min(limit, max(-limit, rotation[index]))
        }

        openLeft = open("Left")
        openRight = open("Right")
        browLeft = brow("Left")
        browRight = brow("Right")
        browInner = value("browInnerUp")
        jaw = max(0, value("jawOpen") - value("mouthClose"))
        smileLeft = smile("Left")
        smileRight = smile("Right")
        pucker = value("mouthPucker")
        let lookLeft = value("eyeLookOutLeft") + value("eyeLookInRight")
        let lookRight = value("eyeLookInLeft") + value("eyeLookOutRight")
        gazeX = (lookRight - lookLeft) / 2
        let lookUp = value("eyeLookUpLeft") + value("eyeLookUpRight")
        let lookDown = value("eyeLookDownLeft") + value("eyeLookDownRight")
        gazeY = (lookUp - lookDown) / 2
        mouthX = value("mouthRight") - value("mouthLeft")
        // The drawing is flat, so stop before its features slide off the head.
        yaw = angle(0, limit: 45)
        pitch = angle(1, limit: 28)
        roll = angle(2, limit: 60)
        earLift = 1
    }

    static func + (left: FoxPose, right: FoxPose) -> FoxPose {
        var result = left
        result.storage += right.storage
        return result
    }

    static func - (left: FoxPose, right: FoxPose) -> FoxPose {
        var result = left
        result.storage -= right.storage
        return result
    }

    mutating func scale(by factor: Double) { storage *= factor }
    var magnitudeSquared: Double { (storage * storage).sum() }
}

private struct FoxFace: View, Animatable {
    var pose: FoxPose
    let isSolid: Bool
    let showsNeutral: Bool

    var animatableData: FoxPose {
        get { pose }
        set { pose = newValue }
    }

    var body: some View {
        Canvas { context, size in
            let radius = Double(min(size.width / 2.9, size.height / 2.6))
            guard radius > 0 else { return }
            context.translateBy(x: size.width / 2, y: size.height / 2 + CGFloat(radius * 0.22))
            if showsNeutral {
                FoxDrawing(pose: .neutral, radius: radius)
                    .outline(in: context, color: Palette.line, width: 0.03)
            }
            context.rotate(by: .degrees(-pose.roll))
            let fox = FoxDrawing(pose: pose, radius: radius)
            if isSolid {
                fox.fill(in: context)
            } else {
                fox.outline(in: context, color: Palette.muted, width: 0.035)
            }
            fox.features(in: context, isSolid: isSolid)
        }
    }
}

/// Coordinates are in head radii from the centre. Depth separates the features from
/// the head, so they slide across it when it turns.
private struct FoxDrawing {
    let pose: FoxPose
    let radius: Double
    private let turn: (sin: Double, cos: Double)
    private let nod: (sin: Double, cos: Double)

    init(pose: FoxPose, radius: Double) {
        self.pose = pose
        self.radius = radius
        let yaw = pose.yaw * .pi / 180
        let pitch = pose.pitch * .pi / 180
        turn = (sin(yaw), cos(yaw))
        nod = (sin(pitch), cos(pitch))
    }

    private func point(_ x: Double, _ y: Double, _ depth: Double) -> CGPoint {
        CGPoint(x: radius * (x * turn.cos - turn.sin * depth),
                y: radius * (y * nod.cos - nod.sin * depth))
    }

    private var head: Path {
        let chin = 0.94 + pose.jaw * 0.1
        func at(_ x: Double, _ y: Double) -> CGPoint { point(x, y, 0.09) }
        return Path { path in
            path.move(to: at(0, -0.70))
            path.addCurve(to: at(1, -0.02), control1: at(0.56, -0.70), control2: at(0.92, -0.50))
            path.addCurve(to: at(0, chin), control1: at(1.06, 0.48), control2: at(0.50, chin))
            path.addCurve(to: at(-1, -0.02), control1: at(-0.50, chin), control2: at(-1.06, 0.48))
            path.addCurve(to: at(0, -0.70), control1: at(-0.92, -0.50), control2: at(-0.56, -0.70))
            path.closeSubpath()
        }
    }

    private func ear(_ side: Double, inner: Bool = false) -> Path {
        let droop = (1 - pose.earLift) * 36 * .pi / 180 * side
        let hinge = (x: 0.62 * side, y: -0.30)
        func at(_ x: Double, _ y: Double) -> CGPoint {
            let dx = x * side - hinge.x
            let dy = y - hinge.y
            return point(hinge.x + dx * cos(droop) - dy * sin(droop),
                         hinge.y + dx * sin(droop) + dy * cos(droop), 0.05)
        }
        return Path { path in
            if inner {
                path.move(to: at(0.42, -0.58))
                path.addQuadCurve(to: at(0.72, -1.06), control: at(0.54, -0.84))
                path.addQuadCurve(to: at(0.84, -0.36), control: at(0.88, -0.74))
            } else {
                path.move(to: at(0.10, -0.36))
                path.addQuadCurve(to: at(0.64, -1.24), control: at(0.34, -0.88))
                path.addQuadCurve(to: at(0.90, -1.20), control: at(0.80, -1.44))
                path.addQuadCurve(to: at(0.92, -0.10), control: at(1.03, -0.62))
            }
            path.closeSubpath()
        }
    }

    private var muzzle: Path {
        func at(_ x: Double, _ y: Double) -> CGPoint { point(x, y, 0.40) }
        return Path { path in
            path.move(to: at(-1.6, 0.02))
            path.addCurve(to: at(0, 0.16), control1: at(-0.80, 0.06), control2: at(-0.24, 0.62))
            path.addCurve(to: at(1.6, 0.02), control1: at(0.24, 0.62), control2: at(0.80, 0.06))
            path.addLine(to: at(1.6, 2))
            path.addLine(to: at(-1.6, 2))
            path.closeSubpath()
        }
    }

    func fill(in context: GraphicsContext) {
        let fur = GraphicsContext.Shading.linearGradient(
            Gradient(colors: [Palette.apricotLight, Palette.apricotDeep]),
            startPoint: CGPoint(x: 0, y: -1.2 * radius), endPoint: CGPoint(x: 0, y: radius))
        for side in [-1.0, 1.0] {
            context.fill(ear(side), with: fur)
            context.fill(ear(side, inner: true), with: .color(Palette.ember))
        }
        context.fill(head, with: fur)
        var clipped = context
        clipped.clip(to: head)
        clipped.fill(muzzle, with: .color(Palette.cream))
    }

    // Stroke every part, then clear the insides, leaving one line around the union.
    func outline(in context: GraphicsContext, color: Color, width: Double) {
        let parts = [ear(-1), ear(1), head]
        let style = StrokeStyle(lineWidth: CGFloat(width * 2 * radius), lineJoin: .round)
        context.drawLayer { layer in
            for part in parts { layer.stroke(part, with: .color(color), style: style) }
            layer.blendMode = .destinationOut
            for part in parts { layer.fill(part, with: .color(.black)) }
        }
    }

    func features(in context: GraphicsContext, isSolid: Bool) {
        let ink = GraphicsContext.Shading.color(isSolid ? Palette.ink : Palette.muted)
        eye(-1, open: pose.openLeft, in: context, ink: ink, isSolid: isSolid)
        eye(1, open: pose.openRight, in: context, ink: ink, isSolid: isSolid)
        brow(-1, raise: pose.browLeft, in: context, ink: ink)
        brow(1, raise: pose.browRight, in: context, ink: ink)
        nose(in: context, ink: ink)
        mouth(in: context, ink: ink)
    }

    private func line(_ width: Double) -> StrokeStyle {
        StrokeStyle(lineWidth: CGFloat(width * radius), lineCap: .round, lineJoin: .round)
    }

    private func eye(_ side: Double, open: Double, in context: GraphicsContext,
                     ink: GraphicsContext.Shading, isSolid: Bool) {
        let x = 0.43 * side + pose.gazeX * 0.10
        let y = -0.04 - pose.gazeY * 0.06
        func at(_ x: Double, _ y: Double) -> CGPoint { point(x, y, 0.42) }

        guard open >= 0.28 else {
            let lid = Path { path in
                path.move(to: at(x - 0.15, y + 0.05))
                path.addQuadCurve(to: at(x + 0.15, y + 0.05), control: at(x, y - 0.16))
            }
            context.stroke(lid, with: ink, style: line(0.075))
            return
        }

        let height = 0.19 * open
        let bulge = 0.126
        let pupil = Path { path in
            path.move(to: at(x, y - height))
            path.addCurve(to: at(x, y + height),
                          control1: at(x + bulge, y - height), control2: at(x + bulge, y + height))
            path.addCurve(to: at(x, y - height),
                          control1: at(x - bulge, y + height), control2: at(x - bulge, y - height))
            path.closeSubpath()
        }
        context.fill(pupil, with: ink)

        if isSolid && open > 0.55 {
            let glint = at(x + 0.025 + pose.gazeX * 0.02, y - height * 0.45)
            let reach = CGFloat(0.032 * radius)
            let box = CGRect(x: glint.x - reach, y: glint.y - reach, width: reach * 2, height: reach * 2)
            context.fill(Path(ellipseIn: box), with: .color(Palette.cream))
        }
    }

    private func brow(_ side: Double, raise: Double, in context: GraphicsContext,
                      ink: GraphicsContext.Shading) {
        let y = -0.37 - raise * 0.13
        let innerY = y + 0.02 - pose.browInner * 0.10 + max(0, -raise) * 0.08
        let arc = Path { path in
            path.move(to: point(side * 0.30, innerY, 0.42))
            path.addQuadCurve(to: point(side * 0.56, y + 0.03, 0.42),
                              control: point(side * 0.45, y - 0.06, 0.42))
        }
        context.stroke(arc, with: ink, style: line(0.055))
    }

    private func nose(in context: GraphicsContext, ink: GraphicsContext.Shading) {
        func at(_ x: Double, _ y: Double) -> CGPoint { point(x, y, 0.55) }
        let shape = Path { path in
            path.move(to: at(-0.085, 0.20))
            path.addQuadCurve(to: at(0.085, 0.20), control: at(0, 0.165))
            path.addQuadCurve(to: at(0, 0.315), control: at(0.10, 0.27))
            path.addQuadCurve(to: at(-0.085, 0.20), control: at(-0.10, 0.27))
            path.closeSubpath()
        }
        context.fill(shape, with: ink)
    }

    private func mouth(in context: GraphicsContext, ink: GraphicsContext.Shading) {
        let x = pose.mouthX * 0.12
        let y = 0.47
        let halfWidth = 0.21 - 0.11 * pose.pucker
        let top = y + 0.03 + (pose.smileLeft + pose.smileRight) * 0.05
        let bottom = top + pose.jaw * 0.62
        func at(_ x: Double, _ y: Double) -> CGPoint { point(x, y, 0.5) }
        let left = at(x - halfWidth - pose.smileLeft * 0.07, y - pose.smileLeft * 0.09)
        let right = at(x + halfWidth + pose.smileRight * 0.07, y - pose.smileRight * 0.09)
        let lips = Path { path in
            path.move(to: left)
            path.addQuadCurve(to: right, control: at(x, top))
            path.addQuadCurve(to: left, control: at(x, bottom))
            path.closeSubpath()
        }
        if pose.jaw > 0.04 { context.fill(lips, with: ink) }
        context.stroke(lips, with: ink, style: line(0.06))
    }
}
