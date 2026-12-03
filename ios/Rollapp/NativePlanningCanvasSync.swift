import CryptoKit
import Foundation
import SwiftUI

struct NativeCanvasSnapshot: Codable, Equatable {
    let id: String?
    let title: String?
    let revision: Int
    let document: NativePlanningCanvasDocument
    let updatedAt: String?
}

struct NativeCanvasSummary: Decodable, Identifiable {
    let id: String
    let title: String
    let revision: Int
    let createdAt: String?
    let updatedAt: String?

    static func validID(_ value: String) -> Bool {
        value.range(of: #"\A[A-Za-z0-9_-]{1,200}\z"#, options: .regularExpression) != nil
    }

    var isValid: Bool { Self.validID(id) && revision > 0 && !title.trimmed.isEmpty }

    static func path(id: String? = nil) -> String {
        let base = "/api/planning/canvas"
        return id.map { base + "/" + $0 } ?? base
    }
}

@MainActor
final class NativePlanningCanvasSync: ObservableObject {
    enum Status: Equatable {
        case loading, saved, pending, saving, failed(String), conflict

        var label: String {
            switch self {
            case .loading: "Открываем холст…"
            case .saved: "Сохранено"
            case .pending: "Есть изменения"
            case .saving: "Сохраняем…"
            case .failed: "Холст не синхронизирован"
            case .conflict: "На другом устройстве есть изменения"
            }
        }
    }

    struct Response: Decodable { let canvas: NativeCanvasSnapshot }

    struct Change: Encodable {
        let revision: Int
        let document: NativePlanningCanvasDocument
    }

    private struct Recovery: Codable {
        let base: NativeCanvasSnapshot
        let document: NativePlanningCanvasDocument
        let submitted: NativePlanningCanvasDocument?
    }

    @Published private(set) var document: NativePlanningCanvasDocument?
    @Published private(set) var status = Status.loading
    @Published private(set) var remoteGeneration = 0

    let canvasID: String?
    var title: String? { base?.title }
    private let accountID: String
    private var store: RollappStore?
    private var base: NativeCanvasSnapshot?
    private var submitted: NativePlanningCanvasDocument?
    private var conflict: NativeCanvasSnapshot?
    private var busy = false
    private var interactionActive = false
    private var debounce: Task<Void, Never>?
    private var writer: Task<Void, Never>?
    private var activation = UUID()

    init(accountID: String, canvasID: String? = nil) {
        self.accountID = accountID
        self.canvasID = canvasID
    }

    func start(store: RollappStore) async {
        self.store = store
        if document == nil, let recovery = readRecovery() {
            base = recovery.base
            document = recovery.document
            submitted = recovery.submitted
        }
        await refresh(explicit: true)
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(20)) }
            catch { break }
            await refresh()
        }
    }

    func stop() {
        activation = UUID()
        debounce?.cancel()
        debounce = nil
        writer?.cancel()
        writer = nil
        store = nil
        busy = false
    }

    func setInteractionActive(_ active: Bool) { interactionActive = active }

    func change(_ next: NativePlanningCanvasDocument) {
        guard let base, next != document else { return }
        document = next
        persist()
        guard conflict == nil, writer == nil else { return }
        if base.document == next, submitted == nil {
            debounce?.cancel()
            status = .saved
        } else {
            scheduleSave()
        }
    }

    func refresh(explicit: Bool = false) async {
        guard let store, !busy, writer == nil, !interactionActive, conflict == nil else { return }
        if !explicit, status != .saved { return }
        let activation = activation
        busy = true
        defer {
            if self.activation == activation {
                busy = false
                if status == .pending { scheduleSave() }
            }
        }
        do {
            let latest = try await read(from: store)
            guard !Task.isCancelled, self.activation == activation, !interactionActive else { return }
            reconcile(latest)
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, self.activation == activation else { return }
            status = .failed(Self.message(for: error))
        }
    }

    func retry() async {
        await refresh(explicit: true)
    }

    func useAccountCanvas() {
        guard let conflict else { return }
        adopt(conflict, invalidateHistory: true)
    }

    func keepLocalCanvas() {
        guard let conflict else { return }
        base = conflict
        self.conflict = nil
        submitted = nil
        persist()
        scheduleSave()
    }

    func saveBeforeDismiss() async {
        guard status == .pending || status == .saving else { return }
        flush()
        await writer?.value
    }

    func flush() {
        guard let store, let base, let document, document != base.document || submitted != nil,
              !busy, writer == nil, conflict == nil else { return }
        debounce?.cancel()
        debounce = nil
        let activation = activation
        writer = Task { [weak self] in
            guard let self else { return }
            defer { if self.activation == activation { self.writer = nil } }
            while !Task.isCancelled, self.activation == activation,
                  let base = self.base, let document = self.document,
                  document != base.document || self.submitted != nil {
                self.submitted = document
                self.persist()
                self.status = .saving
                do {
                    let body = try JSONEncoder().encode(Change(revision: base.revision, document: document))
                    let result = try await store.saveNativePlanningCanvas(body, canvasID: self.canvasID,
                                                                          accountID: self.accountID)
                    let response = try self.decodeSnapshot(result)
                    try Task.checkCancellation()
                    guard self.activation == activation else { return }
                    self.base = response
                    self.submitted = nil
                    if self.document == document, response.document != document {
                        self.document = response.document
                        self.remoteGeneration += 1
                    }
                    self.persist()
                } catch is CancellationError {
                    return
                } catch RollappAPIError.response(409, _) {
                    do {
                        let latest = try await self.read(from: store)
                        guard self.activation == activation, !Task.isCancelled else { return }
                        self.reconcile(latest)
                        guard self.status == .pending else { return }
                    } catch {
                        guard self.activation == activation, !Task.isCancelled else { return }
                        self.status = .failed(Self.message(for: error))
                        return
                    }
                } catch {
                    guard self.activation == activation, !Task.isCancelled else { return }
                    self.status = .failed(Self.message(for: error))
                    return
                }
            }
            if self.activation == activation, !Task.isCancelled { self.status = .saved }
        }
    }

    private func scheduleSave() {
        debounce?.cancel()
        status = .pending
        debounce = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(650)) }
            catch { return }
            self?.flush()
        }
    }

    private func reconcile(_ latest: NativeCanvasSnapshot) {
        guard let base, let document else { adopt(latest, invalidateHistory: true); return }
        if latest.document == document {
            adopt(latest, invalidateHistory: false)
        } else if latest.revision == base.revision, latest.document == base.document {
            submitted = nil
            persist()
            status = .pending
        } else if latest.revision == base.revision + 1, latest.document == submitted {
            self.base = latest
            submitted = nil
            persist()
            status = .pending
        } else if document == base.document, submitted == nil {
            adopt(latest, invalidateHistory: true)
        } else {
            conflict = latest
            status = .conflict
        }
    }

    private func adopt(_ latest: NativeCanvasSnapshot, invalidateHistory: Bool) {
        base = latest
        document = latest.document
        submitted = nil
        conflict = nil
        status = .saved
        if invalidateHistory { remoteGeneration += 1 }
        persist()
    }

    private func read(from store: RollappStore) async throws -> NativeCanvasSnapshot {
        let data = try await store.nativeData(path: NativeCanvasSummary.path(id: canvasID), expectedAccountID: accountID)
        return try decodeSnapshot(data)
    }

    private func decodeSnapshot(_ data: Data) throws -> NativeCanvasSnapshot {
        let snapshot = try JSONDecoder().decode(Response.self, from: data).canvas
        guard snapshot.revision >= 0, snapshot.document.isValid, canvasID == nil || canvasID == snapshot.id else {
            throw RollappAPIError.response(0, "Сервер вернул повреждённый документ холста.")
        }
        return snapshot
    }

    private static func message(for error: Error) -> String {
        if case RollappAPIError.response(404, _) = error {
            return "Холст пока недоступен на сервере Rollapp. Повторите попытку позже."
        }
        return error.localizedDescription
    }

    private func readRecovery() -> Recovery? {
        guard let url = recoveryURL, let data = try? Data(contentsOf: url), data.count < 8_000_000 else { return nil }
        guard let recovery = try? JSONDecoder().decode(Recovery.self, from: data),
              recovery.base.revision >= 0, recovery.base.document.isValid, recovery.document.isValid,
              recovery.base.id == nil || canvasID == nil || recovery.base.id == canvasID,
              recovery.submitted?.isValid != false else { return nil }
        return recovery
    }

    private func persist() {
        guard let base, let document, let url = recoveryURL else { return }
        if document == base.document, submitted == nil {
            try? FileManager.default.removeItem(at: url)
        } else if let data = try? JSONEncoder().encode(Recovery(base: base, document: document, submitted: submitted)) {
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        }
    }

    private var recoveryURL: URL? {
        let manager = FileManager.default
        guard var folder = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appending(path: "PlanningCanvasDrafts", directoryHint: .isDirectory) else { return nil }
        do {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
        } catch { return nil }
        // The server migrates the original canvas to the owner's id.
        // Reusing the original filename retains an offline draft of that canvas.
        let identity = canvasID.flatMap { $0 == accountID ? nil : accountID + "/" + $0 } ?? accountID
        let key = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: key).appendingPathExtension("json")
    }
}
