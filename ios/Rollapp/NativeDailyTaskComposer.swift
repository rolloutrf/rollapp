import SwiftUI
import UIKit

struct NativeDailyComposer: View {
    @Binding var title: String
    @Binding var related: [NativePlanningRelatedChoice]
    let error: String?
    let busy: Bool
    let openAuxiliary: () -> Void
    let submit: () -> Void
    var placeholder = "Новая задача на этот день"
    var auxiliaryLabel = "Добавить связанные объекты"
    var submitLabel = "Добавить задачу"
    var identifierPrefix = "native-todo"

    private var valid: Bool { (1...200).contains(title.trimmed.utf16.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            if let error {
                Text(error).font(RollappStyle.font(16)).foregroundStyle(.red)
                    .accessibilityIdentifier(identifierPrefix + "-composer-error")
            }
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                DailyComposerTitleInput(title: $title, busy: busy, label: placeholder,
                    identifier: identifierPrefix + "-composer-title", submit: submit)
                    .overlay(alignment: .topLeading) {
                        if title.isEmpty {
                            Text(placeholder).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                                .padding(.top, 1).allowsHitTesting(false).accessibilityHidden(true)
                        }
                    }
                if !related.isEmpty {
                    NativePlanningRelatedPreviews(choices: $related, label: "Связанные объекты новой задачи", busy: busy)
                }
                HStack(spacing: RollappStyle.gap) {
                    Button(action: openAuxiliary) { RollappControl(symbol: "plus") }
                        .disabled(busy)
                        .accessibilityLabel(auxiliaryLabel)
                    Spacer(minLength: 0)
                    Button(action: submit) { RollappControl(symbol: "arrow.up", prominent: true) }
                        .disabled(busy || !valid)
                        .accessibilityLabel(submitLabel)
                }
                .buttonStyle(.plain)
            }
            .padding(12)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        }
    }
}

private struct DailyComposerTitleInput: UIViewRepresentable {
    @Binding var title: String
    let busy: Bool
    let label: String
    let identifier: String
    let submit: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> Input {
        let input = Input()
        input.delegate = context.coordinator
        input.font = RollappStyle.uiBodyFont
        input.backgroundColor = .clear
        input.textColor = UIColor(RollappStyle.foreground)
        input.tintColor = UIColor(RollappStyle.foreground)
        input.textContainerInset = .zero
        input.textContainer.lineFragmentPadding = 0
        input.accessibilityLabel = label
        input.accessibilityIdentifier = identifier
        input.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return input
    }

    func updateUIView(_ input: Input, context: Context) {
        context.coordinator.parent = self
        input.submit = submit
        if input.markedTextRange == nil, input.text != title {
            input.text = title
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: Input, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        let fit = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: min(140, max(28, ceil(fit.height))))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: DailyComposerTitleInput

        init(_ parent: DailyComposerTitleInput) { self.parent = parent }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            !parent.busy
        }

        func textViewDidChange(_ textView: UITextView) {
            let value = textView.text ?? ""
            if value.utf16.count > 200, textView.markedTextRange == nil {
                var remaining = 200
                textView.text = String(value.prefix { character in
                    remaining -= String(character).utf16.count
                    return remaining >= 0
                })
            }
            parent.title = textView.text
            textView.invalidateIntrinsicContentSize()
        }
    }

    final class Input: UITextView {
        var submit: (() -> Void)?

        override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            if markedTextRange == nil, presses.count == 1, let key = presses.first?.key {
                let input = key.charactersIgnoringModifiers
                let modifiers = key.modifierFlags.intersection([.command, .shift, .control, .alternate])
                if (input == "\r" || input == "\n"), modifiers.isEmpty {
                    submit?()
                    return
                }
            }
            super.pressesBegan(presses, with: event)
        }
    }
}
