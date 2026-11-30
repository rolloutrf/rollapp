import SwiftUI
import UniformTypeIdentifiers

struct NativeRollReceiptScreen: View {
    enum Source { case wallet, order }
    private enum ReceiptState { case loading, ready(NativeRollReceipt), failed(String) }

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let route: NativeReceiptRoute
    let source: Source
    let accountID: String

    @State private var state = ReceiptState.loading
    @State private var revision = 0
    @State private var exporting = false
    @State private var exportError: String?

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 || source == .order {
                RollappMessagePanel { width in content(width: width, panel: true) }
            } else {
                content(width: geometry.size.width, panel: false)
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .preferredColorScheme(.dark)
        .foregroundStyle(RollappStyle.foreground)
        .task(id: revision) { await load() }
        .fileExporter(isPresented: $exporting, document: receipt.map { ReceiptText(text: $0.exportText) },
                      contentType: .plainText, defaultFilename: receipt?.exportFilename) { result in
            if case let .failure(error) = result { exportError = error.localizedDescription }
        }
        .rollappError($exportError)
    }

    private var receipt: NativeRollReceipt? {
        if case let .ready(receipt) = state { return receipt }
        return nil
    }

    private func content(width: CGFloat, panel: Bool) -> some View {
        let inset = RollappStyle.inset(width)
        return VStack(spacing: 0) {
            HStack(spacing: RollappStyle.gap) {
                if panel { back }
                Text(NativeRollReceipt.title)
                    .font(RollappStyle.font(24, weight: 650))
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
            }
            .padding(inset)

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch state {
                    case .loading:
                        ProgressView("Загружаем квитанцию…").frame(maxWidth: .infinity, alignment: .leading)
                    case let .failed(message):
                        Text(message).font(RollappStyle.font(18))
                        Button("Повторить") { revision += 1 }
                            .buttonStyle(RollappPageActionStyle())
                    case let .ready(receipt):
                        Text(receipt.amount.text)
                            .font(RollappStyle.font(36, weight: 650)).monospacedDigit()
                            .accessibilityIdentifier("roll-receipt-amount")
                            .padding(.bottom, RollappStyle.gap)
                        ForEach(receipt.fields) { field in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(field.label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                Text(field.value).font(RollappStyle.font(18)).textSelection(.enabled)
                            }
                        }
                    }
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(.horizontal, inset)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()

            HStack(spacing: RollappStyle.gap) {
                if !panel { back }
                Button(panel ? "Скачать квитанцию" : "Скачать") { exporting = true }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .accessibilityLabel("Скачать квитанцию")
                    .disabled(receipt == nil)
            }
            .padding(inset)
        }
    }

    private var back: some View {
        Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: true) }
            .buttonStyle(.plain)
            .accessibilityLabel("Назад")
            .keyboardShortcut(.cancelAction)
    }

    private func load() async {
        state = .loading
        do {
            guard let path = route.path else { throw RollappAPIError.invalidResponse }
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let receipt = try JSONDecoder().decode(NativeRollReceipt.Response.self, from: data).receipt
            try Task.checkCancellation()
            guard receipt.matches(route) else { throw RollappAPIError.invalidResponse }
            state = .ready(receipt)
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { state = .failed(error.localizedDescription) }
        }
    }
}

private struct ReceiptText: FileDocument {
    static let readableContentTypes: [UTType] = [.plainText]
    let text: String

    init(text: String) { self.text = text }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents, let text = String(data: data, encoding: .utf8) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        self.text = text
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}
