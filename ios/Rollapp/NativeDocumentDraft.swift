import CryptoKit
import Foundation
import SwiftUI

enum NativeDocumentContent: Codable, Equatable {
    case markdown(String)
    case answers([[String]])
    case note(title: String, markdown: String)

    static let questionTitles = ["Каков этот мир?", "Кто я?", "Каково моё место?", "Чего я хочу?"]

    var payload: Any {
        switch self {
        case let .markdown(value): return value
        case let .answers(answers):
            return ["questions": zip(Self.questionTitles, answers).map { title, paragraphs in
                ["title": title, "paragraphs": paragraphs] as [String: Any]
            }]
        case let .note(title, markdown):
            return ["title": title, "content": markdown]
        }
    }

    subscript(answer index: Int) -> String {
        guard case let .answers(answers) = self, answers.indices.contains(index) else { return "" }
        return answers[index].joined(separator: "\n\n")
    }
}

@MainActor
final class NativeDocumentDraft: ObservableObject {
    struct Source: Hashable {
        let accountID: String
        let path: String
    }

    enum Status: Equatable {
        case saved, pending, saving, failed(String)
    }

    @Published private(set) var content = NativeDocumentContent.markdown("")
    @Published private(set) var status = Status.saved

    var hasRecoveredConflict: Bool { recoveryGate == .newerServerVersion }

    private var source: Source?
    private var saved = NativeDocumentContent.markdown("")
    private var debounce: Task<Void, Never>?
    private var writer: Task<Void, Never>?
    private var revision = UUID()
    private var recoveryGate: RecoveryGate?
    private var recoveryBase: NativeDocumentContent?

    private enum RecoveryGate: Equatable {
        case retry, newerServerVersion
    }

    private struct Recovery: Codable {
        let base: NativeDocumentContent
        let draft: NativeDocumentContent
    }

    func load(_ canonical: NativeDocumentContent, source: Source) {
        if self.source == source {
            guard writer == nil, !sameServerSnapshot(saved, canonical) else { return }
            if content != saved {
                debounce?.cancel()
                recoveryBase = recoveryBase ?? saved
                saved = canonical
                if sameServerSnapshot(content, canonical) {
                    content = canonical
                    recoveryBase = nil
                    recoveryGate = nil
                    status = .saved
                } else {
                    flagConflict()
                }
                persist()
                return
            }
        }
        debounce?.cancel()
        writer?.cancel()
        writer = nil
        revision = UUID()
        self.source = source
        saved = canonical
        content = canonical
        status = .saved
        recoveryGate = nil
        recoveryBase = nil
        if let cache = Self.recovery(for: source), compatible(cache.draft, canonical), !sameServerSnapshot(cache.draft, canonical) {
            content = cache.draft
            if sameServerSnapshot(cache.base, canonical) {
                status = .failed("Восстановлен черновик. Проверьте текст и повторите сохранение.")
                recoveryGate = .retry
            } else {
                recoveryBase = cache.base
                flagConflict()
            }
        } else {
            persist()
        }
    }

    func changeMarkdown(_ text: String, save: @escaping Save) {
        guard case .markdown = content else { return }
        change(.markdown(text), save: save)
    }

    func changeAnswer(_ text: String, index: Int, save: @escaping Save) {
        guard case var .answers(answers) = content, answers.indices.contains(index) else { return }
        if case let .answers(previous) = saved, previous.indices.contains(index),
           previous[index].joined(separator: "\n\n") == text {
            answers[index] = previous[index]
        } else {
            // One Markdown value preserves nested blocks and blank lines inside code.
            answers[index] = text.isEmpty ? [] : [text]
        }
        change(.answers(answers), save: save)
    }

    func changeNote(title: String? = nil, markdown: String? = nil, save: @escaping Save) {
        guard case let .note(currentTitle, currentMarkdown) = content else { return }
        change(.note(title: title ?? currentTitle, markdown: markdown ?? currentMarkdown), save: save)
    }

    typealias Save = @MainActor (NativeDocumentContent, Source) async throws -> Void

    func flush(force: Bool = false, save: @escaping Save) {
        guard let source, writer == nil, recoveryGate == nil || force else { return }
        debounce?.cancel()
        debounce = nil
        guard content != saved else { status = .saved; return }
        recoveryGate = nil
        let revision = revision
        writer = Task {
            defer { if self.revision == revision { writer = nil } }
            while !Task.isCancelled, self.revision == revision, content != saved {
                let submitted = content
                status = .saving
                do {
                    try await save(submitted, source)
                    guard !Task.isCancelled, self.revision == revision else { return }
                    saved = submitted
                    recoveryBase = nil
                    persist()
                } catch is CancellationError {
                    return
                } catch {
                    guard !Task.isCancelled, self.revision == revision else { return }
                    recoveryGate = .retry
                    status = .failed(error.localizedDescription)
                    persist()
                    return
                }
            }
            if self.revision == revision, !Task.isCancelled { status = .saved }
        }
    }

    func stop() {
        debounce?.cancel()
        writer?.cancel()
        debounce = nil
        writer = nil
        revision = UUID()
        source = nil
    }

    func flushAndWait(save: @escaping Save) async -> Bool {
        flush(force: true, save: save)
        await writer?.value
        return source != nil && status == .saved && content == saved
    }

    func discard() {
        let url = source.flatMap { Self.file(for: $0) }
        stop()
        if let url { try? FileManager.default.removeItem(at: url) }
    }

    private func change(_ next: NativeDocumentContent, save: @escaping Save) {
        guard source != nil, content != next else { return }
        content = next
        persist()
        guard writer == nil else { return }
        if next == saved {
            debounce?.cancel()
            recoveryGate = nil
            recoveryBase = nil
            status = .saved
            return
        }
        if recoveryGate == .newerServerVersion { return }
        recoveryGate = nil
        debounce?.cancel()
        status = .pending
        debounce = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(800)) }
            catch { return }
            self?.flush(save: save)
        }
    }

    private func flagConflict() {
        recoveryGate = .newerServerVersion
        status = .failed("На сервере другая версия. Проверьте восстановленный черновик перед сохранением.")
    }

    private func compatible(_ draft: NativeDocumentContent, _ value: NativeDocumentContent) -> Bool {
        switch (draft, value) {
        case (.markdown, .markdown), (.note, .note): return true
        case let (.answers(draft), .answers(value)): return draft.count == value.count
        default: return false
        }
    }

    private func sameServerSnapshot(_ first: NativeDocumentContent, _ second: NativeDocumentContent) -> Bool {
        guard case let .note(firstTitle, firstText) = first, case let .note(secondTitle, secondText) = second else {
            return first == second
        }
        let left = firstTitle.trimmed.nonempty ?? NativePlanningNote.untitled
        let right = secondTitle.trimmed.nonempty ?? NativePlanningNote.untitled
        return left == right && firstText == secondText
    }

    static func recoveredMarkdown(for source: Source) -> String? {
        guard case let .markdown(text)? = recovery(for: source)?.draft else { return nil }
        return text
    }

    private static func recovery(for source: Source) -> Recovery? {
        guard let url = file(for: source), let data = try? Data(contentsOf: url), data.count < 4_000_000 else { return nil }
        return try? JSONDecoder().decode(Recovery.self, from: data)
    }

    private func persist() {
        guard let source, let url = Self.file(for: source) else { return }
        if content == saved {
            try? FileManager.default.removeItem(at: url)
        } else if let data = try? JSONEncoder().encode(Recovery(base: recoveryBase ?? saved, draft: content)),
                  data.count < 4_000_000 {
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        }
    }

    private static func file(for source: Source) -> URL? {
        let manager = FileManager.default
        guard var folder = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appending(path: "DocumentDrafts", directoryHint: .isDirectory) else { return nil }
        do {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
        } catch { return nil }
        let key = SHA256.hash(data: Data((source.accountID + "\u{0}" + source.path).utf8))
        let name = key.map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: name).appendingPathExtension("json")
    }
}
