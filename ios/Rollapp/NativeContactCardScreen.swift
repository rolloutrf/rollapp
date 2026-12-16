import SwiftUI
import UniformTypeIdentifiers

struct NativeContactCardScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    private let profileID: String
    private let card: NativeContactCard?
    private let fromSettings: Bool

    @State private var qr: UIImage?
    @State private var qrFailed = false
    @State private var exporting = false
    @State private var document: ContactCardDocument?
    @State private var outputType: UTType = .json
    @State private var exportName: String?
    @State private var signing: SigningIntent?
    @State private var walletRequestActive = false

    private struct SigningIntent: Identifiable {
        let id = UUID()
        var previous: Data? = nil
        var revision: Int? = nil
    }

    private var canSign: Bool {
        if case let .signedIn(account) = store.session { return account.id == profileID }
        return false
    }
    @State private var status: String?
    @State private var error: String?

    init(profile: RollappAccount, fromSettings: Bool = false) {
        self.profileID = profile.id
        self.card = NativeContactCard(name: profile.name, username: profile.username, profileSlug: profile.profileSlug)
        self.fromSettings = fromSettings
    }

    var body: some View {
        GeometryReader { geometry in
            VStack(spacing: 0) {
                header
                cardBody(height: geometry.size.height)
                footer
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationBarBackButtonHidden()
        .toolbar(.hidden, for: .navigationBar)
        .interactiveDismissDisabled(walletRequestActive)
        .task(id: card?.url) { generateQR() }
        .fileExporter(isPresented: $exporting, document: document, contentType: outputType,
                      defaultFilename: exportName) { result in
            document = nil
            if case let .failure(failure) = result, (failure as? CocoaError)?.code != .userCancelled {
                error = failure.localizedDescription
            }
        }
    }

    private func cardBody(height: CGFloat) -> some View {
        ScrollView {
            VStack(spacing: 16) {
                if let card {
                    identity(card, height: height)
                    Text("В vCard и обычном JSON — только имя, username и ссылка на профиль. Заметки и данные входа остаются в Rollapp.")
                        .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    actions(card)
                    if let status {
                        Text(status).font(RollappStyle.font(18))
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if let error {
                        Text(error).font(RollappStyle.font(18)).foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                } else {
                    Text("Профиль ещё не загружен").font(RollappStyle.font(18))
                }
            }
            .frame(maxWidth: 688)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .clipped()
        .accessibilityIdentifier("native-contact-card-scroll")
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(fromSettings ? "Визитка и QR-код" : "Цифровая визитка")
                .font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
            if !fromSettings {
                Text("Сохраните контакт или поделитесь ссылкой на профиль.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            }
        }
        .frame(maxWidth: 688, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity)
    }

    private func identity(_ card: NativeContactCard, height: CGFloat) -> some View {
        VStack(spacing: 8) {
            Text(card.name).font(RollappStyle.font(18, weight: 600))
            Text("@" + card.username).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            if let qr {
                let size = min(256, max(128, height - 256))
                Image(uiImage: qr).resizable().interpolation(.none).scaledToFit()
                    .padding(size / 10)
                    .frame(width: size, height: size)
                    .background(.white, in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityLabel("QR-код профиля \(card.name)")
            } else if qrFailed {
                Button("Повторить QR-код", action: generateQR).buttonStyle(RollappPageActionStyle())
            } else {
                ProgressView().accessibilityLabel("Создаём QR-код")
            }
            if fromSettings {
                NavigationLink {
                    PublicWishlistScreen(address: card.address)
                } label: { addressLabel(card) }
                .buttonStyle(.plain)
            } else {
                Button { dismiss() } label: { addressLabel(card) }
                    .buttonStyle(.plain)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private func addressLabel(_ card: NativeContactCard) -> some View {
        Text(card.displayURL).underline().font(RollappStyle.font(18))
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
    }

    private func actions(_ card: NativeContactCard) -> some View {
        VStack(spacing: 8) {
            Button("Скопировать ссылку") {
                UIPasteboard.general.string = card.url.absoluteString
                status = "Ссылка на профиль скопирована"
                AccessibilityNotification.Announcement("Ссылка на профиль скопирована").post()
            }
            .buttonStyle(RollappPageActionStyle(stretches: true))
            Button("Скачать JSON") { export(.json) }
                .buttonStyle(RollappPageActionStyle(stretches: true))
            if canSign {
                if let signing {
                    NativeContactCardSigner(accountID: profileID, previous: signing.previous, revision: signing.revision,
                        export: { saveDocument($0, type: .json, name: card.filenameBase + ".signed") },
                        close: { self.signing = nil }, onWalletRequest: { walletRequestActive = $0 })
                        .id(signing.id)
                } else {
                    Button("Подпись TON Testnet") { signing = SigningIntent() }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                }
            }
            NativeSignedContactCardVerifier(updateURL: canSign ? card.url.absoluteString : nil,
                                            onUpdate: { bundle, revision in
                signing = SigningIntent(previous: bundle, revision: revision)
            })
            .disabled(walletRequestActive)
        }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: !walletRequestActive) }
                .buttonStyle(.plain)
                .accessibilityLabel(fromSettings ? "Назад" : "Закрыть визитку")
                .disabled(walletRequestActive)
            if let card {
                ShareLink(item: card.url, subject: Text("Визитка \(card.name)")) {
                    ViewThatFits(in: .horizontal) {
                        Text("Поделиться ссылкой").fixedSize(horizontal: true, vertical: false)
                        Text("Поделиться").lineLimit(1)
                    }
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityLabel("Поделиться ссылкой")
                .disabled(walletRequestActive)
                Menu {
                    Button("Сохранить контакт") { export(.vCard) }
                } label: {
                    RollappControl(symbol: "ellipsis", glass: !walletRequestActive)
                }
                .accessibilityLabel("Ещё действия с визиткой")
                .disabled(walletRequestActive)
            }
        }
        .frame(maxWidth: 688)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
    }

    private func generateQR() {
        qr = card.flatMap { RollappQRCode.image(for: $0.url.absoluteString, correctionLevel: "M") }
        qrFailed = qr == nil
    }

    private func export(_ format: NativeContactCard.Format) {
        guard let card else { return }
        error = nil
        do {
            saveDocument(try card.data(for: format), type: format == .json ? .json : .vCard, name: card.filenameBase)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveDocument(_ data: Data, type: UTType, name: String) {
        outputType = type
        exportName = name
        document = ContactCardDocument(data: data)
        exporting = true
    }
}

private struct ContactCardDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json, .vCard] }
    let data: Data

    init(data: Data) { self.data = data }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.data = data
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}
