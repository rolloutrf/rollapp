import SwiftUI
import UIKit

struct NativeWishlistOffers: View {
    enum Source {
        case wishlist(WishSpace), sphere(NativeSphere)

        var space: WishSpace? {
            if case let .wishlist(space) = self { return space }
            return nil
        }

        var sphere: NativeSphere? {
            if case let .sphere(sphere) = self { return sphere }
            return nil
        }
    }

    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let accountID: String
    let source: Source
    let revision: Int
    let openSeller: (String) -> Void

    @State private var invoices: [NativePersonalInvoice] = []
    @State private var recommendations: [NativeBusinessItem] = []
    @State private var invoicesLoaded = false
    @State private var recommendationsLoaded = false
    @State private var invoiceError: String?
    @State private var recommendationError: String?
    @State private var nextOffset: Int?
    @State private var loadingMore = false
    @State private var invoiceRequest: UUID?
    @State private var dismissing: String?
    @State private var copied: String?
    @State private var paginated = false
    @State private var listRevision = 0
    @State private var pending: [NativePersonalOfferIntent] = []
    @State private var pendingError: String?
    @State private var selected: NativePersonalOfferRoute?
    @State private var operationResult: NativePersonalOfferResult?
    @State private var invalidated: Set<String> = []
    @State private var refreshAfterClose = false
    @State private var opener: String?
    @AccessibilityFocusState private var focus: String?

    private struct InvoicePage: Decodable {
        let offers: [NativePersonalInvoice]
        let nextOffset: Int?
    }

    private var showsRecommendations: Bool { source.space != nil }
    private var offersLoaded: Bool { invoicesLoaded && (!showsRecommendations || recommendationsLoaded) }
    private var unlistedPending: [NativePersonalOfferIntent] {
        let visible = Set(invoices.map(\.id))
        return pending.filter { !visible.contains($0.offer.id) && (source.sphere == nil || $0.sphere == source.sphere?.id) }
    }

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 16) {
            if !invoices.isEmpty || !recommendations.isEmpty || !unlistedPending.isEmpty || operationResult != nil {
                Text(showsRecommendations ? "Предложения" : "Персональные офферы")
                    .font(RollappStyle.font(30, weight: 650)).accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($focus, equals: "heading")
            }
            ForEach(unlistedPending) { intent in
                VStack(alignment: .leading, spacing: 12) {
                    invoiceDetails(intent.offer)
                    operationButton("Открыть проверку", route: intent.route, role: "recover")
                }
                .modifier(OfferCardSurface())
            }
            if let result = operationResult, !invoices.contains(where: { $0.id == result.offer.id }) {
                Text(result.refunded ? "По счёту «\(result.offer.title)» роллы возвращены."
                    : "Счёт «\(result.offer.title)» оплачен.")
                    .font(RollappStyle.font(18)).accessibilityIdentifier("native-personal-result")
                    .accessibilityFocused($focus, equals: "result")
            }
            if !offersLoaded {
                ProgressView("Загружаем предложения…").frame(maxWidth: .infinity, minHeight: 100)
            }
            if let invoiceError {
                failure(invoiceError, retry: refreshInvoices)
            }
            if let recommendationError {
                failure(recommendationError) { Task { await loadRecommendations() } }
            }
            if let pendingError { failure(pendingError, retry: loadPending) }
            if offersLoaded && invoiceError == nil && recommendationError == nil && pendingError == nil &&
                invoices.isEmpty && recommendations.isEmpty && unlistedPending.isEmpty && operationResult == nil {
                RollappEmptyState(symbol: "doc.text", title: showsRecommendations ? "Предложений пока нет" : "Персональных предложений пока нет",
                                  message: showsRecommendations ? "Здесь появятся товары и услуги, предложенные вам продавцами."
                                  : "Здесь появятся персональные счета от бизнеса.")
            }
            ForEach(invoices) { invoice in
                TimelineView(.periodic(from: .now, by: 30)) { update in
                    invoiceCard(invoice, now: update.date)
                }
            }
            ForEach(recommendations) { item in recommendationCard(item) }
            if nextOffset != nil || paginated {
                RollappFlowLayout {
                    if let nextOffset {
                        Button(loadingMore ? "Загружаем…" : showsRecommendations ? "Показать ещё" : "Показать ещё счета") {
                            guard !loadingMore else { return }
                            paginated = true
                            Task { await loadInvoices(offset: nextOffset) }
                        }
                        .buttonStyle(RollappPageActionStyle()).disabled(loadingMore)
                        .accessibilityIdentifier("native-personal-more")
                    }
                    if paginated {
                        Button(showsRecommendations ? "Обновить предложения" : "Обновить счета", action: refreshInvoices)
                            .buttonStyle(RollappPageActionStyle()).disabled(loadingMore)
                            .accessibilityIdentifier("native-personal-refresh")
                    }
                }
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: [revision, listRevision]) {
            loadPending()
            if !paginated { await loadInvoices() }
        }
        .task(id: [revision, listRevision]) { await loadRecommendations() }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            loadPending()
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) }
                catch { return }
                if !paginated && !loadingMore && selected == nil { await loadInvoices() }
            }
        }
        .fullScreenCover(item: $selected, onDismiss: operationDismissed) { route in
            NativePersonalOfferOperation(route: route, accountID: accountID, completed: completeOperation) { refresh in
                if refresh && paginated { invalidated.insert(route.offer.id) }
                refreshAfterClose = refresh && !paginated
                selected = nil
            }
        }
    }

    private func invoiceCard(_ invoice: NativePersonalInvoice, now: Date) -> some View {
        let outgoing = invoice.business.id == accountID
        let expired = NativePersonalOfferAction.pay.expired(invoice, now: now)
        let recovery = pending.first { $0.offer.id == invoice.id }
        let payRoute = NativePersonalOfferRoute(offer: invoice, action: .pay, sphere: source.sphere?.id)
        let canPay = recovery == nil && !invalidated.contains(invoice.id) && !expired &&
            NativePersonalOfferAction.pay.canStart(invoice, accountID: accountID)
        return VStack(alignment: .leading, spacing: 12) {
            invoiceDetails(invoice)
            if !expired, invoice.status == "active", let expiry = invoice.expiry {
                let ending = expiry.formatted(.dateTime.day().month(.abbreviated).year().hour().minute()
                    .locale(Locale(identifier: "ru_RU")))
                Text("Цена действует до " + ending)
                    .foregroundStyle(RollappStyle.muted)
            }
            if let recovery { operationButton("Открыть проверку", route: recovery.route, role: "recover") }
            else if invalidated.contains(invoice.id) { Text("Счёт изменился. Обновите список.") }
            else if invoice.status == "refunded" {
                Text("Роллы возвращены").accessibilityFocused($focus, equals: invoice.id)
            } else if invoice.status == "paid" {
                Text("Оплачен").accessibilityFocused($focus, equals: invoice.id)
                if NativePersonalOfferAction.refund.canStart(invoice, accountID: accountID) {
                    operationButton("Вернуть роллы", route: .init(offer: invoice, action: .refund, sphere: source.sphere?.id), role: "refund")
                }
            }
            else if expired { Text("Срок истёк") }
            else if invoice.status == "unavailable" { Text("Оплата сейчас недоступна") }
            else if outgoing { Text("Ожидает оплаты") }
            else if canPay { operationButton(showsRecommendations ? "К оформлению" : "Оплатить", route: payRoute, role: "pay") }
        }
        .modifier(OfferCardSurface())
        .background {
            if canPay && showsRecommendations {
                Color.clear.contentShape(Rectangle()).onTapGesture { open(payRoute) }.accessibilityHidden(true)
            }
        }
    }

    private func invoiceDetails(_ invoice: NativePersonalInvoice) -> some View {
        cardDetails(title: invoice.title, attribution: invoice.business.id == accountID ? "Для: \(invoice.recipient.name)" : invoice.business.name,
                    price: invoice.price, cover: RollappURL.link(invoice.imageUrl), termsLabel: invoice.termsLabel,
                    terms: invoice.fulfillmentTerms.nonempty)
    }

    private func operationButton(_ title: String, route: NativePersonalOfferRoute, role: String) -> some View {
        Button(title) { open(route) }
            .buttonStyle(RollappPageActionStyle(filled: role == "pay"))
            .accessibilityIdentifier("native-personal-\(role)-" + route.offer.id)
            .accessibilityFocused($focus, equals: route.offer.id)
    }

    private func open(_ route: NativePersonalOfferRoute) {
        guard selected == nil, route.action.allows(route.offer, accountID: accountID) else { return }
        operationResult = nil
        opener = route.offer.id
        selected = route
    }

    private func completeOperation(_ result: NativePersonalOfferResult) {
        invoiceRequest = nil
        loadingMore = false
        if let index = invoices.firstIndex(where: { $0.id == result.offer.id }) {
            invoices[index].status = result.refunded ? "refunded" : "paid"
            invoices[index].purchaseId = result.orderID
        }
        operationResult = result
        refreshAfterClose = !paginated
        selected = nil
    }

    private func operationDismissed() {
        loadPending()
        if refreshAfterClose { listRevision += 1 }
        refreshAfterClose = false
        if let opener, invoices.contains(where: { $0.id == opener }) || unlistedPending.contains(where: { $0.offer.id == opener }) {
            focus = opener
        } else {
            focus = operationResult == nil ? "heading" : "result"
        }
        opener = nil
    }

    private func loadPending() {
        do {
            pending = try NativePersonalOfferJournal.list(accountID: accountID)
            pendingError = nil
        } catch {
            pendingError = "Не удалось прочитать ожидающие операции по счетам."
        }
    }

    private func refreshInvoices() {
        paginated = false
        invalidated.removeAll()
        nextOffset = nil
        invoicesLoaded = false
        invoiceError = nil
        listRevision += 1
    }

    private func recommendationCard(_ item: NativeBusinessItem) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            cardDetails(title: item.title, attribution: item.business?.name ?? "", price: item.price?.nonempty ?? "Цена по запросу",
                        cover: item.cover, termsLabel: source.space == .products ? "Срок доставки" : "Срок исполнения", terms: nil)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: RollappStyle.gap) { recommendationActions(item) }
                VStack(alignment: .leading, spacing: RollappStyle.gap) { recommendationActions(item) }
            }
        }
        .modifier(OfferCardSurface())
    }

    @ViewBuilder private func recommendationActions(_ item: NativeBusinessItem) -> some View {
        if let link = item.actionUrl?.nonempty, RollappURL.link(link, allowHTTP: true) != nil {
            Button(copied == item.id ? "Ссылка скопирована" : "Скопировать ссылку продавца") {
                UIPasteboard.general.string = link
                copied = item.id
            }
            .buttonStyle(RollappPageActionStyle())
        } else if let seller = item.business?.username.nonempty {
            Button("Страница продавца") { openSeller(seller) }.buttonStyle(RollappPageActionStyle())
        }
        if let offerID = item.offerId {
            Button {
                Task { await dismissRecommendation(offerID) }
            } label: { RollappControl(symbol: "trash", destructive: true) }
                .buttonStyle(.plain).disabled(dismissing != nil || store.isSaving || store.isRefreshing)
                .accessibilityLabel("Отклонить предложение: \(item.title)")
        }
    }

    private func cardDetails(title: String, attribution: String, price: String, cover: URL?,
                             termsLabel: String, terms: String?) -> some View {
        HStack(alignment: .top, spacing: 16) {
            if let cover {
                WishCover(url: cover, symbol: "shippingbox", ratio: 1, corner: 12).frame(width: 80)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
                if !attribution.isEmpty { Text(attribution).foregroundStyle(RollappStyle.muted) }
                Text(price).font(RollappStyle.font(18, weight: 600))
                Text("\(termsLabel): \(terms ?? "уточняется у продавца")")
            }
        }
    }

    private func failure(_ message: String, retry: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(message)
            Button("Повторить", action: retry).buttonStyle(RollappPageActionStyle())
        }
        .modifier(OfferCardSurface())
    }

    private func loadInvoices(offset: Int? = nil) async {
        guard offset == nil || !loadingMore else { return }
        let request = UUID()
        invoiceRequest = request
        loadingMore = true
        defer { if invoiceRequest == request { loadingMore = false } }
        do {
            let query = [source.sphere.map { "sphere=\($0.id)" }, offset.map { "offset=\($0)" }]
                .compactMap { $0 }.joined(separator: "&")
            let path = query.isEmpty ? "/api/personal-offers" : "/api/personal-offers?\(query)"
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            try Task.checkCancellation()
            guard invoiceRequest == request else { return }
            let page = try JSONDecoder().decode(InvoicePage.self, from: data)
            var seen = Set(offset == nil ? [] : invoices.map(\.id))
            let visible = page.offers.filter { offer in
                (offer.recipient.id == accountID || offer.business.id == accountID) && seen.insert(offer.id).inserted
            }
            if offset == nil { invoices = visible }
            else {
                invoices += visible
            }
            nextOffset = page.nextOffset.flatMap { $0 > (offset ?? 0) ? $0 : nil }
            invoiceError = nil
            invoicesLoaded = true
        } catch {
            if !Task.isCancelled && invoiceRequest == request {
                invoiceError = error.localizedDescription
                invoicesLoaded = true
            }
        }
    }

    private func loadRecommendations() async {
        guard let space = source.space else { return }
        do {
            let data = try await store.nativeData(path: "/api/wishlist-business/\(space.rawValue)/offers", expectedAccountID: accountID)
            try Task.checkCancellation()
            recommendations = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data).items
                .filter { $0.id != nil && $0.personalOffer == nil }
            recommendationError = nil
            recommendationsLoaded = true
        } catch {
            if !Task.isCancelled { recommendationError = error.localizedDescription; recommendationsLoaded = true }
        }
    }

    private func dismissRecommendation(_ id: String) async {
        guard dismissing == nil, let space = source.space else { return }
        dismissing = id
        defer { dismissing = nil }
        do {
            _ = try await store.nativeJSON(path: "/api/wishlist-business/\(space.rawValue)/offers/\(id)",
                                          method: "DELETE", object: nil, expectedAccountID: accountID)
            recommendations.removeAll { $0.offerId == id }
            recommendationError = nil
        } catch {
            recommendationError = error.localizedDescription
        }
    }
}

private struct OfferCardSurface: ViewModifier {
    func body(content: Content) -> some View {
        content.font(RollappStyle.font(18))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}
