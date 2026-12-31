import CoreHaptics
import UIKit

/// Two vibrations that run all the time at varying strength, plus single knocks.
/// Hum is tyre grip. Thump is kerbs, grass and locked brakes. Knocks are gear changes and impacts.
final class Haptics {
    private var engine: CHHapticEngine?
    private var hum: CHHapticAdvancedPatternPlayer?
    private var thump: CHHapticAdvancedPatternPlayer?
    private var running = false
    private var silence: Timer?
    private let supported = CHHapticEngine.capabilitiesForHardware().supportsHaptics

    init() {
        for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.shutDown() }
        }
    }

    func set(hum h: Double, humSharpness: Double, thump t: Double, thumpSharpness: Double, knock: Double) {
        guard supported, UIApplication.shared.applicationState == .active else { return }
        if h <= 0, t <= 0, knock <= 0, !running { return }
        guard startIfNeeded() else { return }
        send(h, humSharpness, to: hum)
        send(t, thumpSharpness, to: thump)
        if knock > 0 { play(knock) }
        // If the game stops talking (paused, or stuck), so does the phone.
        silence?.invalidate()
        silence = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: false) { [weak self] _ in self?.quiet() }
    }

    func quiet() {
        guard running else { return }
        send(0, 0.5, to: hum); send(0, 0.5, to: thump)
    }

    private func startIfNeeded() -> Bool {
        if running { return true }
        do {
            let engine = try CHHapticEngine()
            engine.playsHapticsOnly = true
            engine.isAutoShutdownEnabled = false
            // Calls and other apps can take the hardware away. The next message starts it again.
            engine.stoppedHandler = { [weak self, weak engine] _ in DispatchQueue.main.async { self?.lost(engine) } }
            engine.resetHandler = { [weak self, weak engine] in DispatchQueue.main.async { self?.lost(engine) } }
            try engine.start()
            hum = try steady(on: engine); thump = try steady(on: engine)
            self.engine = engine
            running = true
            return true
        } catch {
            NSLog("TrackLab haptics unavailable: %@", "\(error)")
            return false
        }
    }

    /// A full-strength vibration on a loop, turned down to nothing until it is needed.
    private func steady(on engine: CHHapticEngine) throws -> CHHapticAdvancedPatternPlayer {
        let event = CHHapticEvent(eventType: .hapticContinuous, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: 1),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5),
        ], relativeTime: 0, duration: 20)
        let start = CHHapticDynamicParameter(parameterID: .hapticIntensityControl, value: 0, relativeTime: 0)
        let player = try engine.makeAdvancedPlayer(with: CHHapticPattern(events: [event], parameters: [start]))
        player.loopEnabled = true
        try player.start(atTime: CHHapticTimeImmediate)
        try player.sendParameters([start], atTime: CHHapticTimeImmediate)
        return player
    }

    private func send(_ strength: Double, _ sharpness: Double, to player: CHHapticAdvancedPatternPlayer?) {
        // Sharpness control is added to the pattern's own 0.5, so the full 0 to 1 is reachable.
        try? player?.sendParameters([
            CHHapticDynamicParameter(parameterID: .hapticIntensityControl, value: Float(min(1, max(0, strength))), relativeTime: 0),
            CHHapticDynamicParameter(parameterID: .hapticSharpnessControl, value: Float(min(1, max(0, sharpness)) - 0.5), relativeTime: 0),
        ], atTime: CHHapticTimeImmediate)
    }

    private func play(_ strength: Double) {
        let knock = CHHapticEvent(eventType: .hapticTransient, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(min(1, strength))),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.6),
        ], relativeTime: 0)
        if let pattern = try? CHHapticPattern(events: [knock], parameters: []) {
            try? engine?.makePlayer(with: pattern).start(atTime: CHHapticTimeImmediate)
        }
    }

    private func lost(_ old: CHHapticEngine?) { if old === engine { running = false; hum = nil; thump = nil; engine = nil } }
    private func shutDown() { silence?.invalidate(); let old = engine; lost(old); old?.stop() }
}
