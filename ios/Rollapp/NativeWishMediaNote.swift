import SwiftUI
import UIKit

struct NativeWishMediaNoteAccess: Hashable {
    let source: NativeDocumentDraft.Source

    init?(wish: RollappWish, ownerID: String?, lists: [WishListInfo]) {
        guard let ownerID, wish.sharedBy == nil, NativeSharedWishlistRoute.isSegment(wish.id) else { return nil }
        guard wish.resolvedSpace(in: lists) == .media else { return nil }
        source = .init(accountID: ownerID, path: "/api/wishes/\(wish.id)/media-note")
    }

    func allows(_ session: RollappStore.Session) -> Bool {
        if case let .signedIn(account) = session { return account.id == source.accountID }
        return false
    }
}

struct NativeWishMediaNote: Decodable {
    static let maximumLength = 160_000
    let content: String
    let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case content, summary, keyIdeas, quotes, applications, updatedAt
    }

    init(content: String, updatedAt: String?) {
        self.content = content
        self.updatedAt = updatedAt
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        updatedAt = try values.decodeIfPresent(String.self, forKey: .updatedAt)
        if let text = try values.decodeIfPresent(String.self, forKey: .content) {
            content = text
        } else {
            let sections: [(String, CodingKeys)] = [
                ("Краткое резюме", .summary), ("Ключевые идеи", .keyIdeas),
                ("Цитаты и фрагменты", .quotes), ("Как применить", .applications)
            ]
            let present: [(String, String)] = try sections.compactMap { title, key in
                guard let value = try values.decodeIfPresent(String.self, forKey: key), value.nonempty != nil else { return nil }
                return (title, value)
            }
            content = present.count == 1 ? present[0].1 : present.map { "\($0.0)\n\($0.1)" }.joined(separator: "\n\n")
        }
        guard content.utf16.count <= Self.maximumLength else {
            throw DecodingError.dataCorruptedError(forKey: .content, in: values, debugDescription: "Media note exceeds the limit")
        }
    }
}

struct NativeWishMediaNoteLink: View {
    @EnvironmentObject private var store: RollappStore
    let access: NativeWishMediaNoteAccess

    @State private var showing = false
    @State private var draft: NativeDocumentDraft?
    @State private var hasSavedNote = false
    @AccessibilityFocusState private var focused: Bool

    var body: some View {
        Button { showing = true } label: {
            HStack(spacing: 12) {
                RollappGlyph(symbol: "note.text")
                    .foregroundStyle(RollappStyle.muted)
                    .frame(width: 40, height: 40)
                    .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Конспект").font(RollappStyle.font(16, weight: 600))
                    if let draft { NativeMediaNoteRowStatus(draft: draft, hasSavedNote: hasSavedNote) }
                    else { Text("Личный конспект").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                RollappGlyph(symbol: "chevron.right").foregroundStyle(RollappStyle.muted)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("native-media-note-open")
        .accessibilityFocused($focused)
        .fullScreenCover(isPresented: $showing, onDismiss: { if access.allows(store.session) { focused = true } }) {
            NativeWishMediaNoteDrawer(access: access, loaded: { draft, updated in
                self.draft = draft
                hasSavedNote = updated
            }, saved: { hasSavedNote = true })
            .environmentObject(store)
        }
    }
}

private struct NativeMediaNoteRowStatus: View {
    @ObservedObject var draft: NativeDocumentDraft
    let hasSavedNote: Bool

    var body: some View {
        let status = switch draft.status {
        case .saving: "Сохраняем…"
        case .pending: "Есть изменения"
        case .failed: "Не удалось сохранить"
        case .saved: hasSavedNote ? "Сохранено" : noteHasContent ? "Есть записи" : "Личный конспект"
        }
        Text(status).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }

    private var noteHasContent: Bool {
        if case let .markdown(text) = draft.content { return text.nonempty != nil }
        return false
    }
}

private struct NativeWishMediaNoteDrawer: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let access: NativeWishMediaNoteAccess
    let loaded: (NativeDocumentDraft, Bool) -> Void
    let saved: () -> Void

    @State private var draft: NativeDocumentDraft?
    @State private var issue: String?
    @State private var revision = 0

    private var allowed: Bool { access.allows(store.session) }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            if allowed, issue == nil, let draft {
                NativeWishMediaNoteEditor(draft: draft, wide: wide, close: { dismiss() }, save: save)
            } else {
                NativeMediaNoteSurface(wide: wide, saving: false, canSave: false, close: { dismiss() }, save: {}) {
                    Group {
                        if !allowed || issue != nil {
                            SocialLoadError(title: "Не удалось открыть конспект",
                                error: RollappAPIError.response(403, issue ?? "Войдите в свой аккаунт Rollapp.")) { revision += 1 }
                                .accessibilityIdentifier("native-media-note-load-error")
                        } else {
                            ProgressView("Загружаем конспект…")
                        }
                    }
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }
            }
        }
        .presentationBackground(.clear)
        .task(id: revision) { await load() }
        .onChange(of: allowed) { _, allowed in if !allowed { dismiss() } }
    }

    private func load() async {
        guard allowed else { return }
        issue = nil
        do {
            let note = try await store.wishMediaNote(access)
            try Task.checkCancellation()
            guard allowed else { return }
            let draft = store.documentDraft(.markdown(note.content), source: access.source)
            self.draft = draft
            loaded(draft, note.updatedAt?.nonempty != nil)
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled && allowed { issue = error.localizedDescription }
        }
    }

    private func save(_ content: NativeDocumentContent, source: NativeDocumentDraft.Source) async throws {
        guard source == access.source, allowed, case let .markdown(text) = content,
              text.utf16.count <= NativeWishMediaNote.maximumLength else { throw RollappAPIError.invalidResponse }
        do {
            try await store.saveDocument(content, source: source)
            if allowed { saved() }
        } catch {
            if case RollappAPIError.response(let status, _) = error, (status == 403 || status == 404), allowed {
                issue = error.localizedDescription
                draft = nil
            }
            throw error
        }
    }
}

private struct NativeMediaNoteSurface<Content: View>: View {
    let wide: Bool
    let saving: Bool
    let canSave: Bool
    let close: () -> Void
    let save: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        Group {
            if wide {
                RollappMessagePanel(allowsBackgroundDismissal: !saving, wideWidth: 576, wideBackground: RollappStyle.card,
                                    onClose: close) { _ in panel }
            } else {
                panel.background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .interactiveDismissDisabled(saving)
        .accessibilityAction(.escape, close)
    }

    private var panel: some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                if wide { back }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Конспект").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                    Text("Один личный документ для всех заметок по материалу.")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 8)
            .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
                let travel = value.translation.width
                if wide && !saving && travel > 70 && abs(value.translation.height) < travel / 2 { close() }
            })
            content()
            HStack(spacing: 8) {
                if !wide { back }
                Button(saving ? "Сохраняем…" : "Сохранить", action: save)
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .accessibilityIdentifier("native-media-note-save")
                    .disabled(!canSave)
            }
            .padding(16)
        }
        .foregroundStyle(RollappStyle.foreground)
    }

    private var back: some View {
        Button(action: close) { RollappControl(symbol: "arrow.left", glass: true) }
            .buttonStyle(.plain)
            .accessibilityLabel("Назад")
            .accessibilityIdentifier("native-media-note-back")
            .keyboardShortcut(.cancelAction)
            .disabled(saving)
    }
}

private struct NativeWishMediaNoteEditor: View {
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var draft: NativeDocumentDraft
    let wide: Bool
    let close: () -> Void
    let save: NativeDocumentDraft.Save

    @State private var input = NativeMediaNoteInput.Control()

    private var text: String {
        if case let .markdown(value) = draft.content { return value }
        return ""
    }

    private var saving: Bool { draft.status == .saving }

    var body: some View {
        NativeMediaNoteSurface(wide: wide, saving: saving, canSave: !saving && draft.status != .saved, close: finish, save: {
            input.finishEditing()
            draft.flush(force: true, save: save)
        }) {
            VStack(alignment: .leading, spacing: 8) {
                NativeMediaNoteInput(text: text, control: input,
                                     change: { draft.changeMarkdown($0, save: save) }, ended: flush)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("Записывайте мысли, выводы, цитаты и то, что хотите применить")
                                .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                                .padding(.horizontal, 14).padding(.top, 12)
                                .accessibilityHidden(true).allowsHitTesting(false)
                        }
                    }
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                Text("Конспект виден только вам")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if case let .failed(message) = draft.status {
                    Text(message).font(RollappStyle.font(13)).foregroundStyle(.red)
                        .accessibilityIdentifier("native-media-note-save-error")
                }
            }
            .padding(.horizontal, 16).padding(.top, 8)
        }
        .onDisappear(perform: flush)
        .onChange(of: scenePhase) { if scenePhase != .active { flush() } }
    }

    private func flush() { draft.flush(save: save) }

    private func finish() {
        guard !saving else { return }
        input.finishEditing()
        flush()
        close()
    }
}

private struct NativeMediaNoteInput: UIViewRepresentable {
    let text: String
    let control: Control
    let change: (String) -> Void
    let ended: () -> Void

    final class Control {
        weak var view: UITextView?
        @MainActor func finishEditing() { view?.resignFirstResponder() }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.font = RollappStyle.uiBodyFont
        view.textColor = UIColor(RollappStyle.foreground)
        view.tintColor = UIColor(RollappStyle.foreground)
        view.textContainerInset = UIEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        view.textContainer.lineFragmentPadding = 0
        view.textContainer.widthTracksTextView = true
        view.keyboardDismissMode = .interactive
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.allowsEditingTextAttributes = false
        view.accessibilityLabel = "Текст конспекта"
        view.accessibilityIdentifier = "native-media-note-text"
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        control.view = view
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        if view.markedTextRange == nil && view.text != text { view.text = text }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: NativeMediaNoteInput
        private var wasComposing = false

        init(_ parent: NativeMediaNoteInput) { self.parent = parent }

        func textViewDidChange(_ view: UITextView) { acceptChange(view) }

        func textViewDidChangeSelection(_ view: UITextView) {
            if wasComposing && view.markedTextRange == nil { acceptChange(view) }
        }

        func textViewDidEndEditing(_ view: UITextView) {
            acceptChange(view)
            parent.ended()
        }

        private func acceptChange(_ view: UITextView) {
            wasComposing = view.markedTextRange != nil
            guard !wasComposing else { return }
            let original = view.text ?? ""
            var value = original
            if original.utf16.count > NativeWishMediaNote.maximumLength {
                var units = NativeWishMediaNote.maximumLength
                value = String(original.prefix { character in
                    units -= String(character).utf16.count
                    return units >= 0
                })
                let selection = view.selectedRange
                view.text = value
                let offset = min(selection.location, value.utf16.count)
                view.selectedRange = NSRange(location: offset, length: min(selection.length, value.utf16.count - offset))
            }
            if value != parent.text { parent.change(value) }
        }
    }
}
