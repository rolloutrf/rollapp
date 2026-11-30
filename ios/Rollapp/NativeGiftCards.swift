import SwiftUI

extension RollappAccount {
    var giftIssuer: NativeGiftIssuer { .init(id: id, name: name, username: username, profileSlug: profileSlug) }
}

private struct NativeGiftCertificate: View {
    let issuer: NativeGiftIssuer
    var card: NativeGiftCard? = nil
    var opens = false

    private let ink = Color(red: 1, green: 0.96, blue: 0.91)
    private let muted = Color(red: 0.91, green: 0.78, blue: 0.68)

    var body: some View {
        GeometryReader { geometry in
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    RollappGlyph(symbol: "gift")
                    Text("Подарочный сертификат").font(RollappStyle.font(13))
                    Spacer(minLength: 0)
                    if opens { RollappGlyph(symbol: "arrow.up.right") }
                }
                .foregroundStyle(muted)
                Text(issuer.name).font(RollappStyle.font(20, weight: 600)).lineLimit(2)
                    .frame(maxHeight: .infinity, alignment: .center)
                HStack(alignment: .bottom, spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(card == nil ? "Предпросмотр" : "Остаток")
                            .font(RollappStyle.font(13)).foregroundStyle(muted)
                        if let card {
                            Text(card.value).font(RollappStyle.font(24, weight: 600)).monospacedDigit()
                                .minimumScaleFactor(0.65).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    if let card { Text("··· " + card.reference).font(RollappStyle.font(13)).foregroundStyle(muted).monospacedDigit() }
                }
            }
            .padding(min(24, max(16, geometry.size.width * 0.04)))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
        .aspectRatio(1.7, contentMode: .fit)
        .frame(maxWidth: 416)
        .foregroundStyle(ink)
        .background {
            RoundedRectangle(cornerRadius: 16)
                .fill(LinearGradient(colors: [Color(red: 0.16, green: 0.13, blue: 0.12),
                    Color(red: 0.10, green: 0.09, blue: 0.11), Color(red: 0.22, green: 0.16, blue: 0.13)],
                    startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay {
                    RadialGradient(colors: [Color(red: 0.40, green: 0.27, blue: 0.22), .clear],
                                   center: .topTrailing, startRadius: 0, endRadius: 290)
                }
                .overlay {
                    Canvas { context, size in
                        for radius in stride(from: CGFloat(18), through: size.width * 1.4, by: 15) {
                            let ring = CGRect(x: size.width * 1.11 - radius, y: size.height * 0.35 - radius * 0.62,
                                              width: radius * 2, height: radius * 1.24)
                            context.stroke(Path(ellipseIn: ring), with: .color(muted.opacity(0.25)), lineWidth: 1)
                        }
                    }
                    .mask(LinearGradient(stops: [.init(color: .clear, location: 0.46), .init(color: .white, location: 1)],
                                         startPoint: .leading, endPoint: .trailing))
                    .opacity(0.55)
                }
        }
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color(red: 0.57, green: 0.51, blue: 0.45)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(card.map { "Сертификат \(issuer.name), номер заканчивается на \($0.reference)" } ?? "Предпросмотр сертификата · \(issuer.name)")
        .accessibilityValue(card.map { "Остаток \($0.value)" } ?? "")
    }
}

enum NativeGiftCardRoute: Identifiable {
    case storefront(NativeGiftIssuer)
    case card(NativeGiftCard)
    case operation(NativeGiftIntent)

    var id: String {
        switch self {
        case let .storefront(issuer): "issuer/" + issuer.id
        case let .card(card): "card/" + card.id
        case let .operation(intent): "operation/" + intent.id.uuidString
        }
    }

    var issuer: NativeGiftIssuer {
        switch self {
        case let .storefront(issuer): issuer
        case let .card(card): card.business
        case let .operation(intent): intent.issuer
        }
    }

    var initialCardID: String? {
        if case let .card(card) = self { return card.id }
        return nil
    }

    var recoveryOnly: Bool {
        if case .operation = self { return true }
        return false
    }
}

struct NativeBusinessGiftCertificates: View {
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Сертификаты").font(RollappStyle.font(30, weight: 600)).accessibilityAddTraits(.isHeader)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { description.frame(minWidth: 280); action }
                VStack(alignment: .leading, spacing: 16) { description; action }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
        }
    }

    private var description: some View {
        HStack(alignment: .top, spacing: 12) {
            RollappGlyph(symbol: "gift").frame(width: RollappStyle.control, height: RollappStyle.control)
                .background(RollappStyle.secondary, in: Circle()).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text("Подарочная карта").font(RollappStyle.font(18, weight: 600))
                Text("Выберите номинал в роллах и отправьте карту пользователю Rollapp. Картой можно оплатить покупки у этого бренда.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var action: some View {
        Button("Выпустить и подарить", action: open)
            .buttonStyle(RollappPageActionStyle()).accessibilityIdentifier("native-gift-storefront-open")
    }
}

struct NativeProfileGiftCards: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let accountID: String

    @State private var cards: [NativeGiftCard] = []
    @State private var operations: [NativeGiftIntent] = []
    @State private var loading = true
    @State private var error: String?
    @State private var storageError: String?
    @State private var route: NativeGiftCardRoute?
    @State private var shop: NativeGiftIssuer?
    @State private var nextShop: NativeGiftIssuer?
    @State private var opener: String?
    @State private var revision = 0
    @State private var readID = UUID()
    @AccessibilityFocusState private var focus: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("Подарочные карты").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($focus, equals: "heading")
                ForEach(operations) { intent in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(intent.issuer.name + " · " + intent.description).font(RollappStyle.font(18))
                        Button("Проверить операцию") { open(.operation(intent)) }
                            .buttonStyle(RollappPageActionStyle()).accessibilityLabel("Проверить операцию · " + intent.description)
                            .accessibilityIdentifier("native-gift-pending-operation")
                            .accessibilityFocused($focus, equals: NativeGiftCardRoute.operation(intent).id)
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                }
                if let storageError { Text(storageError).foregroundStyle(.red) }
                if loading { ProgressView("Загружаем карты…") }
                if let error {
                    Text(error).foregroundStyle(.red)
                    Button("Повторить") { revision += 1 }.buttonStyle(RollappPageActionStyle())
                } else if !loading && cards.isEmpty {
                    Text("Полученные и выпущенные карты появятся здесь.").foregroundStyle(RollappStyle.muted)
                }
                ForEach(cards) { card in
                    Button { open(.card(card)) } label: { NativeGiftCertificate(issuer: card.business, card: card, opens: true) }
                        .buttonStyle(.plain).accessibilityHint("Открывает сертификат")
                        .accessibilityIdentifier("native-gift-certificate-" + card.reference)
                        .accessibilityFocused($focus, equals: NativeGiftCardRoute.card(card).id)
                }
            }
            .frame(maxWidth: 416, alignment: .leading).padding(16).frame(maxWidth: .infinity)
        }
        .font(RollappStyle.font(18))
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.background.ignoresSafeArea())
        .rollappTransparentScrollEdge(.vertical)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .refreshable { await refresh() }
        .task(id: revision) { await refresh() }
        .onChange(of: scenePhase) { _, phase in if phase == .active && route == nil { revision += 1 } }
        .fullScreenCover(item: $route, onDismiss: returnToList) { route in
            NativeGiftCardManager(accountID: accountID, route: route) { issuer in
                nextShop = issuer
                self.route = nil
            }
        }
        .fullScreenCover(item: $shop, onDismiss: { focus = opener ?? "heading" }) { issuer in
            if let address = issuer.address {
                NavigationStack { PublicWishlistScreen(address: address, close: { shop = nil }) }
            }
        }
    }

    private func open(_ target: NativeGiftCardRoute) { opener = target.id; route = target }

    private func returnToList() {
        if let nextShop {
            shop = nextShop
            self.nextShop = nil
        }
        Task {
            await refresh()
            guard route == nil, shop == nil else { return }
            let existing = cards.map { NativeGiftCardRoute.card($0).id } + operations.map { NativeGiftCardRoute.operation($0).id }
            focus = opener.flatMap { existing.contains($0) ? $0 : nil } ?? "heading"
        }
    }

    private func refresh() async {
        let read = UUID()
        readID = read
        do {
            operations = try NativeGiftIntentJournal.list(accountID: accountID)
            storageError = nil
        } catch { storageError = "Не удалось прочитать ожидающие операции." }
        do {
            let result = try await NativeGiftCard.list(store: store, accountID: accountID)
            guard readID == read, !Task.isCancelled else { return }
            cards = result
            error = nil
        } catch is CancellationError { return }
        catch {
            guard readID == read, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
        loading = false
    }
}

struct NativeGiftCardManager: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let route: NativeGiftCardRoute
    var openShop: ((NativeGiftIssuer) -> Void)? = nil

    private enum Step { case card, topup, toppedUp, recipient, confirm }
    private enum Field: Hashable { case amount, recipient }
    private struct Gift {
        let recipient: NativeGiftRecipient
        let cardID: String
        let balance: UInt64
    }
    @StateObject private var recovery = NativeGiftOperationState()
    @State private var cards: [NativeGiftCard] = []
    @State private var selectedID: String?
    @State private var cardsLoading = true
    @State private var cardsError: String?
    @State private var cardsRevision = 0
    @State private var wallet: NativeRollAmount?
    @State private var walletLoading = true
    @State private var walletError: String?
    @State private var walletRevision = 0
    @State private var amount = ""
    @State private var query = ""
    @State private var people: [NativeGiftRecipient] = []
    @State private var searching = false
    @State private var searchError: String?
    @State private var gift: Gift?
    @State private var step = Step.card
    @State private var giftBack = Step.card
    @State private var sent: NativeGiftIntent?
    @State private var message: String?
    @State private var restored = false
    @FocusState private var field: Field?

    private var issuer: NativeGiftIssuer { route.issuer }
    private var specific: Bool { route.initialCardID != nil }
    private var selected: NativeGiftCard? {
        cards.first { $0.id == (specific ? route.initialCardID : selectedID) }
    }
    private var cardsReady: Bool { !cardsLoading && cardsError == nil }
    private var walletReady: Bool { !walletLoading && walletError == nil && wallet != nil }
    private var locked: Bool {
        !restored || recovery.busy || recovery.pending != nil || recovery.storageError != nil || store.isSaving || store.isRefreshing
    }
    private var normalizedQuery: String {
        let input = query.trimmed
        return input.hasPrefix("@") ? String(input.dropFirst()) : input
    }
    private var personQuery: String? {
        guard !route.recoveryOnly, sent == nil, recovery.pending == nil, gift == nil,
              !specific || step == .recipient, (2...80).contains(normalizedQuery.count) else { return nil }
        return normalizedQuery
    }
    private var topupAmount: UInt64? {
        guard cardsReady, walletReady, let selected, let balance = wallet?.value,
              let value = NativeWishFundraiser.amount(amount), value <= balance,
              value <= NativeGiftCard.maximumBalance - selected.balance else { return nil }
        return value
    }
    private var canSend: Bool {
        guard !locked, cardsReady, let selected, let gift else { return false }
        return selected.id == gift.cardID && selected.balance > 0 && selected.balance == gift.balance
    }

    private var title: String {
        if route.recoveryOnly { return "Операция с подарочной картой" }
        return switch step {
        case .card: "Подарочная карта"
        case .topup: "Пополнение карты"
        case .toppedUp: "Карта пополнена"
        case .recipient: "Подарить карту"
        case .confirm: "Подтвердите подарок"
        }
    }

    var body: some View {
        ScrollViewReader { scroll in
            NativeCollectionFormSurface(title: title, subtitle: route.recoveryOnly ? issuer.name : nil,
                                        busy: recovery.busy, closeLabel: "Закрыть подарочную карту",
                                        close: { dismiss() }, identifierPrefix: "native-gift",
                                        backStep: step == .card || recovery.pending != nil || sent != nil ? nil : back) {
                VStack(alignment: .leading, spacing: 16) { content }.id("gift-step")
            } actions: { _ in
                footer
            }
            .onChange(of: step) { _, _ in field = nil; scroll.scrollTo("gift-step", anchor: .top) }
            .onChange(of: sent?.id) { _, _ in scroll.scrollTo("gift-step", anchor: .top) }
        }
        .task {
            recovery.restore(accountID: accountID, issuerID: issuer.id)
            restored = true
        }
        .task(id: cardsRevision) { if !route.recoveryOnly { await loadCards() } }
        .task(id: walletRevision) { if !route.recoveryOnly { await loadWallet() } }
        .task(id: personQuery) { await search(personQuery) }
    }

    @ViewBuilder private var content: some View {
        if let sent {
            VStack(spacing: 12) {
                RollappGlyph(symbol: "checkmark", size: 26)
                    .frame(width: RollappStyle.control, height: RollappStyle.control)
                    .background(.green.opacity(0.18), in: Circle()).foregroundStyle(.green)
                Text("Карта отправлена").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-gift-sent")
                if let recipient = sent.recipient { Text("Получатель · \(recipient.name)") }
                Text(sent.value).font(RollappStyle.font(30, weight: 600)).monospacedDigit()
                Text(issuer.name).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity).multilineTextAlignment(.center)
        } else {
            if !specific && !route.recoveryOnly {
                certificate(cardsReady ? selected : nil)
                if cardsReady && cards.isEmpty && message == nil {
                    Text("Выпустите карту, пополните её со своего баланса и отправьте человеку в Rollapp.")
                        .multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }
            }
            if !route.recoveryOnly && cardsLoading { ProgressView("Загружаем карты…") }
            if let error = recovery.error { errorText(error) }
            if let message { Text(message) }
            if let error = recovery.storageError {
                errorText(error)
                action("Обновить сохранённый запрос", id: "storage-retry") {
                    recovery.restore(accountID: accountID, issuerID: issuer.id)
                }
            }
            if let pending = recovery.pending { pendingPanel(pending) }
            if route.recoveryOnly {
                if recovery.pending == nil && message == nil && recovery.error == nil && recovery.storageError == nil {
                    Text("Сохранённый запрос уже закрыт.")
                }
            } else {
                cardsContent
            }
        }
    }

    private func pendingPanel(_ pending: NativeGiftIntent) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Ожидает проверки · " + pending.description).font(RollappStyle.font(18, weight: 600))
                .accessibilityIdentifier("native-gift-pending")
            if recovery.check == .missing {
                Text("Операция пока не записана.")
                action("Повторить операцию", id: "repeat", disabled: recovery.busy || store.isSaving || store.isRefreshing) {
                    Task { await handle(recovery.submit(pending, isRetry: true, using: store)) }
                }
            }
            if recovery.check == .conflict {
                Text("По этому номеру записано другое действие. Сверьте список карт и историю.")
                action("Закрыть запрос", id: "close-request", disabled: recovery.busy) {
                    if recovery.closeConflict(using: store) {
                        message = "Запрос закрыт. Сверьте список карт и историю."
                        reloadData()
                    }
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
    }

    @ViewBuilder private var cardsContent: some View {
        if let cardsError {
            errorText(cardsError)
            action("Повторить загрузку", id: "cards-retry", disabled: recovery.busy) { cardsRevision += 1 }
        }
        if cardsReady && selected == nil && (specific || selectedID != nil) && recovery.pending == nil {
            Text(specific ? "Этот сертификат больше недоступен. Вернитесь к списку карт."
                 : "Выбранная карта больше недоступна. Можно выбрать другую карту или выпустить новую.")
        }
        if !specific && (cards.count > 1 || (selected == nil && !cards.isEmpty)) {
            ForEach(cards) { card in
                Button("Карта · \(card.reference) · \(card.value)") { chooseCard(card) }
                    .buttonStyle(RollappPageActionStyle(filled: card.id == selectedID, stretches: true))
                    .disabled(locked || !cardsReady).accessibilityAddTraits(card.id == selectedID ? .isSelected : [])
                    .accessibilityIdentifier("native-gift-select-" + card.reference)
            }
        }
        if let selected, cardsReady, recovery.pending == nil {
            if specific {
                switch step {
                case .card:
                    certificate(selected)
                    VStack(spacing: 8) {
                        Text("Действует только в этом магазине. При оплате роллами выберите подарочную карту.")
                            .multilineTextAlignment(.center)
                        if issuer.address != nil, let openShop {
                            action("Перейти в магазин", id: "shop") { openShop(issuer) }
                        }
                    }
                    .frame(maxWidth: 416).frame(maxWidth: .infinity)
                case .topup:
                    topupForm
                case .toppedUp:
                    Text("Теперь на карте").foregroundStyle(RollappStyle.muted)
                    Text(selected.value).font(RollappStyle.font(30, weight: 600)).monospacedDigit()
                case .recipient:
                    Text("На карте · " + selected.value)
                    recipientForm(selected)
                case .confirm:
                    if let gift { confirmation(gift) }
                }
            } else {
                topupForm
                if selected.balance == 0 { Text("Пополните карту, чтобы подарить её.").foregroundStyle(RollappStyle.muted) }
                action("Пополнить", id: "inline-topup", disabled: locked || topupAmount == nil, perform: topup)
                recipientForm(selected)
                if let gift { confirmation(gift) }
                action("Выпустить ещё карту", id: "issue-another", disabled: locked, perform: issue)
            }
        }
    }

    private func certificate(_ card: NativeGiftCard?) -> some View {
        NativeGiftCertificate(issuer: issuer, card: card)
            .frame(maxWidth: .infinity).accessibilityIdentifier("native-gift-certificate-face")
    }

    private var topupForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let walletError {
                errorText(walletError)
                action("Повторить загрузку кошелька", id: "wallet-retry", disabled: locked) { walletRevision += 1 }
            } else {
                Text("Ваш баланс · " + (walletReady ? wallet?.text ?? "" : "загружается…"))
            }
            Text("Сколько роллов добавить").font(RollappStyle.font(16, weight: 600))
            TextField("Сколько роллов добавить", text: $amount)
                .keyboardType(.numberPad).rollappWishInput().disabled(locked || !walletReady)
                .focused($field, equals: .amount)
                .accessibilityIdentifier("native-gift-amount")
            Text(amountHint).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private var amountHint: String {
        guard !amount.isEmpty else { return "Роллы спишутся с вашего баланса." }
        guard let value = NativeWishFundraiser.amount(amount) else { return "Введите положительное целое количество роллов." }
        if let wallet, value > wallet.value { return "На вашем балансе недостаточно роллов." }
        if let selected, value > NativeGiftCard.maximumBalance - selected.balance {
            return "На карте можно хранить не больше 1 000 000 000 роллов."
        }
        return "Роллы спишутся с вашего баланса."
    }

    private func recipientForm(_ selected: NativeGiftCard) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Кому подарить").font(RollappStyle.font(16, weight: 600))
            TextField("Имя или @username", text: $query)
                .autocorrectionDisabled().textInputAutocapitalization(.never).rollappWishInput().disabled(locked)
                .focused($field, equals: .recipient)
                .accessibilityIdentifier("native-gift-recipient-query")
                .onChange(of: query) { _, _ in gift = nil; people = [] }
            Text("Сертификат и весь остаток перейдут получателю в Rollapp.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if searching { ProgressView("Ищем получателя…") }
            if let searchError { errorText(searchError) }
            if !searching && searchError == nil && personQuery != nil && people.isEmpty {
                Text("Никого не нашли. Проверьте имя или username.")
            }
            ForEach(people) { person in
                action(person.name + " · @" + person.username, id: "recipient-" + person.id, disabled: locked) {
                    gift = .init(recipient: person, cardID: selected.id, balance: selected.balance)
                    if specific { step = .confirm }
                }
            }
        }
    }

    private func confirmation(_ gift: Gift) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Получатель").foregroundStyle(RollappStyle.muted)
            Text(gift.recipient.name).font(RollappStyle.font(20, weight: 600))
            Text("@" + gift.recipient.username).foregroundStyle(RollappStyle.muted)
            Text("Сумма подарка").foregroundStyle(RollappStyle.muted).padding(.top, 8)
            Text(NativeRollAmount(gift.balance).text).font(RollappStyle.font(30, weight: 600)).monospacedDigit()
                .accessibilityIdentifier("native-gift-confirm-balance")
        }
    }

    @ViewBuilder private var footer: some View {
        if sent != nil || route.recoveryOnly && recovery.pending == nil && message != nil {
            action("Готово", id: "done", filled: true) { dismiss() }
        } else if recovery.pending != nil {
            action(recovery.busy ? (recovery.checking ? "Проверяем…" : "Выполняем…") : "Проверить результат",
                   id: "verify", filled: true, disabled: recovery.busy || recovery.storageError != nil) {
                Task { await handle(recovery.verify(using: store)) }
            }
        } else if !route.recoveryOnly && specific, let card = selected, cardsReady {
            switch step {
            case .card:
                action("Пополнить", id: "topup-open", filled: true, disabled: locked) { step = .topup }
                action("Подарить", id: "send-open", disabled: locked || card.balance == 0, perform: beginGift)
            case .topup:
                action("Пополнить", id: "topup", filled: true, disabled: locked || topupAmount == nil, perform: topup)
            case .toppedUp:
                action("К карте", id: "card") { step = .card }
                action("Подарить", id: "send-open", filled: true, disabled: locked || card.balance == 0, perform: beginGift)
            case .recipient:
                EmptyView()
            case .confirm:
                action("Отправить", id: "send", filled: true, disabled: !canSend, perform: send)
            }
        } else if !route.recoveryOnly && !specific {
            if selected != nil {
                action("Подарить карту", id: "send", filled: true, disabled: !canSend, perform: send)
            } else {
                action("Выпустить карту", id: "issue", filled: true, disabled: locked || !cardsReady, perform: issue)
            }
        }
    }

    private func action(_ title: String, id: String, filled: Bool = false, disabled: Bool = false,
                        perform: @escaping () -> Void) -> some View {
        Button(title, action: perform).buttonStyle(RollappPageActionStyle(filled: filled, stretches: true))
            .accessibilityIdentifier("native-gift-" + id).disabled(disabled)
    }

    private func errorText(_ message: String) -> some View {
        Text(message).font(RollappStyle.font(16)).foregroundStyle(.red)
    }

    private func beginGift() {
        giftBack = step
        step = .recipient
    }

    private func back() {
        switch step {
        case .confirm: gift = nil; step = .recipient
        case .recipient: step = giftBack
        default: step = .card
        }
    }

    private func chooseCard(_ card: NativeGiftCard) {
        guard !locked, card.id != selectedID else { return }
        selectedID = card.id
        resetDraft()
        recovery.clearNotice()
        message = nil
    }

    private func resetDraft() { amount = ""; query = ""; gift = nil; people = [] }

    private func issue() {
        guard !locked, !specific, cardsReady else { return }
        submit(.init(accountID: accountID, issuer: issuer, kind: .issue, id: UUID()))
    }

    private func topup() {
        guard !locked, let selected, let topupAmount else { return }
        submit(.init(accountID: accountID, issuer: issuer, kind: .topup, cardID: selected.id, amount: topupAmount, id: UUID()))
    }

    private func send() {
        guard canSend, let gift else { return }
        submit(.init(accountID: accountID, issuer: issuer, kind: .send, cardID: gift.cardID, amount: gift.balance,
                     recipient: gift.recipient, id: UUID()))
    }

    private func submit(_ intent: NativeGiftIntent) {
        field = nil
        message = nil
        Task { await handle(recovery.submit(intent, using: store)) }
    }

    private func handle(_ result: NativeGiftOperationState.Result?) async {
        switch result {
        case let .completed(completion):
            let intent = completion.intent
            if !specific { selectedID = intent.kind == .send ? nil : completion.cardID }
            resetDraft()
            switch intent.kind {
            case .issue: message = "Карта выпущена. Теперь её можно пополнить."
            case .topup:
                if specific && intent.cardID == route.initialCardID { step = .toppedUp }
                else { message = "Карта пополнена на " + intent.value }
            case .send: sent = intent
            }
            reloadData()
        case .rejected:
            if step == .confirm { step = .recipient }
            gift = nil
            reloadData()
        case nil: break
        }
    }

    private func reloadData() {
        guard !route.recoveryOnly else { return }
        cardsLoading = true
        walletLoading = true
        cardsRevision += 1
        walletRevision += 1
    }

    private func loadCards() async {
        cardsLoading = true
        cardsError = nil
        do {
            let loaded = try await NativeGiftCard.list(store: store, accountID: accountID)
            try Task.checkCancellation()
            cards = loaded.filter { $0.business.id == issuer.id }
            if !specific && selectedID == nil { selectedID = cards.first?.id }
        } catch is CancellationError { return }
        catch {
            guard !Task.isCancelled else { return }
            cardsError = error.localizedDescription
        }
        cardsLoading = false
    }

    private func loadWallet() async {
        struct Response: Decodable { let balance: NativeRollAmount }
        walletLoading = true
        walletError = nil
        do {
            let data = try await store.nativeData(path: "/api/rolls", expectedAccountID: accountID)
            try Task.checkCancellation()
            wallet = try JSONDecoder().decode(Response.self, from: data).balance
        } catch is CancellationError { return }
        catch {
            guard !Task.isCancelled else { return }
            wallet = nil
            walletError = error.localizedDescription
        }
        walletLoading = false
    }

    private func search(_ query: String?) async {
        struct Response: Decodable { let people: [NativeGiftRecipient] }
        people = []
        searchError = nil
        searching = query != nil
        guard let query else { return }
        do {
            try await Task.sleep(for: .milliseconds(250))
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
            guard let encoded = query.addingPercentEncoding(withAllowedCharacters: allowed) else {
                throw RollappAPIError.invalidResponse
            }
            let data = try await store.nativeData(path: "/api/rolls/recipients?q=" + encoded, expectedAccountID: accountID)
            try Task.checkCancellation()
            guard personQuery == query else { return }
            people = try JSONDecoder().decode(Response.self, from: data).people.filter { $0.id != accountID }
        } catch is CancellationError { return }
        catch { if personQuery == query { searchError = error.localizedDescription } }
        if personQuery == query { searching = false }
    }
}
