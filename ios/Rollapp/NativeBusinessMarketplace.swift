import SwiftUI

struct NativeBusinessMarketplace: View {
    @EnvironmentObject private var store: RollappStore
    let business: RollappAccount
    let accountID: String
    let width: CGFloat
    let revision: Int
    let openBusiness: () -> Void

    private struct Offers: Decodable {
        let items: [NativeBusinessMarketItem]
        let protectedCheckout: Bool?
    }

    private enum Opener: Hashable { case pending, item(String), result }

    @StateObject private var checkout = NativeBusinessPurchaseState()
    @State private var offers: Result<Offers, Error>?
    @State private var refresh = 0
    @State private var reviewed: NativeBusinessMarketItem?
    @State private var sending: BusinessOfferItem?
    @State private var sent: Set<String> = []
    @State private var orders = false
    @State private var result: NativeBusinessPurchaseState.Result?
    @State private var adjustment: String?
    @State private var opener: Opener?
    @AccessibilityFocusState private var focus: Opener?

    private var hideEmpty: Bool { business.businessCategory == "seller" }
    private var isOwner: Bool { business.id == accountID }
    private var snapshot: Offers? { try? offers?.get() }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let pending = checkout.pending {
                pendingNotice(pending)
            }
            if let adjustment {
                Text(adjustment).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-business-purchase-price-notice")
            }
            if let error = checkout.storageError, reviewed == nil {
                SocialLoadError(title: "Не удалось открыть покупки", error: RollappAPIError.response(0, error)) {
                    checkout.restore(accountID: accountID, businessID: business.id)
                }
            }
            if let result { purchaseResult(result) }
            switch offers {
            case let .success(value):
                if !value.items.isEmpty {
                    LazyVGrid(columns: RollappStyle.wishColumns(width), alignment: .leading, spacing: width <= 640 ? 32 : 48) {
                        ForEach(value.items) { item in card(item) }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Предложения бизнеса")
                } else if !hideEmpty {
                    RollappEmptyState(symbol: "shippingbox", title: "В магазине пока пусто",
                        message: "Здесь появятся предложения подтверждённых бизнес-аккаунтов.")
                        .frame(maxWidth: .infinity)
                }
            case let .failure(error):
                SocialLoadError(title: "Не удалось загрузить предложения бизнеса", error: error) { refresh += 1 }
            case nil:
                ProgressView("Загружаем предложения…").frame(maxWidth: .infinity, minHeight: 64)
            }
        }
        .task(id: [revision, refresh]) {
            checkout.restore(accountID: accountID, businessID: business.id)
            await loadOffers()
        }
        .fullScreenCover(item: $reviewed, onDismiss: restoreFocus) { item in
            NativeBusinessCheckout(checkout: checkout, item: item, accountID: accountID,
                                   protectedCheckout: snapshot?.protectedCheckout == true) { outcome in
                self.result = outcome
                adjustment = nil
                reviewed = nil
            } priceChanged: { message in
                adjustment = message
                reviewed = nil
                refresh += 1
            } closed: {
                reviewed = nil
            }
        }
        .sheet(item: $sending) { item in
            NativeBusinessOfferSendForm(item: item, accountID: accountID) { sent.insert(item.id) }
        }
        .fullScreenCover(isPresented: $orders) { NativeOrdersScreen() }
    }

    private func card(_ item: NativeBusinessMarketItem) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            RollappSnippet(title: item.title, price: item.price.map { NativeRollAmount($0).text },
                cover: RollappURL.link(item.imageUrl), space: nil, width: width,
                coverBadge: item.itemType == "product" ? "Товар" : "Услуга", open: nil) { EmptyView() }
            Button(action: openBusiness) {
                HStack(spacing: 8) {
                    AvatarImage(name: item.business.name, avatarURL: item.business.avatarUrl, size: 36).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.business.name).font(RollappStyle.font(16, weight: 600)).lineLimit(1)
                        Text("@" + item.business.username).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Открыть бизнес-профиль " + item.business.name)
            if let category = item.category?.nonempty {
                Text(category.uppercased()).font(RollappStyle.font(13, weight: 600)).tracking(1)
                    .foregroundStyle(RollappStyle.muted)
            }
            if let content = item.description?.nonempty { Text(content).font(RollappStyle.font(18)).fixedSize(horizontal: false, vertical: true) }
            Button("Купить") {
                checkout.resetNotice()
                result = nil
                adjustment = nil
                opener = .item(item.id)
                reviewed = item
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .disabled(isOwner || checkout.pending != nil || checkout.storageError != nil || checkout.busy || item.price == nil)
            .accessibilityLabel("Купить «\(item.title)»")
            .accessibilityIdentifier("native-business-buy-" + item.id)
            .accessibilityFocused($focus, equals: .item(item.id))
            if isOwner {
                if sent.contains(item.id) {
                    Text("Предложение отправлено. Получатель увидит его в разделе «Предложения».")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                Button(sent.contains(item.id) ? "Новый оффер" : "Рекомендовать с оффером") {
                    sending = .init(id: item.id, title: item.title, priceRolls: item.price.map(Int.init), itemType: item.itemType)
                }
                .buttonStyle(RollappPageActionStyle(stretches: true))
            }
        }
    }

    private func pendingNotice(_ pending: NativeBusinessPurchaseIntent) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Остался платёж с неизвестным результатом. Проверьте исходный заказ в журнале.")
                .font(RollappStyle.font(18))
            Text(pending.item.title + " · " + NativeRollAmount(pending.expectedPrice).text)
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Button("Проверить оплату") {
                checkout.resetNotice()
                opener = .pending
                reviewed = pending.item
            }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityIdentifier("native-business-purchase-pending")
            .accessibilityFocused($focus, equals: .pending)
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
    }

    private func purchaseResult(_ value: NativeBusinessPurchaseState.Result) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(value.title, systemImage: "checkmark.circle.fill")
                .font(RollappStyle.font(18, weight: 600)).foregroundStyle(.green)
                .accessibilityIdentifier("native-business-purchase-result")
                .accessibilityFocused($focus, equals: .result)
            Text(value.intent.item.title + " · " + NativeRollAmount(value.intent.expectedPrice).text)
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Button("Заказы") { orders = true }
                .buttonStyle(RollappPageActionStyle()).accessibilityIdentifier("native-business-purchase-orders")
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
    }

    private func restoreFocus() {
        if result != nil { focus = .result }
        else if checkout.pending != nil { focus = .pending }
        else if case .item = opener { focus = opener }
        opener = nil
    }

    private func loadOffers() async {
        offers = nil
        do {
            guard NativeSharedWishlistRoute.isSegment(business.username) else { throw RollappAPIError.invalidResponse }
            let data = try await store.nativeData(path: "/api/business-profiles/" + business.username + "/offers",
                                                  expectedAccountID: accountID)
            try Task.checkCancellation()
            let response = try JSONDecoder().decode(Offers.self, from: data)
            var known = Set<String>()
            guard response.items.allSatisfy({ $0.business.id == business.id && $0.kind == "store" && known.insert($0.id).inserted }) else {
                throw RollappAPIError.invalidResponse
            }
            offers = .success(response)
        } catch where !Task.isCancelled && !(error is CancellationError) {
            offers = .failure(error)
        } catch {}
    }
}

private struct NativeBusinessCheckout: View {
    @EnvironmentObject private var store: RollappStore
    @ObservedObject var checkout: NativeBusinessPurchaseState
    let item: NativeBusinessMarketItem
    let accountID: String
    let protectedCheckout: Bool
    let completed: (NativeBusinessPurchaseState.Result) -> Void
    let priceChanged: (String) -> Void
    let closed: () -> Void

    @State private var cards: [NativeGiftCard] = []
    @State private var loading = true
    @State private var cardError: String?
    @State private var cardID: String?
    @State private var revision = 0

    private var pending: NativeBusinessPurchaseIntent? { checkout.pending }
    private var currentItem: NativeBusinessMarketItem { pending?.item ?? item }
    private var price: UInt64? { pending?.expectedPrice ?? item.price }
    private var selectedCard: NativeGiftCard? { cards.first { $0.id == cardID } }
    private var canSubmit: Bool {
        guard !checkout.busy, checkout.storageError == nil, !store.isSaving, !store.isRefreshing,
              accountID != item.business.id, let price else { return false }
        if cardID == nil { return true }
        return !loading && cardError == nil && selectedCard.map { $0.balance >= price } == true
    }

    var body: some View {
        NativeRollConfirmation(identifier: "native-business-checkout", busy: checkout.busy, close: closed) {
            Text(pending == nil ? "Купить за роллы?" : "Проверить оплату")
                .font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("native-business-checkout-title")
            Text(currentItem.title + (price.map { " · " + NativeRollAmount($0).text } ?? ""))
                .font(RollappStyle.font(18)).accessibilityIdentifier("native-business-checkout-summary")
            Text(explanation).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                .accessibilityIdentifier("native-business-checkout-explanation")
        } details: {
            details
        } actions: {
            buttons
        }
        .task(id: revision) { if pending == nil { await loadCards() } }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let error = checkout.error { Text(error).foregroundStyle(.red) }
            if let error = checkout.storageError { Text(error).foregroundStyle(.red) }
            if pending != nil {
                if checkout.verification == .missing { Text("Покупка пока не записана. Можно повторить исходную оплату.") }
                if checkout.verification == .conflict { Text("По этому номеру записана другая покупка. Сверьте историю заказов.") }
            } else {
                if loading { ProgressView("Загружаем способы оплаты…") }
                if let cardError {
                    Text(cardError).foregroundStyle(.red)
                    Button("Повторить загрузку карт") { revision += 1 }.buttonStyle(RollappPageActionStyle())
                }
                paymentPicker
            }
        }
        .font(RollappStyle.font(16))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var explanation: String {
        if let pending {
            if let giftCardID = pending.giftCardID {
                return "Исходная подарочная карта · " + String(giftCardID.suffix(6)).uppercased()
            }
            return "Исходный кошелёк роллов."
        }
        return protectedCheckout
            ? "Роллы уйдут в резерв. После исполнения у вас будет 7 дней для проверки заказа. Комиссия составляет 0 роллов."
            : "Бизнес получит информацию о заказе."
    }

    private var paymentPicker: some View {
        let label = selectedCard.map { "Карта \($0.reference) · \($0.value)" }
            ?? (cardID == nil ? "Мой баланс роллов" : "Подарочная карта недоступна")
        return Menu {
            Button { cardID = nil } label: { paymentLabel("Мой баланс роллов", selected: cardID == nil) }
            ForEach(cards) { card in
                Button { cardID = card.id } label: {
                    paymentLabel("Карта \(card.reference) · \(card.value)", selected: cardID == card.id)
                }
                .disabled(cardError != nil || loading || price.map { card.balance < $0 } != false)
                .accessibilityIdentifier("native-business-payment-" + card.reference)
            }
        } label: {
            HStack(spacing: 8) {
                Text(label).font(RollappStyle.font(18)).lineLimit(1)
                Spacer(minLength: 0)
                RollappGlyph(symbol: "chevron.down")
            }
            .rollappWishInput()
        }
        .menuOrder(.fixed)
        .disabled(checkout.busy)
        .buttonStyle(.plain)
        .accessibilityLabel("Оплатить покупку")
        .accessibilityValue(label)
        .accessibilityIdentifier("native-business-payment-source")
    }

    private func paymentLabel(_ title: String, selected: Bool) -> some View {
        HStack {
            Text(title)
            if selected { Image(systemName: "checkmark") }
        }
    }

    @ViewBuilder private var buttons: some View {
        Button(pending == nil ? "Отмена" : "Позже", action: closed)
            .buttonStyle(RollappPageActionStyle()).disabled(checkout.busy)
            .accessibilityIdentifier("native-business-checkout-close")
            .keyboardShortcut(.cancelAction)
        if let pending {
            if checkout.verification == .missing {
                Button("Оплатить снова") { submit(pending, retry: true) }
                    .buttonStyle(RollappPageActionStyle()).disabled(checkout.busy || store.isSaving || store.isRefreshing || checkout.storageError != nil)
                    .accessibilityIdentifier("native-business-payment-retry")
            }
            if checkout.verification == .conflict {
                Button("Закрыть запрос") { if checkout.closeConflict(store: store) { closed() } }
                    .buttonStyle(RollappPageActionStyle()).disabled(checkout.busy || checkout.storageError != nil)
                    .accessibilityIdentifier("native-business-payment-conflict-close")
            }
            Button(checkout.busy ? (checkout.checking ? "Проверяем…" : "Оплачиваем…") : "Проверить оплату") {
                Task { if let result = await checkout.verify(store: store) { completed(result) } }
            }
            .buttonStyle(RollappPageActionStyle(filled: true)).disabled(checkout.busy || checkout.storageError != nil)
            .accessibilityIdentifier("native-business-payment-verify")
        } else {
            Button("Подтвердить") {
                guard canSubmit, let price else { return }
                submit(.init(id: UUID(), accountID: accountID, item: item, expectedPrice: price, giftCardID: cardID), retry: false)
            }
            .buttonStyle(RollappPageActionStyle(filled: true)).disabled(!canSubmit)
            .accessibilityIdentifier("native-business-payment-confirm")
        }
    }

    private func submit(_ intent: NativeBusinessPurchaseIntent, retry: Bool) {
        Task {
            if let result = await checkout.submit(intent, retry: retry, store: store) {
                completed(result)
            } else if let code = checkout.rejectedCode {
                if ["PRICE_CHANGED", "PRICE_CONFIRMATION_REQUIRED", "PRODUCT_NOT_FOUND"].contains(code) {
                    priceChanged(checkout.error ?? "Предложение изменилось. Проверьте актуальную цену.")
                } else if ["GIFT_CARD_NOT_FOUND", "GIFT_CARD_BUSINESS_MISMATCH", "INSUFFICIENT_GIFT_ROLLS"].contains(code) {
                    revision += 1
                }
            }
        }
    }

    private func loadCards() async {
        loading = true
        cardError = nil
        do {
            let loaded = try await NativeGiftCard.list(store: store, accountID: accountID)
            try Task.checkCancellation()
            cards = loaded.filter { $0.business.id == item.business.id && $0.balance > 0 }
        } catch where !Task.isCancelled && !(error is CancellationError) {
            cardError = error.localizedDescription
        } catch { return }
        loading = false
    }
}
