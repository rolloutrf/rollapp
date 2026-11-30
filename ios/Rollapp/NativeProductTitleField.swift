import SwiftUI
import UIKit

struct NativeProductTitleSuggestion: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String
}

struct NativeProductTitleField: View {
    @EnvironmentObject private var store: RollappStore
    @Binding var value: String
    let placeholder: String
    let identifier: String
    var bordered = false
    var active = true

    @State private var typed: String?
    @State private var focused = false
    @State private var composing = false
    @State private var result: Result<[NativeProductTitleSuggestion], Error>?
    @State private var resultRequest: Request?
    @State private var highlightedID: String?
    @State private var retryAfter: ContinuousClock.Instant?

    private struct Request: Equatable {
        let query: String
        let accountID: String
    }

    private var request: Request? {
        guard active, focused, !composing, typed == value,
              case let .signedIn(account) = store.session else { return nil }
        let query = value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard (3...160).contains(query.utf16.count) else { return nil }
        return Request(query: query, accountID: account.id)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if bordered { field.rollappWishInput() }
            else { field.frame(minHeight: RollappStyle.control) }
            if let request {
                VStack(alignment: .leading, spacing: 0) {
                    if resultRequest == request, let result {
                        switch result {
                        case let .success(items):
                            if items.isEmpty { status("Модель не найдена. Оставьте своё название.") }
                            ForEach(items) { item in
                                Button { choose(item) } label: {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(item.title).font(RollappStyle.font(18))
                                        if !item.description.isEmpty {
                                            Text(item.description).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                        }
                                    }
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                                    .background(highlightedID == item.id ? RollappStyle.secondary : Color.clear)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier(identifier + "-suggestion-" + item.id)
                            }
                        case let .failure(error): status(error.localizedDescription)
                        }
                    } else {
                        status("Ищем модели…")
                    }
                }
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            }
            Text("Название ищется в Wikidata. Есть не все модели; можно ввести своё название.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
        .task(id: request) { [request] in await search(request) }
    }

    private var field: TitleInput {
        TitleInput(value: $value, typed: $typed, focused: $focused, composing: $composing,
                   placeholder: placeholder, identifier: identifier, active: active, onCommand: handleKey)
    }

    private func status(_ message: String) -> some View {
        Text(message).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .accessibilityIdentifier(identifier + "-suggestions-status")
    }

    private func search(_ query: Request?) async {
        resultRequest = nil
        result = nil
        highlightedID = nil
        guard let query else { return }
        do {
            try await Task.sleep(for: .milliseconds(600))
            if let retryAfter, ContinuousClock.now < retryAfter {
                throw RollappAPIError.response(429, "Подсказки заняты. Можно продолжить ввод вручную.")
            }
            let items = try await store.productTitleSuggestions(query: query.query, accountID: query.accountID)
            guard !Task.isCancelled, request == query else { return }
            resultRequest = query
            result = .success(items)
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, request == query else { return }
            if case RollappAPIError.response(429, _) = error,
               retryAfter.map({ ContinuousClock.now >= $0 }) != false {
                retryAfter = ContinuousClock.now.advanced(by: .seconds(2))
            }
            resultRequest = query
            result = .failure(error)
        }
    }

    private func choose(_ item: NativeProductTitleSuggestion) {
        guard !composing, let request, resultRequest == request else { return }
        typed = nil
        value = item.title
    }

    private func handleKey(_ key: UIKeyboardHIDUsage) -> Bool {
        guard let request else { return false }
        if key == .keyboardEscape { typed = nil; return true }
        guard resultRequest == request, case let .success(items) = result, !items.isEmpty else { return false }
        let index = items.firstIndex { $0.id == highlightedID }
        switch key {
        case .keyboardUpArrow:
            highlightedID = items[max(0, (index ?? items.count) - 1)].id
        case .keyboardDownArrow:
            highlightedID = items[min(items.count - 1, (index ?? -1) + 1)].id
        case .keyboardReturnOrEnter, .keypadEnter:
            guard let index else { return false }
            choose(items[index])
        default: return false
        }
        return true
    }
}

private struct TitleInput: UIViewRepresentable {
    @Environment(\.isEnabled) private var enabled
    @Binding var value: String
    @Binding var typed: String?
    @Binding var focused: Bool
    @Binding var composing: Bool
    let placeholder: String
    let identifier: String
    let active: Bool
    let onCommand: (UIKeyboardHIDUsage) -> Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> Input {
        let input = Input()
        input.delegate = context.coordinator
        input.font = RollappStyle.proseFont(18)
        input.textColor = UIColor(RollappStyle.foreground)
        input.tintColor = UIColor(RollappStyle.foreground)
        input.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [
            .foregroundColor: UIColor(RollappStyle.muted), .font: RollappStyle.proseFont(18)
        ])
        input.accessibilityLabel = "Название"
        input.accessibilityIdentifier = identifier
        input.autocapitalizationType = .sentences
        input.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        input.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return input
    }

    func updateUIView(_ input: Input, context: Context) {
        context.coordinator.parent = self
        input.onCommand = onCommand
        input.isEnabled = active && enabled
        if !input.isEnabled && input.isFirstResponder {
            Task { @MainActor in if !input.isEnabled { input.resignFirstResponder() } }
        }
        if input.markedTextRange == nil && input.text != value { input.text = value }
    }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: TitleInput

        init(_ parent: TitleInput) { self.parent = parent }

        func textFieldDidBeginEditing(_ textField: UITextField) { parent.focused = true }

        func textFieldDidEndEditing(_ textField: UITextField) {
            parent.focused = false
            parent.composing = false
            parent.typed = nil
        }

        func textFieldDidChangeSelection(_ textField: UITextField) {
            if (textField.markedTextRange != nil) != parent.composing { changed(textField) }
        }

        @objc func changed(_ textField: UITextField) {
            let receivingComposition = textField.markedTextRange != nil
            parent.composing = receivingComposition
            guard !receivingComposition else { return }
            var remaining = 160
            let entered = textField.text ?? ""
            let value = String(entered.prefix { character in
                remaining -= String(character).utf16.count
                return remaining >= 0
            })
            if value != entered { textField.text = value }
            guard value != parent.value else { return }
            parent.typed = value
            parent.value = value
        }
    }

    final class Input: UITextField {
        var onCommand: ((UIKeyboardHIDUsage) -> Bool)?

        override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            if markedTextRange == nil, presses.count == 1, let key = presses.first?.key,
               key.modifierFlags.intersection([.command, .shift, .control, .alternate]).isEmpty,
               onCommand?(key.keyCode) == true { return }
            super.pressesBegan(presses, with: event)
        }
    }
}
