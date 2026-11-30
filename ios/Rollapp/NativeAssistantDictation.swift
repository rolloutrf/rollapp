import AVFoundation
import Speech
import SwiftUI

@MainActor
final class NativeAssistantDictation: ObservableObject {
    private enum Phase { case authorizing, recording, stopping }

    @Published private var phase: Phase?
    @Published private(set) var status: String?

    private var intent = UUID()
    private var preparation: Task<Void, Never>?
    private var completion: Task<Void, Never>?
    private var availableForRecording = false
    private var approved = false
    private var recognizer: SFSpeechRecognizer?
    private var recognition: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var engine: AVAudioEngine?
    private var partial = ""
    private var insert: ((String) -> Void)?

    var busy: Bool { phase != nil }
    var recording: Bool { phase == .recording }
    var canToggle: Bool { phase == nil || phase == .recording }

    func setScene(_ scene: ScenePhase) {
        availableForRecording = scene == .active
        if scene == .background || (scene != .active && phase == .recording) { cancel() }
        if availableForRecording { startIfReady() }
    }

    func toggle(insert: @escaping (String) -> Void) {
        if recording {
            stop()
            return
        }
        guard phase == nil, availableForRecording else { return }
        phase = .authorizing
        status = "Подключаем микрофон…"
        self.insert = insert
        let requestID = intent
        preparation = Task { [weak self] in
            let speech = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
            }
            guard let self, !Task.isCancelled, intent == requestID else { return }
            guard speech == .authorized else {
                fail("Разрешите распознавание речи в настройках устройства.")
                return
            }
            let mic = await AVAudioApplication.requestRecordPermission()
            guard !Task.isCancelled, intent == requestID else { return }
            guard mic else {
                fail("Разрешите Rollapp доступ к микрофону в настройках устройства.")
                return
            }
            approved = true
            startIfReady()
        }
    }

    private func startIfReady() {
        guard availableForRecording, approved, phase == .authorizing else { return }
        approved = false
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ru-RU")), recognizer.isAvailable else {
            fail("Диктовка на русском сейчас недоступна.")
            return
        }
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.record, mode: .measurement)
            try audio.setActive(true)
            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                try? audio.setActive(false, options: .notifyOthersOnDeactivation)
                fail("Микрофон сейчас недоступен.")
                return
            }
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.taskHint = .dictation
            request.shouldReportPartialResults = true
            request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
            self.engine = engine
            self.request = request
            self.recognizer = recognizer
            let requestID = intent
            recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
                let text = result?.bestTranscription.formattedString
                let final = result?.isFinal == true
                let failed = error != nil
                Task { @MainActor [weak self] in
                    guard let self, requestID == intent else { return }
                    if let text { partial = text }
                    if final || (failed && phase == .stopping) {
                        finish()
                    } else if failed {
                        fail("Диктовка прервалась. Попробуйте ещё раз.")
                    }
                }
            }
            engine.prepare()
            try engine.start()
            phase = .recording
            status = "Слушаю…"
        } catch {
            try? audio.setActive(false, options: .notifyOthersOnDeactivation)
            fail("Не удалось включить микрофон.")
        }
    }

    private func stop() {
        phase = .stopping
        status = "Завершаю диктовку…"
        releaseAudio()
        request?.endAudio()
        let requestID = intent
        completion = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard let self, !Task.isCancelled, intent == requestID else { return }
            finish()
        }
    }

    func cancel() {
        intent = UUID()
        preparation?.cancel()
        completion?.cancel()
        releaseAudio()
        request?.endAudio()
        recognition?.cancel()
        recognition = nil
        recognizer = nil
        request = nil
        preparation = nil
        completion = nil
        partial = ""
        approved = false
        insert = nil
        phase = nil
        status = nil
    }

    private func finish() {
        let text = partial.trimmed
        let consume = insert
        cancel()
        if !text.isEmpty { consume?(text) }
    }

    private func fail(_ message: String) {
        cancel()
        status = message
    }

    private func releaseAudio() {
        guard let engine else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
