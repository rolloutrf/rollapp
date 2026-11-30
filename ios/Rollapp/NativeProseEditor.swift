import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct NativeProseEditor: UIViewRepresentable {
    let source: String
    let label: String
    var placeholder = "Введите текст…"
    var plainQuote = false
    var editable = true
    var insideTable = false
    var insideColumn = false
    var cellHeader = false
    var cellAlignment: NativeProseTable.Alignment? = nil
    var caption = false
    var minimumHeight: CGFloat? = nil
    var sharedHistory: UndoManager? = nil
    var beginSharedUndoStep: (() -> Void)? = nil
    var requestedFocus: UUID? = nil
    var focusChanged: (NativeProseTextView?) -> Void = { _ in }
    var tab: ((Bool) -> Void)? = nil
    var destination: (String) -> (() -> Void)? = { _ in nil }
    var uploadImage: NativeProseImageUpload? = nil
    var imageEditingEnabled = true
    var cellImageTransfer: (() -> NativeProseCellImageTransfer?)? = nil
    var blockResized: () -> Void = {}
    var endCaption: (() -> Void)? = nil
    var changed: (String) -> Void = { _ in }
    var ended: () -> Void = {}
    var saveWithKeyboard: (() -> Void)? = nil

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> NativeProseEditorView {
        let container = NativeProseEditorView()
        let view = container.editor
        if let sharedHistory { view.editorHistory = sharedHistory }
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.isScrollEnabled = false
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.dataDetectorTypes = []
        view.keyboardDismissMode = .interactive
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.accessibilityIdentifier = caption ? "native-document-image-caption" :
            insideTable ? "native-table-cell-editor" : insideColumn ? "native-column-editor" : "native-prose-editor"
        view.accessibilityLabel = label
        view.accessibilityHint = editable ? placeholder : nil
        view.adjustsFontForContentSizeCategory = true
        if sharedHistory == nil { view.editorHistory.levelsOfUndo = 40 }
        context.coordinator.attach(view)
        return container
    }

    func updateUIView(_ view: NativeProseEditorView, context: Context) {
        context.coordinator.update(self, view: view.editor)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: NativeProseEditorView, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        let size = uiView.editor.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        let minimum = minimumHeight ?? (caption ? 16 : insideTable ? 28 : 44)
        return .init(width: width, height: max(minimum, ceil(size.height)))
    }

    static func dismantleUIView(_ view: NativeProseEditorView, coordinator: Coordinator) {
        coordinator.retireLinkForm()
        coordinator.retireImageViewer()
        coordinator.retireImageForm()
        coordinator.retireImageTransfer()
        coordinator.retireImageResize()
        NotificationCenter.default.removeObserver(coordinator)
        view.editor.restoreUndoRegistration()
        view.editor.delegate = nil
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate, UITextDropDelegate, UIAdaptivePresentationControllerDelegate {
        private var parent: NativeProseEditor
        private var document: NativeProseSource
        private var published: String
        private var revision = UUID()
        private var applying = false
        private var generation = 0
        private var pendingInput: Input?
        private var typing: Typing?
        private weak var editor: NativeProseTextView?
        private var attachments: [UUID: NativeProseTableAttachment] = [:]
        private var columnAttachments: [UUID: NativeProseColumnsAttachment] = [:]
        private var images: [UUID: NativeProseImageAttachment] = [:]
        private var linkForm: LinkForm?
        private weak var linkAlert: UIAlertController?
        private var imageSession: ImageSession?
        private var imageResize: ImageSession?
        private var committingImageResize = false
        private static let resizedImageOwnerChanged = Notification.Name("RollappImageResizeOwnerChanged")
        private weak var imageViewer: UIViewController?
        private var imageForm: ImageForm?
        private weak var imageFormController: UIViewController?
        private var imageTransfer: ImageTransferSession?

        private struct ImageTransferSession {
            let id = UUID()
            let revision: UUID
            let selection: NSRange
            let destination: NSRange
            let cell: NativeProseCellImageTransfer?
        }

        private struct ImageForm {
            enum Target {
                case insert(replacingCommand: Bool)
                case edit(UUID)
            }
            let id = UUID()
            let revision: UUID
            let selection: NSRange
            let target: Target
            let wasEditing: Bool
        }

        private struct ImageSession {
            let id: UUID
            let revision: UUID
            let selection: NSRange
        }

        private struct LinkForm {
            let id = UUID()
            let revision: UUID
            let intent: NativeProseSource.LinkIntent
        }

        private struct Input {
            let selection: NSRange
            let text: String
            let generation: Int
        }

        private struct History {
            let document: NativeProseSource
            let selection: NSRange
        }

        private struct Typing {
            let nextOffset: Int
            let expires: ContinuousClock.Instant
            let deletion: Bool
        }

        init(_ parent: NativeProseEditor) {
            self.parent = parent
            document = NativeProseSource(parent.source, inlineOnly: parent.caption)
            published = parent.source
        }

        func attach(_ view: NativeProseTextView) {
            editor = view
            view.isEditable = parent.editable
            view.isSelectable = true
            view.placeholderLabel.font = RollappStyle.proseFont(18)
            view.placeholderLabel.text = parent.editable ? parent.placeholder : nil
            view.formatSelection = { [weak self, weak view] mark in
                guard let self, let view else { return }
                let range = view.selectedRange
                self.applyCommand(range, view: view) { $0.format(range, mark: mark) }
            }
            view.editAddress = { [weak self, weak view] in
                guard let self, let view else { return }
                self.presentLinkForm(for: view.selectedRange, in: view)
            }
            view.advanceTableCell = parent.tab
            view.captionHardBreak = parent.caption
            view.saveDocument = parent.saveWithKeyboard
            view.textDropDelegate = self
            view.acceptsImagePaste = parent.imageEditingEnabled && parent.uploadImage != nil && !parent.caption
            view.cancelImageTransfer = { [weak self] in
                guard let self, self.imageTransfer != nil else { return false }
                self.retireImageTransfer()
                return true
            }
            view.cancelImageResize = { [weak self] in
                guard let self, self.imageResize != nil else { return false }
                self.retireImageResize()
                return true
            }
            view.pasteImages = { [weak self, weak view] items in
                guard let self, let view, self.parent.uploadImage != nil, !self.parent.caption else { return false }
                if let images = NativeProseImageTransfer.items(from: items) {
                    self.beginImageTransfer(images, at: view.selectedRange, in: view)
                } else if NativeProseImageTransfer.containsImages(items) {
                    self.reportImageTransferError("Выберите только файлы изображений.", in: view)
                } else {
                    return false
                }
                return true
            }
            NotificationCenter.default.addObserver(self, selector: #selector(applicationDidEnterBackground(_:)),
                name: UIApplication.didEnterBackgroundNotification, object: nil)
            for name in [UIApplication.willResignActiveNotification, UIResponder.keyboardWillChangeFrameNotification] {
                NotificationCenter.default.addObserver(self, selector: #selector(imageResizeEnvironmentChanged(_:)),
                    name: name, object: nil)
            }
            NotificationCenter.default.addObserver(self, selector: #selector(resizedImageOwnerChanged(_:)),
                name: Self.resizedImageOwnerChanged, object: nil)
            replaceAll(in: view, selection: NSRange(location: 0, length: 0))
            applyFocusRequest(parent.requestedFocus, to: view)
        }

        func update(_ next: NativeProseEditor, view: NativeProseTextView) {
            let presentationChanged = parent.plainQuote != next.plainQuote || parent.editable != next.editable ||
                parent.cellHeader != next.cellHeader || parent.cellAlignment != next.cellAlignment
            if parent.editable != next.editable || published != next.source {
                retireImageViewer()
                retireImageForm()
                retireImageTransfer()
            }
            if presentationChanged || parent.imageEditingEnabled != next.imageEditingEnabled || published != next.source {
                retireImageResize()
            }
            let focus = parent.requestedFocus != next.requestedFocus ? next.requestedFocus : nil
            parent = next
            view.advanceTableCell = next.tab
            view.saveDocument = next.saveWithKeyboard
            view.acceptsImagePaste = next.imageEditingEnabled && next.uploadImage != nil && !next.caption
            if let cell = imageTransfer?.cell, !cell.isCurrent() { retireImageTransfer() }
            if !next.editable || published != next.source { retireLinkForm() }
            if view.isEditable != next.editable { view.isEditable = next.editable }
            if view.accessibilityLabel != next.label { view.accessibilityLabel = next.label }
            let placeholder = next.editable ? next.placeholder : nil
            if view.placeholderLabel.text != placeholder { view.placeholderLabel.text = placeholder }
            if published != next.source {
                pendingInput = nil
                typing = nil
                view.restoreUndoRegistration()
                document = NativeProseSource(next.source, inlineOnly: next.caption)
                published = next.source
                revision = UUID()
                if next.sharedHistory == nil { view.editorHistory.removeAllActions() }
                replaceAll(in: view, selection: NSRange(location: 0, length: 0))
            } else if presentationChanged && view.markedTextRange == nil {
                replaceAll(in: view, selection: view.selectedRange)
            }
            applyFocusRequest(focus, to: view)
        }

        private func applyFocusRequest(_ focus: UUID?, to view: NativeProseTextView) {
            guard let focus else { return }
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, let view, self.parent.requestedFocus == focus,
                      self.parent.editable, view.window != nil else { return }
                if view.becomeFirstResponder() { view.selectedRange = .init(location: 0, length: 0) }
            }
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard parent.editable, let view = textView as? NativeProseTextView else { return false }
            retireImageResize()
            if parent.caption, text == "\n", !view.pasting, view.markedTextRange == nil, let endCaption = parent.endCaption {
                endCaption()
                return false
            }
            if !parent.caption, !parent.insideTable, !parent.insideColumn, text == "\n", !view.pasting,
               document.canInsertImage(at: range, replacingCommand: true),
               presentImageForm(.insert(replacingCommand: true), at: range, in: view) {
                return false
            }
            generation += 1
            let input = Input(selection: range, text: text, generation: generation)
            pendingInput = input
            view.suspendUndoRegistration()
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, let view, self.pendingInput?.generation == input.generation else { return }
                self.pendingInput = nil
                view.restoreUndoRegistration()
            }
            return true
        }

        func textViewDidChange(_ textView: UITextView) {
            guard !applying, let view = textView as? NativeProseTextView else { return }
            let input = pendingInput
            pendingInput = nil
            view.restoreUndoRegistration()
            guard view.markedTextRange == nil else {
                view.placeholderLabel.isHidden = !view.text.isEmpty
                return
            }
            acceptInput(view, input: input)
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !applying, let view = textView as? NativeProseTextView else { return }
            if let imageResize, view.selectedRange != imageResize.selection || view.markedTextRange != nil {
                retireImageResize()
            }
            if view.markedTextRange != nil { retireImageViewer(); retireImageForm(); retireImageTransfer(); return }
            if let imageSession, view.selectedRange != imageSession.selection { retireImageViewer() }
            if let form = linkForm, view.isFirstResponder, view.selectedRange != form.intent.selection { retireLinkForm() }
            if let form = imageForm, view.isFirstResponder, view.selectedRange != form.selection { retireImageForm() }
            if let saved = imageTransfer?.selection, view.selectedRange != saved { retireImageTransfer() }
            DispatchQueue.main.async { [weak self, weak view] in
                guard let self, let view, view.markedTextRange == nil, self.pendingInput == nil else { return }
                self.acceptInput(view, input: nil)
            }
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            if let view = textView as? NativeProseTextView, view.markedTextRange == nil { acceptInput(view, input: nil) }
            typing = nil
            retireImageTransfer()
            parent.focusChanged(nil)
            parent.ended()
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            retireImageResize()
            NotificationCenter.default.post(name: Self.resizedImageOwnerChanged, object: self)
            parent.focusChanged(textView as? NativeProseTextView)
        }

        private func acceptInput(_ view: NativeProseTextView, input: Input?) {
            guard !applying, parent.editable else { return }
            let previous = document.display
            let actual = view.text ?? ""
            guard previous != actual else { return }
            retireLinkForm()
            let diff: (NSRange, String)
            if let input, NSMaxRange(input.selection) <= previous.utf16.count,
               (previous as NSString).replacingCharacters(in: input.selection, with: input.text) == actual {
                diff = (input.selection, input.text)
            } else {
                diff = Self.changedRange(from: previous, to: actual)
            }
            let before = History(document: document, selection: diff.0)
            var insertion = diff.1
            let line = document.line(at: diff.0.location)
            let selected = document.lines[line.index]
            if !parent.insideTable, !parent.insideColumn, !parent.caption, diff.0.length == 0, diff.1 == "\n",
               line.offset == selected.displayLength, ["/table", "/таблица"].contains(selected.display.lowercased()),
               let edit = document.insertTable(at: diff.0, replacingSlash: true) {
                applyInsertedBlock(edit, snapshot: before, nativeDelta: 1, in: view)
                return
            }
            if !parent.insideTable, !parent.insideColumn, !parent.caption, !view.pasting,
               diff.0.length == 0, diff.1 == "\n", line.offset == selected.displayLength,
               ["/columns", "/колонки"].contains(selected.display.lowercased()),
               let edit = document.insertColumns(at: diff.0, replacingSlash: true) {
                applyInsertedBlock(edit, snapshot: before, nativeDelta: 1, in: view)
                return
            }
            if !parent.caption, diff.0.length == 0, diff.1 == " ", line.offset == 1, selected.display == "\"" {
                // The typed quote shortcut is a lifecycle edit, not a Markdown reparse of its neighbours.
                let combined = NSRange(location: line.start, length: 1)
                let edit = document.replace(combined, with: "> ")
                apply(edit, actualLengthDelta: 1, selection: edit.selection, to: view)
                typing = nil
                register(before, in: view)
                publish()
                return
            }
            if !parent.caption, diff.0.length == 0, diff.1 == "\n", selected.role == .body {
                insertion = "\n\n"
            }
            let edit = document.replace(diff.0, with: insertion)
            let nativeSelection = view.selectedRange
            let projected = document.display
            apply(edit, actualLengthDelta: diff.1.utf16.count - diff.0.length,
                selection: projected == actual ? nativeSelection : edit.selection, to: view)
            registerInput(before, text: diff.1, unchangedPresentation: projected == actual, in: view)
            publish()
        }

        private static func changedRange(from before: String, to after: String) -> (NSRange, String) {
            var first = before.startIndex
            var next = after.startIndex
            while first < before.endIndex, next < after.endIndex, before[first] == after[next] {
                before.formIndex(after: &first)
                after.formIndex(after: &next)
            }
            var end = before.endIndex
            var nextEnd = after.endIndex
            while end > first, nextEnd > next, before[before.index(before: end)] == after[after.index(before: nextEnd)] {
                before.formIndex(before: &end)
                after.formIndex(before: &nextEnd)
            }
            return (NSRange(first..<end, in: before), String(after[next..<nextEnd]))
        }

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange,
                      suggestedActions: [UIMenuElement]) -> UIMenu? {
            editingMenu(in: range, for: textView, suggestedActions: suggestedActions)
        }

        @available(iOS 26, *)
        func textView(_ textView: UITextView, editMenuForTextInRanges ranges: [NSValue],
                      suggestedActions: [UIMenuElement]) -> UIMenu? {
            let selection = ranges.count == 1 ? ranges.first?.rangeValue : nil
            return editingMenu(in: selection ?? NSRange(location: 0, length: 0), for: textView,
                              suggestedActions: suggestedActions)
        }

        private func editingMenu(in range: NSRange, for textView: UITextView,
                                 suggestedActions: [UIMenuElement]) -> UIMenu? {
            let basicActions = suggestedActions.filter { element in
                guard let menu = element as? UIMenu else { return true }
                return menu.identifier != .lookup && menu.identifier != .learn
            }
            guard let view = textView as? NativeProseTextView, view.markedTextRange == nil else {
                return UIMenu(children: basicActions)
            }
            let intent = document.linkIntent(at: range)
            let linkActions = intent?.existing.map { linkOperations($0, at: range) } ?? []
            guard parent.editable else { return UIMenu(children: linkActions + basicActions) }
            var actions = linkActions
            if view.editorHistory.canUndo {
                actions.append(UIAction(title: "Отменить правку", image: UIImage(systemName: "arrow.uturn.backward")) { [weak view] _ in
                    view?.restoreEdit(redo: false)
                })
            }
            if view.editorHistory.canRedo {
                actions.append(UIAction(title: "Повторить правку", image: UIImage(systemName: "arrow.uturn.forward")) { [weak view] _ in
                    view?.restoreEdit(redo: true)
                })
            }
            var marks: [UIMenuElement] = []
            if let intent {
                let label = intent.existing != nil ? "Изменить ссылку" : range.length == 0 ? "Вставить ссылку" : "Добавить ссылку"
                let addressAction = linkEditorAction(label, intent: intent, in: view)
                if range.length > 0 { marks.append(addressAction) }
                else { actions.insert(addressAction, at: 0) }
            }
            if !parent.insideTable, !parent.insideColumn, !parent.caption, tableCanBeInserted(at: range) {
                let revision = revision
                let insert = UIAction(title: "Вставить таблицу", image: UIImage(systemName: "tablecells")) { [weak self, weak view] _ in
                    guard let self, let view, self.revision == revision, self.parent.editable,
                          view.isFirstResponder, view.markedTextRange == nil, view.selectedRange == range,
                          view.text == self.document.display, self.pendingInput == nil else { return }
                    let before = History(document: self.document, selection: range)
                    guard let edit = self.document.insertTable(at: range) else { return }
                    self.applyInsertedBlock(edit, snapshot: before, nativeDelta: 0, in: view)
                }
                actions.append(insert)
                let columns = UIAction(title: "Вставить колонки", image: UIImage(systemName: "rectangle.split.2x1")) { [weak self, weak view] _ in
                    guard let self, let view, self.revision == revision, self.parent.editable,
                          view.isFirstResponder, view.markedTextRange == nil, view.selectedRange == range,
                          view.text == self.document.display, self.pendingInput == nil else { return }
                    let before = History(document: self.document, selection: range)
                    guard let edit = self.document.insertColumns(at: range) else { return }
                    self.applyInsertedBlock(edit, snapshot: before, nativeDelta: 0, in: view)
                }
                actions.append(columns)
            }
            if parent.imageEditingEnabled, !parent.insideTable, !parent.insideColumn, !parent.caption,
               document.canInsertImage(at: range) {
                let revision = revision
                let insert = UIAction(title: "Добавить изображение", image: UIImage(systemName: "photo.badge.plus")) { [weak self, weak view] _ in
                    guard let self, let view, self.revision == revision, view.isFirstResponder else { return }
                    self.presentImageForm(.insert(replacingCommand: false), at: range, in: view)
                }
                actions.append(insert)
            }
            guard range.length > 0 else { return UIMenu(children: actions + basicActions) }
            marks += NativeProseMark.allCases.compactMap { mark in
                menuAction(mark.label, range: range, view: view) { model in
                    model.format(range, mark: mark)
                }
            }
            let blockTypes: [(String, NativeProseLine.Role)] = [
                ("Текст", .body), ("Заголовок", .heading(1)), ("Подзаголовок", .heading(2)),
                ("Цитата", .quote), ("Маркированный список", .list), ("Чек-лист", .check(false)),
            ]
            let blocks = blockTypes.compactMap { name, role in
                menuAction(name, range: range, view: view) { model in
                    model.setBlock(in: range, role: role)
                }
            }
            if !marks.isEmpty { actions.insert(UIMenu(title: "Форматирование", children: marks), at: 0) }
            if !blocks.isEmpty { actions.append(UIMenu(title: "Тип блока", children: blocks)) }
            return UIMenu(children: actions + basicActions)
        }

        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            // Authored targets never become UIKit URL actions. A tag uses our own menu.
            nil
        }

        func textView(_ textView: UITextView, menuConfigurationFor item: UITextItem,
                      defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? {
            guard case let .tag(tag) = item.content, let view = textView as? NativeProseTextView,
                  let intent = document.linkIntent(at: item.range), let link = intent.existing,
                  tag == link.textItemTag else { return nil }
            var actions = linkOperations(link, at: item.range)
            if parent.editable {
                actions.insert(linkEditorAction("Изменить ссылку", intent: intent, in: view, fromItem: true), at: 0)
            }
            guard !actions.isEmpty else { return nil }
            return .init(preview: nil, menu: UIMenu(children: actions))
        }

        private func linkOperations(_ link: NativeProseLink, at range: NSRange) -> [UIMenuElement] {
            guard NativeProseLink.isAllowed(link.href) else { return [] }
            let revision = revision
            var actions: [UIMenuElement] = []
            if parent.destination(link.href) != nil {
                actions.append(UIAction(title: "Открыть в Rollapp", image: UIImage(systemName: "arrow.right")) { [weak self] _ in
                    guard let self, self.revision == revision, self.document.linkIntent(at: range)?.existing == link else { return }
                    self.parent.destination(link.href)?()
                })
            }
            actions.append(UIAction(title: "Скопировать адрес", image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in
                guard let self, self.revision == revision, self.document.linkIntent(at: range)?.existing == link else { return }
                UIPasteboard.general.string = link.href
            })
            return actions
        }

        private func linkEditorAction(_ title: String, intent: NativeProseSource.LinkIntent,
                                      in view: NativeProseTextView, fromItem: Bool = false) -> UIAction {
            let revision = revision
            return UIAction(title: title, image: UIImage(systemName: "link")) { [weak self, weak view] _ in
                guard let self, let view, self.revision == revision else { return }
                self.presentLinkForm(for: intent.selection, in: view, fromItem: fromItem)
            }
        }

        private func presentLinkForm(for selection: NSRange, in view: NativeProseTextView, fromItem: Bool = false) {
            retireImageResize()
            guard parent.editable, linkForm == nil, view.markedTextRange == nil, pendingInput == nil,
                  (fromItem || view.isFirstResponder && view.selectedRange == selection),
                  view.text == document.display, let intent = document.linkIntent(at: selection),
                  let owner = view.presentationOwner, owner.presentedViewController == nil else { return }
            if fromItem { view.selectedRange = selection }
            retireImageTransfer()
            let form = LinkForm(revision: revision, intent: intent)
            let title = intent.existing == nil ? "Добавить ссылку" : "Изменить ссылку"
            let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
            alert.addTextField { field in
                field.text = intent.existing?.href ?? ""
                field.placeholder = "https://…"
                field.accessibilityLabel = "Адрес ссылки"
                field.keyboardType = .URL
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
                field.smartQuotesType = .no
                field.clearButtonMode = .whileEditing
            }
            let apply = UIAlertAction(title: "Применить", style: .default) { [weak self, weak alert, weak view, weak owner] _ in
                guard let self, let view, let owner,
                      let address = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines),
                      NativeProseLink.isAllowed(address) else { return }
                self.finishLink(form, in: view, owner: owner, apply: true, address: address)
            }
            let field = alert.textFields?.first
            apply.isEnabled = NativeProseLink.isAllowed(field?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")
            field?.addAction(UIAction { [weak apply, weak field, weak alert] _ in
                let address = field?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let valid = NativeProseLink.isAllowed(address)
                apply?.isEnabled = valid
                alert?.message = !valid && !address.isEmpty ? "Введите адрес на https://, mailto:, tel: или путь в Rollapp." : nil
            }, for: .editingChanged)
            alert.addAction(apply)
            if intent.existing != nil {
                alert.addAction(UIAlertAction(title: "Удалить ссылку", style: .destructive) { [weak self, weak view, weak owner] _ in
                    guard let self, let view, let owner else { return }
                    self.finishLink(form, in: view, owner: owner, apply: true, address: nil)
                })
            }
            alert.addAction(UIAlertAction(title: "Отмена", style: .cancel) { [weak self, weak view, weak owner] _ in
                guard let self, let view, let owner else { return }
                self.finishLink(form, in: view, owner: owner, apply: false, address: nil)
            })
            linkForm = form
            linkAlert = alert
            owner.present(alert, animated: true)
        }

        private func finishLink(_ form: LinkForm, in view: NativeProseTextView, owner: UIViewController,
                                apply: Bool, address: String?) {
            guard linkForm?.id == form.id else { return }
            linkForm = nil
            let alert = linkAlert
            linkAlert = nil
            guard parent.editable, revision == form.revision, view.window != nil,
                  view.markedTextRange == nil, view.text == document.display else { return }
            var selection = form.intent.selection
            if apply {
                let before = History(document: document, selection: selection)
                if let change = document.setLink(form.intent, address: address) {
                    selection = change.selection
                    self.apply(change, actualLengthDelta: 0, selection: selection, to: view)
                    typing = nil
                    register(before, in: view)
                    publish()
                }
            }
            let revision = revision
            let focus: () -> Void = { [weak self, weak view, weak owner] in
                guard let self, let view, let owner, self.revision == revision, self.parent.editable,
                      self.linkForm == nil, owner.presentedViewController == nil,
                      view.window?.windowScene?.activationState == .foregroundActive else { return }
                view.becomeFirstResponder()
                view.selectedRange = selection
            }
            DispatchQueue.main.async { [weak alert] in
                if let transition = alert?.transitionCoordinator ?? owner.transitionCoordinator {
                    transition.animate(alongsideTransition: nil) { _ in focus() }
                } else { focus() }
            }
        }

        func retireLinkForm() {
            linkForm = nil
            if let alert = linkAlert, !alert.isBeingDismissed { alert.dismiss(animated: true) }
            linkAlert = nil
        }

        private func menuAction(_ title: String, range: NSRange, view: NativeProseTextView,
                                change: @escaping (inout NativeProseSource) -> NativeProseSource.Edit?) -> UIAction? {
            var preview = document
            guard change(&preview) != nil else { return nil }
            let revision = revision
            return UIAction(title: title) { [weak self, weak view] _ in
                guard let self, let view, self.revision == revision else { return }
                self.applyCommand(range, view: view, change: change)
            }
        }

        private func applyCommand(_ range: NSRange, view: NativeProseTextView,
                                  change: (inout NativeProseSource) -> NativeProseSource.Edit?) {
            guard parent.editable, range.length > 0, view.isFirstResponder, view.markedTextRange == nil,
                  view.selectedRange == range, pendingInput == nil, view.text == document.display else { return }
            let before = History(document: document, selection: range)
            guard let edit = change(&document) else { return }
            apply(edit, actualLengthDelta: 0, selection: edit.selection, to: view)
            typing = nil
            register(before, in: view)
            publish()
        }

        private func registerInput(_ snapshot: History, text: String, unchangedPresentation: Bool,
                                   in view: NativeProseTextView) {
            let range = snapshot.selection
            let deletion = text.isEmpty && range.length > 0 && range.length <= 2
            let insertion = range.length == 0 && text.count == 1 && text != "\n"
            let canGroup = unchangedPresentation && !view.pasting && (insertion || deletion)
            let now = ContinuousClock.now
            let start = deletion ? NSMaxRange(range) : range.location
            let continues = canGroup && typing.map {
                $0.deletion == deletion && $0.expires > now && $0.nextOffset == start
            } == true
            if !continues { register(snapshot, in: view) }
            typing = canGroup ? Typing(nextOffset: view.selectedRange.location,
                expires: now + .milliseconds(850), deletion: deletion) : nil
        }

        private func tableCanBeInserted(at range: NSRange) -> Bool {
            var candidate = document
            return candidate.insertTable(at: range) != nil
        }

        private func applyInsertedBlock(_ edit: NativeProseSource.Edit, snapshot: History,
                                        nativeDelta: Int, in view: NativeProseTextView) {
            apply(edit, actualLengthDelta: nativeDelta, selection: edit.selection, to: view)
            typing = nil
            register(snapshot, in: view)
            publish()
            if let id = document.lines[edit.updated].compactMap(\.tableID).first {
                DispatchQueue.main.async { [weak self] in self?.attachments[id]?.state.focusFirstCell() }
            }
            if let id = document.lines[edit.updated].compactMap(\.columnsID).first {
                DispatchQueue.main.async { [weak self] in self?.columnAttachments[id]?.state.startEditing() }
            }
        }

        private func columnsAttachment(_ value: NativeProseColumns, id: UUID) -> NativeProseColumnsAttachment? {
            guard let editor else { return nil }
            if let existing = columnAttachments[id] {
                existing.update(value, editable: parent.editable)
                return existing
            }
            let state = NativeProseColumnsState(value, editable: parent.editable, plainQuote: parent.plainQuote,
                history: editor.editorHistory, destination: { [weak self] href in self?.parent.destination(href) })
            state.commit = { [weak self] value, record in self?.commitColumns(value, id: id, record: record) ?? false }
            state.focusChanged = { [weak self] view in self?.parent.focusChanged(view) }
            state.ended = { [weak self] in self?.parent.ended() }
            if parent.saveWithKeyboard != nil {
                state.saveWithKeyboard = { [weak self] in self?.parent.saveWithKeyboard?() }
            }
            let attachment = NativeProseColumnsAttachment(state: state, isWide: { [weak editor] in
                (editor?.window?.bounds.width ?? 0) >= 768
            })
            state.resized = { [weak self, weak attachment] in
                DispatchQueue.main.async { [weak self, weak attachment] in
                    guard let self, let attachment, self.columnAttachments[id] === attachment,
                          let range = self.document.columnsRange(id: id) else { return }
                    attachment.invalidateSize()
                    self.editor?.invalidateAttachment(at: range)
                }
            }
            columnAttachments[id] = attachment
            return attachment
        }

        private func tableAttachment(_ table: NativeProseTable, id: UUID) -> NativeProseTableAttachment? {
            guard let editor else { return nil }
            if let existing = attachments[id] {
                existing.update(table, editable: parent.editable)
                return existing
            }
            let state = NativeProseTableState(table: table, editable: parent.editable, history: editor.editorHistory,
                plainQuote: parent.plainQuote, destination: { [weak self] href in self?.parent.destination(href) },
                uploadImage: parent.uploadImage)
            state.documentTransferGuard = { [weak self] in
                guard let self, self.parent.editable, self.document.tableRange(id: id) != nil else { return nil }
                let versionsMatch = self.revision
                return { [weak self] in
                    guard let self else { return false }
                    return self.parent.editable && self.revision == versionsMatch && self.document.tableRange(id: id) != nil
                }
            }
            state.commit = { [weak self] table, history in self?.commitTable(table, id: id, record: history) ?? false }
            state.focusChanged = { [weak self] view in self?.parent.focusChanged(view) }
            state.ended = { [weak self] in self?.parent.ended() }
            if parent.saveWithKeyboard != nil {
                state.saveWithKeyboard = { [weak self] in self?.parent.saveWithKeyboard?() }
            }
            let attachment = NativeProseTableAttachment(state: state)
            state.blockResized = { [weak self, weak attachment] in
                DispatchQueue.main.async { [weak self, weak attachment] in
                    guard let self, let attachment, self.attachments[id] === attachment,
                          let range = self.document.tableRange(id: id) else { return }
                    attachment.invalidateSize()
                    self.editor?.invalidateAttachment(at: range)
                }
            }
            attachments[id] = attachment
            return attachment
        }

        private func imageAttachment(_ media: NativeProseImage, id: UUID) -> NativeProseImageAttachment? {
            guard let editor else { return nil }
            if let attachment = images[id] {
                attachment.state.update(media, editable: parent.editable)
                return attachment
            }
            let state = NativeProseImageState(media, editable: parent.editable, history: editor.editorHistory,
                destination: { [weak self] href in self?.parent.destination(href) })
            let attachment = NativeProseImageAttachment(state: state)
            state.open = { [weak self] image in self?.presentImage(image, id: id) }
            state.editSettings = { [weak self, weak editor] in
                guard let self, let editor else { return }
                self.presentImageForm(.edit(id), at: editor.selectedRange, in: editor)
            }
            state.commit = { [weak self] next, record in self?.commitImage(next, id: id, record: record) ?? false }
            state.selectResize = { [weak self] in self?.selectImageResize(id: id) }
            state.cancelResize = { [weak self] in
                guard let self, self.imageResize?.id == id else { return }
                self.retireImageResize()
            }
            state.canResize = { [weak self] in self?.currentImageResize(id: id) == true }
            state.commitResize = { [weak self] next in self?.commitImageResize(next, id: id) }
            state.leaveCaption = { [weak self] in self?.leaveCaption(id: id) }
            state.ended = { [weak self] in self?.parent.ended() }
            state.focusChanged = { [weak self] view in self?.parent.focusChanged(view) }
            if parent.saveWithKeyboard != nil {
                state.saveWithKeyboard = { [weak self] in self?.parent.saveWithKeyboard?() }
            }
            state.layoutChanged = { [weak self, weak attachment] in
                DispatchQueue.main.async { [weak self, weak attachment] in
                    guard let self, let attachment, self.images[id] === attachment,
                          let range = self.document.imageRange(id: id) else { return }
                    attachment.invalidateSize()
                    self.editor?.invalidateAttachment(at: range)
                    self.parent.blockResized()
                }
            }
            images[id] = attachment
            return attachment
        }

        @discardableResult
        private func presentImageForm(_ target: ImageForm.Target, at selection: NSRange,
                                      in view: NativeProseTextView) -> Bool {
            retireImageResize()
            guard parent.editable, parent.imageEditingEnabled, imageForm == nil, view.selectedRange == selection,
                  view.markedTextRange == nil, pendingInput == nil, !applying, view.text == document.display,
                  let owner = view.presentationOwner, owner.presentedViewController == nil else { return false }
            let existing: NativeProseImage?
            switch target {
            case let .edit(id):
                guard let media = document.image(id: id) else { return false }
                existing = media
            case let .insert(replacingCommand):
                guard document.canInsertImage(at: selection, replacingCommand: replacingCommand) else { return false }
                existing = nil
            }
            retireImageTransfer()
            let request = ImageForm(revision: revision, selection: selection, target: target, wasEditing: view.isFirstResponder)
            let form = NativeProseImageForm(existing: existing, upload: parent.uploadImage,
                isCurrent: { [weak self, weak view] in
                    guard let self, let view else { return false }
                    return self.imageFormIsCurrent(request, in: view)
                }, apply: { [weak self, weak view] details in
                    guard let self, let view else { return false }
                    return self.applyImageForm(request, details: details, existing: existing, in: view)
                }, close: { [weak self] restoreFocus in
                    guard self?.imageForm?.id == request.id else { return }
                    self?.retireImageForm(restoreFocus: restoreFocus)
                })
            let controller = UIHostingController(rootView: form)
            controller.modalPresentationStyle = .formSheet
            controller.preferredContentSize = CGSize(width: 560, height: 540)
            controller.presentationController?.delegate = self
            imageForm = request
            imageFormController = controller
            if request.wasEditing { view.resignFirstResponder() }
            owner.present(controller, animated: true)
            return true
        }

        private func imageFormIsCurrent(_ request: ImageForm, in view: NativeProseTextView) -> Bool {
            imageForm?.id == request.id && revision == request.revision && parent.editable &&
                view === editor && (!view.isFirstResponder || view.selectedRange == request.selection) &&
                view.markedTextRange == nil &&
                pendingInput == nil && !applying && view.text == document.display &&
                imageFormController?.presentingViewController != nil
        }

        private func applyImageForm(_ request: ImageForm, details: NativeProseImage.Details,
                                    existing: NativeProseImage?, in view: NativeProseTextView) -> Bool {
            guard imageFormIsCurrent(request, in: view),
                  let media = NativeProseImage.applying(details, to: existing) else { return false }
            switch request.target {
            case let .edit(id):
                closeImageForm(restoreFocus: request.wasEditing, selection: request.selection)
                if media.source != existing?.source { return commitImage(media, id: id, record: true) }
            case let .insert(replacingCommand):
                let history = History(document: document, selection: request.selection)
                guard let change = document.insertImage(media, at: request.selection, replacingCommand: replacingCommand) else {
                    return false
                }
                closeImageForm(restoreFocus: request.wasEditing, selection: change.selection)
                apply(change, actualLengthDelta: 0, selection: change.selection, to: view)
                typing = nil
                register(history, in: view)
                publish()
            }
            return true
        }

        func retireImageForm(restoreFocus: Bool = false) {
            guard let request = imageForm else { return }
            closeImageForm(restoreFocus: restoreFocus && request.wasEditing, selection: request.selection)
        }

        private func closeImageForm(restoreFocus: Bool, selection: NSRange) {
            let presenter = imageFormController?.presentingViewController
            imageForm = nil
            imageFormController = nil
            presenter?.dismiss(animated: true) { [weak self] in
                guard restoreFocus, let self, let view = self.editor, self.parent.editable,
                      view.window != nil, self.imageForm == nil, view.selectedRange == selection,
                      view.text == self.document.display else { return }
                view.becomeFirstResponder()
                view.selectedRange = selection
            }
        }

        func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
            if presentationController.presentedViewController === imageFormController {
                imageForm = nil
                imageFormController = nil
            }
        }

        func textDroppableView(_ textDroppableView: UIView & UITextDroppable,
                               proposalForDrop drop: UITextDropRequest) -> UITextDropProposal {
            let providers = drop.dropSession.items.map(\.itemProvider)
            guard !drop.isSameView, let view = textDroppableView as? NativeProseTextView,
                  NativeProseImageTransfer.containsImages(providers) else {
                return drop.suggestedProposal
            }
            let point = dropRange(drop, in: view)
            guard NativeProseImageTransfer.items(from: providers) != nil,
                  canBeginImageTransfer(in: view), document.canTransferImages(at: point) else {
                return UITextDropProposal(operation: .forbidden)
            }
            let proposal = UITextDropProposal(operation: .copy)
            proposal.dropPerformer = .delegate
            proposal.dropProgressMode = .custom
            return proposal
        }

        func textDroppableView(_ textDroppableView: UIView & UITextDroppable, willPerformDrop drop: UITextDropRequest) {
            guard !drop.isSameView, let view = textDroppableView as? NativeProseTextView,
                  let items = NativeProseImageTransfer.items(from: drop.dropSession.items.map(\.itemProvider)) else { return }
            beginImageTransfer(items, at: dropRange(drop, in: view), in: view)
        }

        private func dropRange(_ drop: UITextDropRequest, in view: NativeProseTextView) -> NSRange {
            let offset = view.offset(from: view.beginningOfDocument, to: drop.dropPosition)
            return NSRange(location: offset, length: 0)
        }

        private func canBeginImageTransfer(in view: NativeProseTextView) -> Bool {
            parent.editable && parent.imageEditingEnabled && !parent.caption && parent.uploadImage != nil &&
                (!parent.insideTable || parent.cellImageTransfer != nil) && view.window != nil &&
                view.markedTextRange == nil && pendingInput == nil && !applying &&
                imageForm == nil && imageSession == nil && linkForm == nil
        }

        private func beginImageTransfer(_ items: [NativeProseImageTransfer.Item], at range: NSRange,
                                        in view: NativeProseTextView) {
            guard canBeginImageTransfer(in: view), let upload = parent.uploadImage,
                  view.text == document.display else { return }
            guard document.canTransferImages(at: range) else {
                reportImageTransferError("Выберите место в тексте для изображения.", in: view)
                return
            }
            let cell = parent.cellImageTransfer?()
            guard !parent.insideTable || cell != nil else { return }
            retireImageResize()
            retireImageTransfer()
            let session = ImageTransferSession(revision: revision, selection: view.selectedRange,
                destination: range, cell: cell)
            imageTransfer = session
            view.setImageTransferProgress(at: range.location)
            let pending = items.map { $0.beginReading() }
            Task { @MainActor [weak self, weak view] in
                do {
                    try await NativeProseImageTransfer.insert(pending, upload: upload, isCurrent: { [weak self, weak view] in
                        guard let self, let view else { return false }
                        return self.imageTransferIsCurrent(session, in: view)
                    }, commit: { [weak self, weak view] images in
                        guard let self, let view else { return false }
                        return self.commitImageTransfer(images, session: session, in: view)
                    })
                } catch {
                    guard let self, let view, self.imageTransfer?.id == session.id else { return }
                    let current = self.imageTransferIsCurrent(session, in: view)
                    self.retireImageTransfer()
                    if current, !(error is CancellationError) {
                        self.reportImageTransferError(error.localizedDescription, in: view)
                    }
                }
            }
        }

        private func imageTransferIsCurrent(_ session: ImageTransferSession, in view: NativeProseTextView) -> Bool {
            imageTransfer?.id == session.id && revision == session.revision && view === editor &&
                canBeginImageTransfer(in: view) && view.selectedRange == session.selection &&
                view.text == document.display && (session.cell?.isCurrent() ?? true)
        }

        private func commitImageTransfer(_ images: [NativeProseImage], session: ImageTransferSession,
                                         in view: NativeProseTextView) -> Bool {
            guard imageTransferIsCurrent(session, in: view) else { return false }
            var next = document
            guard let edit = next.transferImages(images, at: session.destination) else { return false }
            let snapshot = History(document: document, selection: session.selection)
            if let cell = session.cell, !cell.commit(next.markdown) { return false }
            retireImageTransfer()
            document = next
            apply(edit, actualLengthDelta: 0, selection: edit.selection, to: view)
            typing = nil
            if session.cell == nil {
                register(snapshot, in: view)
                publish()
            } else {
                published = next.markdown
                revision = UUID()
            }
            if view.becomeFirstResponder() { view.selectedRange = edit.selection }
            view.revealInsertionCaret()
            return true
        }

        func retireImageTransfer() {
            guard imageTransfer != nil else { return }
            imageTransfer = nil
            editor?.setImageTransferProgress(at: nil)
        }

        @objc private func applicationDidEnterBackground(_ notification: Notification) {
            retireImageTransfer()
            retireImageResize()
        }

        @objc private func imageResizeEnvironmentChanged(_ notification: Notification) {
            if notification.name == UIApplication.willResignActiveNotification ||
                imageResize.flatMap({ images[$0.id]?.state.resizing }) == true {
                retireImageResize()
            }
        }

        @objc private func resizedImageOwnerChanged(_ notification: Notification) {
            if notification.object as? Coordinator !== self { retireImageResize() }
        }

        private func reportImageTransferError(_ message: String, in view: NativeProseTextView) {
            guard let owner = view.presentationOwner, owner.presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Не удалось вставить изображение", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Понятно", style: .cancel))
            owner.present(alert, animated: true)
        }

        private func commitImage(_ media: NativeProseImage, id: UUID, record: Bool) -> Bool {
            guard parent.editable, let editor, let attachment = images[id], editor.markedTextRange == nil,
                  pendingInput == nil, !applying, editor.text == document.display else { return false }
            let snapshot = History(document: document, selection: editor.selectedRange)
            guard document.replaceImage(media, id: id) != nil else { return false }
            if record { register(snapshot, in: editor) }
            attachment.state.update(media, editable: parent.editable)
            typing = nil
            publish()
            return true
        }

        private func selectImageResize(id: UUID) {
            guard imageResize?.id != id, let editor, let state = images[id]?.state,
                  canResizeImage(id, in: editor) else { return }
            retireImageResize()
            NotificationCenter.default.post(name: Self.resizedImageOwnerChanged, object: self)
            imageResize = ImageSession(id: id, revision: revision, selection: editor.selectedRange)
            state.setResizeVisible(true)
        }

        private func canResizeImage(_ id: UUID, in editor: NativeProseTextView) -> Bool {
            parent.editable && parent.imageEditingEnabled && images[id]?.state.allowsResize == true &&
                imageSession == nil && imageForm == nil && imageTransfer == nil && linkForm == nil &&
                editor.window != nil && editor.presentationOwner?.presentedViewController == nil &&
                editor.markedTextRange == nil && pendingInput == nil && !applying &&
                document.imageRange(id: id) != nil && editor.text == document.display
        }

        private func currentImageResize(id: UUID) -> Bool {
            guard let owner = imageResize, let editor, owner.id == id, owner.revision == revision,
                  owner.selection == editor.selectedRange else { return false }
            return canResizeImage(id, in: editor)
        }

        private func commitImageResize(_ image: NativeProseImage, id: UUID) {
            guard currentImageResize(id: id), let owner = imageResize else { retireImageResize(); return }
            committingImageResize = true
            defer { committingImageResize = false }
            if commitImage(image, id: id, record: true) {
                imageResize = .init(id: id, revision: revision, selection: owner.selection)
            } else {
                retireImageResize()
            }
        }

        func retireImageResize() {
            guard let owner = imageResize else { return }
            imageResize = nil
            images[owner.id]?.state.setResizeVisible(false)
        }

        private func leaveCaption(id: UUID) {
            guard parent.editable, let editor, let range = document.imageRange(id: id),
                  editor.markedTextRange == nil, pendingInput == nil, !applying else { return }
            let snapshot = History(document: document, selection: editor.selectedRange)
            if let edit = document.addParagraphAfterImage(id: id) {
                apply(edit, actualLengthDelta: 0, selection: edit.selection, to: editor)
                register(snapshot, in: editor)
                publish()
            } else {
                editor.selectedRange = NSRange(location: NSMaxRange(range) + 1, length: 0)
            }
            editor.becomeFirstResponder()
        }

        private func presentImage(_ image: UIImage, id: UUID) {
            guard imageViewer == nil, let attachment = images[id], document.imageRange(id: id) != nil,
                  let editor, editor.window != nil, editor.markedTextRange == nil, pendingInput == nil, !applying,
                  let owner = editor.presentationOwner, owner.presentedViewController == nil else { return }
            retireImageResize()
            retireImageTransfer()
            let session = ImageSession(id: id, revision: revision, selection: editor.selectedRange)
            imageSession = session
            let viewer = UIHostingController(rootView: NativeDocumentImageViewer(image: image, alt: attachment.state.media.alt,
                close: { [weak self] in self?.retireImageViewer(restoreFocus: true) },
                retire: { [weak self] in self?.retireImageViewer() }))
            viewer.modalPresentationStyle = .fullScreen
            imageViewer = viewer
            owner.present(viewer, animated: true)
        }

        func retireImageViewer(restoreFocus: Bool = false) {
            let session = imageSession
            imageSession = nil
            let viewer = imageViewer
            imageViewer = nil
            viewer?.dismiss(animated: restoreFocus) { [weak self] in
                guard restoreFocus, let self, let session, self.revision == session.revision,
                      self.editor?.selectedRange == session.selection, self.document.imageRange(id: session.id) != nil,
                      let opener = self.images[session.id]?.visibleView, opener.window != nil else { return }
                UIAccessibility.post(notification: .layoutChanged, argument: opener)
            }
        }

        private func commitColumns(_ value: NativeProseColumns, id: UUID, record: Bool) -> Bool {
            guard parent.editable, let editor, editor.markedTextRange == nil, pendingInput == nil,
                  !applying, editor.text == document.display, let attachment = columnAttachments[id] else { return false }
            let snapshot = History(document: document, selection: editor.selectedRange)
            guard document.replaceColumns(value, id: id) else { return false }
            if record { register(snapshot, in: editor) }
            attachment.update(value, editable: parent.editable)
            attachment.state.resized()
            typing = nil
            publish()
            return true
        }

        private func commitTable(_ table: NativeProseTable?, id: UUID, record: Bool) -> Bool {
            guard parent.editable, let editor, editor.markedTextRange == nil, pendingInput == nil,
                  !applying, editor.text == document.display else { return false }
            let snapshot = History(document: document, selection: editor.selectedRange)
            guard let change = document.replaceTable(table, id: id) else { return false }
            if record { register(snapshot, in: editor) }
            if let table, let attachment = attachments[id] {
                let height = attachment.layoutHeight
                attachment.update(table, editable: parent.editable)
                DispatchQueue.main.async { [weak self, weak editor, weak attachment] in
                    guard let self, let attachment, self.attachments[id] === attachment,
                          attachment.updateLayout(from: height),
                          let current = self.document.tableRange(id: id) else { return }
                    editor?.invalidateAttachment(at: current)
                }
            } else {
                apply(change, actualLengthDelta: 0, selection: change.selection, to: editor)
                editor.becomeFirstResponder()
            }
            typing = nil
            publish()
            return true
        }

        private func register(_ snapshot: History, in view: NativeProseTextView) {
            if let begin = parent.beginSharedUndoStep {
                begin()
                return
            }
            view.editorHistory.registerUndo(withTarget: self) { [weak view] coordinator in
                guard let view else { return }
                MainActor.assumeIsolated {
                    guard coordinator.parent.editable, view.markedTextRange == nil, coordinator.pendingInput == nil,
                          !coordinator.applying, view.text == coordinator.document.display else { return }
                    coordinator.typing = nil
                    let reverse = History(document: coordinator.document, selection: view.selectedRange)
                    coordinator.register(reverse, in: view)
                    coordinator.document = snapshot.document
                    coordinator.replaceAll(in: view, selection: snapshot.selection)
                    coordinator.publish()
                }
            }
        }

        private func replaceAll(in view: NativeProseTextView, selection: NSRange) {
            let edit = NativeProseSource.Edit(previous: NSRange(location: 0, length: view.textStorage.length),
                updated: document.lines.indices, selection: selection)
            apply(edit, actualLengthDelta: 0, selection: selection, to: view)
        }

        private func apply(_ edit: NativeProseSource.Edit, actualLengthDelta: Int, selection: NSRange,
                           to view: NativeProseTextView) {
            applying = true
            defer { applying = false }
            let length = max(0, edit.previous.length + actualLengthDelta)
            let range = NSRange(location: edit.previous.location, length: length)
            let storage = view.textStorage
            if NSMaxRange(range) <= storage.length {
                storage.replaceCharacters(in: range, with: attributed(edit.updated))
            } else {
                storage.setAttributedString(attributed(document.lines.indices))
            }
            let offset = min(selection.location, storage.length)
            view.selectedRange = NSRange(location: offset, length: min(selection.length, storage.length - offset))
            if document.lines.indices.contains(document.line(at: offset).index) {
                view.typingAttributes = attributes(document.lines[document.line(at: offset).index], marks: [])
            }
            view.placeholderLabel.isHidden = storage.length != 0
            let currentTableIDs = Set(document.lines.compactMap(\.tableID))
            attachments = attachments.filter { currentTableIDs.contains($0.key) }
            let currentColumnIDs = Set(document.lines.compactMap(\.columnsID))
            columnAttachments = columnAttachments.filter { currentColumnIDs.contains($0.key) }
            let currentImageIDs = Set(document.lines.compactMap(\.imageID))
            images = images.filter { currentImageIDs.contains($0.key) }
            view.invalidateDocumentSize()
        }

        private func attributed(_ range: Range<Int>) -> NSAttributedString {
            let result = NSMutableAttributedString()
            for index in range {
                let line = document.lines[index]
                if let table = line.table, let id = line.tableID, let attachment = tableAttachment(table, id: id) {
                    var attrs = attributes(line, marks: [])
                    attrs[.attachment] = attachment
                    result.append(NSAttributedString(string: NativeProseTable.attachmentCharacter, attributes: attrs))
                } else if let value = line.columns, let id = line.columnsID, let attachment = columnsAttachment(value, id: id) {
                    var attrs = attributes(line, marks: [])
                    attrs[.attachment] = attachment
                    result.append(NSAttributedString(string: NativeProseTable.attachmentCharacter, attributes: attrs))
                } else if let media = line.image, let id = line.imageID, let attachment = imageAttachment(media, id: id) {
                    var attrs = attributes(line, marks: [])
                    attrs[.attachment] = attachment
                    result.append(NSAttributedString(string: NativeProseTable.attachmentCharacter, attributes: attrs))
                } else {
                    for run in line.runs {
                        result.append(NSAttributedString(string: run.text, attributes: attributes(line, marks: run.marks,
                            link: run.link, upright: run.upright)))
                    }
                }
                if index < range.upperBound - 1 {
                    result.append(NSAttributedString(string: "\n", attributes: attributes(line, marks: [])))
                }
            }
            return result
        }

        private func attributes(_ line: NativeProseLine, marks: Set<NativeProseMark>, link: NativeProseLink? = nil,
                                upright: Bool = false) -> [NSAttributedString.Key: Any] {
            let paragraph = NSMutableParagraphStyle()
            let size: CGFloat
            let lineHeight: CGFloat
            var weight = marks.contains(.bold) ? 650 : parent.cellHeader ? 600 : 400
            switch line.role {
            case let .heading(level):
                let sizes: [CGFloat] = [36, 30, 24, 20, 18, 16]
                let heights: [CGFloat] = [40, 36, 32, 28, 28, 24]
                size = sizes[level - 1]
                lineHeight = heights[level - 1]
                weight = 650
            default:
                size = parent.caption ? 13 : 18
                lineHeight = line.isAttachment ? 0 : parent.caption ? 16 : line.displayLength == 0 ? 14 : 28
                if line.role == .quote && !parent.plainQuote {
                    paragraph.firstLineHeadIndent = 16
                    paragraph.headIndent = 16
                }
            }
            paragraph.minimumLineHeight = lineHeight
            paragraph.maximumLineHeight = lineHeight
            switch parent.cellAlignment {
            case .left: paragraph.alignment = .left
            case .center: paragraph.alignment = .center
            case .right: paragraph.alignment = .right
            case nil: break
            }
            let nativeFont = marks.contains(.code) || line.role == .literal
                ? UIFont.monospacedSystemFont(ofSize: line.role == .literal ? 15 : size, weight: .regular)
                : RollappStyle.proseFont(size, weight: weight)
            var attrs: [NSAttributedString.Key: Any] = [
                .font: nativeFont, .paragraphStyle: paragraph,
                .foregroundColor: UIColor(parent.caption ? RollappStyle.muted : RollappStyle.foreground)
            ]
            if !upright && (marks.contains(.italic) || line.role == .quote && !parent.plainQuote) { attrs[.obliqueness] = 0.18 }
            if marks.contains(.underline) || link != nil { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            if let link {
                // UIKit text items in an editable view consume taps intended for native word selection.
                if !parent.editable { attrs[.textItemTag] = link.textItemTag }
                attrs[.foregroundColor] = UIColor(RollappStyle.primary)
            }
            if marks.contains(.strike) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if marks.contains(.code) { attrs[.backgroundColor] = UIColor(RollappStyle.secondary) }
            return attrs
        }

        private func publish() {
            let source = document.markdown
            guard source != published else { return }
            retireImageViewer()
            retireImageForm()
            retireImageTransfer()
            if !committingImageResize { retireImageResize() }
            published = source
            revision = UUID()
            parent.changed(source)
        }
    }
}

@MainActor
protocol NativeProseHostedBlock {
    func hostedView(width: CGFloat) -> UIView
    func size(in width: CGFloat) -> CGRect
}

final class NativeProseEditorView: UIView {
    static let attachmentSpacer = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1)).image { _ in }
    let editor = NativeProseTextView(frame: .zero, textContainer: nil)
    private var blockViews: [UIView] = []

    init() {
        super.init(frame: .zero)
        addSubview(editor)
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        editor.frame = bounds
        editor.layoutIfNeeded()
        var current: [UIView] = []
        if bounds.width > 0, let layout = editor.textLayoutManager, let content = layout.textContentManager {
            let storage = editor.textStorage
            storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
                guard let attachment = value as? any NativeProseHostedBlock,
                      let location = content.location(layout.documentRange.location, offsetBy: range.location) else { return }
                layout.ensureLayout(for: NSTextRange(location: location))
                guard let fragment = layout.textLayoutFragment(for: location) else { return }
                let width = bounds.width
                let size = attachment.size(in: width).size
                let view = attachment.hostedView(width: width)
                view.frame = CGRect(origin: fragment.layoutFragmentFrame.origin, size: size)
                // Hosted blocks own their gestures independently of the surrounding text editor.
                if view.superview !== self { addSubview(view) }
                current.append(view)
            }
        }
        for view in blockViews where !current.contains(where: { $0 === view }) { view.removeFromSuperview() }
        blockViews = current
    }
}

final class NativeProseTextView: UITextView {
    var editorHistory = UndoManager()
    private let inputHistory = UndoManager()
    let placeholderLabel = UILabel()
    var formatSelection: ((NativeProseMark) -> Void)?
    var editAddress: (() -> Void)?
    var advanceTableCell: ((Bool) -> Void)?
    var captionHardBreak = false
    var acceptsImagePaste = false {
        didSet {
            guard acceptsImagePaste != oldValue else { return }
            if acceptsImagePaste {
                defaultPasteConfiguration = pasteConfiguration
                let configuration = UIPasteConfiguration(acceptableTypeIdentifiers:
                    (pasteConfiguration?.acceptableTypeIdentifiers ?? [UTType.text.identifier]) + [UTType.image.identifier])
                pasteConfiguration = configuration
            } else {
                pasteConfiguration = defaultPasteConfiguration
                defaultPasteConfiguration = nil
            }
        }
    }
    private var defaultPasteConfiguration: UIPasteConfiguration?
    var pasteImages: (([NSItemProvider]) -> Bool)?
    var cancelImageTransfer: (() -> Bool)?
    var cancelImageResize: (() -> Bool)?
    var saveDocument: (() -> Void)?
    private let imageTransferIndicator = UIActivityIndicatorView(style: .medium)
    private var imageTransferOffset: Int?
    private var nativeUndoSuspended = false
    private(set) var pasting = false
    private static let shortcuts: [(key: String, modifiers: UIKeyModifierFlags, mark: NativeProseMark)] = [
        ("b", .command, .bold), ("i", .command, .italic), ("u", .command, .underline),
        ("s", [.command, .shift], .strike), ("e", .command, .code),
    ]

    // UIKit owns transient input history. The surrounding document owns its snapshots.
    override var undoManager: UndoManager? { inputHistory }

    override var accessibilityAttributedValue: NSAttributedString? {
        get {
            if !isEditable, let text { return NSAttributedString(string: text) }
            return super.accessibilityAttributedValue
        }
        set { super.accessibilityAttributedValue = newValue }
    }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
    }

    required init?(coder: NSCoder) { nil }

    func invalidateAttachment(at range: NSRange) {
        if let layout = textLayoutManager, let content = layout.textContentManager,
           let start = content.location(layout.documentRange.location, offsetBy: range.location),
           let end = content.location(start, offsetBy: range.length),
           let changed = NSTextRange(location: start, end: end) {
            layout.invalidateLayout(for: changed)
        }
        setNeedsLayout()
        invalidateDocumentSize()
    }

    func invalidateDocumentSize() {
        invalidateIntrinsicContentSize()
        superview?.invalidateIntrinsicContentSize()
        superview?.setNeedsLayout()
    }

    var presentationOwner: UIViewController? {
        var item: UIResponder? = next
        while let responder = item {
            if let controller = responder as? UIViewController, controller.viewIfLoaded?.window === window {
                return controller
            }
            item = responder.next
        }
        return nil
    }

    override var keyCommands: [UIKeyCommand]? {
        guard isEditable else { return super.keyCommands }
        var commands = Self.shortcuts.map { shortcut in
            let command = UIKeyCommand(input: shortcut.key, modifierFlags: shortcut.modifiers,
                                       action: #selector(formatWithKeyboard(_:)))
            command.discoverabilityTitle = shortcut.mark.label
            command.wantsPriorityOverSystemBehavior = true
            return command
        }
        for modifiers: UIKeyModifierFlags in [.command, [.command, .shift]] {
            let command = UIKeyCommand(input: "z", modifierFlags: modifiers, action: #selector(restoreWithKeyboard(_:)))
            command.wantsPriorityOverSystemBehavior = true
            commands.append(command)
        }
        let address = UIKeyCommand(input: "k", modifierFlags: .command, action: #selector(editAddressWithKeyboard))
        address.discoverabilityTitle = "Ссылка"
        address.wantsPriorityOverSystemBehavior = true
        commands.append(address)
        if saveDocument != nil {
            let save = UIKeyCommand(input: "s", modifierFlags: .command, action: #selector(saveDocumentWithKeyboard))
            save.discoverabilityTitle = "Сохранить"
            save.wantsPriorityOverSystemBehavior = true
            commands.append(save)
        }
        if advanceTableCell != nil {
            for modifiers: UIKeyModifierFlags in [[], .shift] {
                let tab = UIKeyCommand(input: "\t", modifierFlags: modifiers, action: #selector(advanceWithKeyboard(_:)))
                tab.wantsPriorityOverSystemBehavior = true
                commands.append(tab)
            }
        }
        return commands + (super.keyCommands ?? [])
    }

    @objc private func editAddressWithKeyboard() { editAddress?() }

    @objc private func saveDocumentWithKeyboard() {
        if markedTextRange == nil { saveDocument?() }
    }

    @objc private func advanceWithKeyboard(_ command: UIKeyCommand) {
        guard isEditable, markedTextRange == nil else { return }
        advanceTableCell?(command.modifierFlags.contains(.shift))
    }

    @objc private func formatWithKeyboard(_ command: UIKeyCommand) {
        guard let match = Self.shortcuts.first(where: { $0.key == command.input && $0.modifiers == command.modifierFlags })
        else { return }
        formatSelection?(match.mark)
    }

    @objc private func restoreWithKeyboard(_ command: UIKeyCommand) {
        restoreEdit(redo: command.modifierFlags.contains(.shift))
    }

    func restoreEdit(redo: Bool) {
        guard isEditable, markedTextRange == nil else { return }
        if redo { editorHistory.redo() }
        else { editorHistory.undo() }
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if isEditable, markedTextRange == nil, presses.count == 1, let key = presses.first?.key {
            let modifiers = key.modifierFlags.intersection([.command, .shift, .control, .alternate])
            let input = key.charactersIgnoringModifiers.lowercased()
            if key.keyCode == .keyboardEscape, modifiers.isEmpty,
               cancelImageResize?() == true || cancelImageTransfer?() == true { return }
            if captionHardBreak, modifiers == .shift, input == "\r" || input == "\n" {
                insertText("\u{2028}")
                return
            }
            if input == "\t", modifiers == [] || modifiers == .shift, let advanceTableCell {
                advanceTableCell(modifiers == .shift)
                return
            }
            if input == "k" && modifiers == .command {
                editAddress?()
                return
            }
            if (input == "z" || key.keyCode == .keyboardZ) && (modifiers == .command || modifiers == [.command, .shift]) {
                restoreEdit(redo: modifiers.contains(.shift))
                return
            }
            if let shortcut = Self.shortcuts.first(where: { $0.key == input && $0.modifiers == modifiers }),
               selectedRange.length > 0 {
                formatSelection?(shortcut.mark)
                return
            }
        }
        super.pressesBegan(presses, with: event)
    }

    override func paste(_ sender: Any?) {
        if isEditable, acceptsImagePaste, pasteboardOffersImages,
           pasteImages?(UIPasteboard.general.itemProviders) == true { return }
        pasting = true
        defer { pasting = false }
        super.paste(sender)
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), isEditable, acceptsImagePaste,
           pasteboardOffersImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    private var pasteboardOffersImages: Bool {
        UIPasteboard.general.hasImages || UIPasteboard.general.types.contains {
            UTType($0)?.conforms(to: .image) == true
        }
    }

    func setImageTransferProgress(at offset: Int?) {
        imageTransferOffset = offset
        if offset != nil {
            imageTransferIndicator.accessibilityLabel = "Загружаем изображения"
            imageTransferIndicator.accessibilityIdentifier = "native-prose-image-transfer"
            imageTransferIndicator.isAccessibilityElement = true
            imageTransferIndicator.isUserInteractionEnabled = false
            if imageTransferIndicator.superview == nil { addSubview(imageTransferIndicator) }
            imageTransferIndicator.startAnimating()
            setNeedsLayout()
            UIAccessibility.post(notification: .announcement, argument: imageTransferIndicator.accessibilityLabel)
        } else {
            imageTransferIndicator.stopAnimating()
            imageTransferIndicator.removeFromSuperview()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if let offset = imageTransferOffset, let caret = position(from: beginningOfDocument, offset: offset) {
            let row = caretRect(for: caret)
            imageTransferIndicator.frame = CGRect(x: max(0, bounds.width - 28), y: max(0, row.midY - 12),
                                                   width: 24, height: 24)
        }
    }

    func revealInsertionCaret() {
        let selection = selectedRange
        DispatchQueue.main.async { [weak self] in
            guard let self, self.window != nil, self.isFirstResponder, self.selectedRange == selection,
                  let position = self.selectedTextRange?.end else { return }
            let rect = self.caretRect(for: position).insetBy(dx: -8, dy: -12)
            var ancestor = self.superview
            while let current = ancestor {
                if let scroll = current as? UIScrollView, scroll.isScrollEnabled {
                    scroll.scrollRectToVisible(self.convert(rect, to: scroll), animated: false)
                }
                ancestor = current.superview
            }
        }
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        guard placeholderLabel.superview == nil else { return }
        placeholderLabel.textColor = UIColor(RollappStyle.muted)
        placeholderLabel.isAccessibilityElement = false
        placeholderLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(placeholderLabel)
        NSLayoutConstraint.activate([
            placeholderLabel.leadingAnchor.constraint(equalTo: frameLayoutGuide.leadingAnchor),
            placeholderLabel.topAnchor.constraint(equalTo: frameLayoutGuide.topAnchor, constant: 3),
            placeholderLabel.trailingAnchor.constraint(lessThanOrEqualTo: frameLayoutGuide.trailingAnchor),
        ])
    }

    func suspendUndoRegistration() {
        guard !nativeUndoSuspended else { return }
        nativeUndoSuspended = true
        inputHistory.disableUndoRegistration()
    }

    func restoreUndoRegistration() {
        guard nativeUndoSuspended else { return }
        nativeUndoSuspended = false
        inputHistory.enableUndoRegistration()
    }
}
