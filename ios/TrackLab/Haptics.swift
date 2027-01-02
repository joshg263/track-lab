import CoreHaptics
import UIKit

/// Two vibrations that run all the time at varying strength, plus single knocks.
/// Hum is tyre grip. Thump is kerbs, grass and locked brakes. Knocks are gear changes and impacts.
final class Haptics {
    private var engine: CHHapticEngine?
    private var hum: Steady?
    private var thump: Steady?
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
        do {
            try hum?.set(h, humSharpness)
            try thump?.set(t, thumpSharpness)
        } catch { return shutDown() } // the next message starts afresh
        if knock > 0 { play(knock) }
        // If the game stops talking (paused, or stuck), so does the phone.
        silence?.invalidate()
        silence = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: false) { [weak self] _ in self?.quiet() }
    }

    func quiet() {
        guard running else { return }
        try? hum?.set(0, 0.5); try? thump?.set(0, 0.5)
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
            hum = try Steady(engine); thump = try Steady(engine)
            self.engine = engine
            running = true
            return true
        } catch {
            NSLog("TrackLab haptics unavailable: %@", "\(error)")
            return false
        }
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

/// One vibration that can be turned up and down for as long as the game runs.
/// Core Haptics limits a continuous event to 30 seconds and doesn't promise a gapless loop, so a new player
/// takes over at the current strength before the old one ends, and during a silence whenever there is one.
private final class Steady {
    private let engine: CHHapticEngine
    private var player: CHHapticPatternPlayer?
    private var born = 0.0

    init(_ engine: CHHapticEngine) throws { self.engine = engine; try renew(with: Steady.controls(0, 0.5)) }

    func set(_ strength: Double, _ sharpness: Double) throws {
        let now = Steady.controls(strength, sharpness), age = ProcessInfo.processInfo.systemUptime - born
        if age > 25 || (age > 10 && strength <= 0) { try renew(with: now) } else { try player?.sendParameters(now, atTime: CHHapticTimeImmediate) }
    }

    private func renew(with now: [CHHapticDynamicParameter]) throws {
        let event = CHHapticEvent(eventType: .hapticContinuous, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: 1),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5),
        ], relativeTime: 0, duration: 30)
        let next = try engine.makePlayer(with: CHHapticPattern(events: [event], parameters: now))
        try next.start(atTime: CHHapticTimeImmediate)
        try? player?.stop(atTime: CHHapticTimeImmediate)
        player = next
        born = ProcessInfo.processInfo.systemUptime
    }

    private static func controls(_ strength: Double, _ sharpness: Double) -> [CHHapticDynamicParameter] {
        // Strength multiplies the event's own 1. Sharpness is added to its 0.5, so the full 0 to 1 is reachable.
        [CHHapticDynamicParameter(parameterID: .hapticIntensityControl, value: Float(min(1, max(0, strength))), relativeTime: 0),
         CHHapticDynamicParameter(parameterID: .hapticSharpnessControl, value: Float(min(1, max(0, sharpness)) - 0.5), relativeTime: 0)]
    }
}
