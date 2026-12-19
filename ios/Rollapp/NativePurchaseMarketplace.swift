import SwiftUI

struct NativePurchaseMarketplaceOffer: Decodable, Identifiable {
    let marketplaceId: String?
    let marketplace: String
    let mark: String?
    let title: String
    let url: String
    let price: Decimal?
    let currency: String?
    let available: Bool?
    let seller: String?
    let delivery: String?
    var source: Bool?
    let score: Double?
    var id: String { url }

    var service: String {
        marketplaceId ?? URL(string: url)?.host?.lowercased() ?? marketplace.lowercased()
    }
}

struct NativePurchaseMarketplaceSnapshot: Decodable {
    let query: String
    let offers: [NativePurchaseMarketplaceOffer]
}

enum NativePurchaseMarketplaceEvent {
    case status(String)
    case offers([NativePurchaseMarketplaceOffer])
    case warning(String)
    case done(NativePurchaseMarketplaceSnapshot?)
    case error(String)

    struct Body: Decodable {
        let message: String?
        let offers: [NativePurchaseMarketplaceOffer]?
        let warning: String?
        let snapshot: NativePurchaseMarketplaceSnapshot?
        let error: String?
    }

    static func decode(_ data: Data, named name: String) throws -> Self? {
        guard ["status", "offers", "warning", "done", "error"].contains(name) else { return nil }
        let body = try JSONDecoder().decode(Body.self, from: data)
        switch name {
        case "status": return .status(body.message ?? "Ищем предложения…")
        case "offers": return .offers(body.offers ?? [])
        case "warning": return .warning(body.warning ?? "Часть магазинов недоступна.")
        case "done": return .done(body.snapshot)
        default: return .error(body.error ?? "Не удалось обновить предложения")
        }
    }
}

struct NativePurchaseMarketplaceThrottled: LocalizedError, Decodable {
    let error: String?
    let retryAfterSeconds: Int?
    var errorDescription: String? { error ?? "Для этого товара поиск запускался слишком часто." }
}

struct NativePurchaseMarketplaceFrame {
    private var name = ""
    private var payload: [String] = []

    mutating func consume(_ bytes: Data) throws -> NativePurchaseMarketplaceEvent? {
        guard let encoded = String(data: bytes, encoding: .utf8) else { throw RollappAPIError.invalidResponse }
        let line = encoded.last == "\r" ? String(encoded.dropLast()) : encoded
        if line.isEmpty {
            defer { name = ""; payload.removeAll(keepingCapacity: true) }
            guard !payload.isEmpty else { return nil }
            return try NativePurchaseMarketplaceEvent.decode(Data(payload.joined(separator: "\n").utf8), named: name)
        }
        let fields = line.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        guard fields.count == 2 else { return nil }
        let value = fields[1].first == " " ? fields[1].dropFirst() : fields[1]
        if fields[0] == "event" { name = String(value) }
        if fields[0] == "data" { payload.append(String(value)) }
        return nil
    }
}

struct NativeMarketplaceSearchAction {
    let label: String
    let accessibleLabel: String
    let disabled: Bool
    let start: () -> Void

    func button(disabled: Bool = false, onStart: @escaping () -> Void = {}) -> some View {
        Button(label) { start(); onStart() }
            .buttonStyle(RollappPageActionStyle(stretches: true, secondary: true))
            .accessibilityLabel(accessibleLabel)
            .accessibilityIdentifier("native-marketplace-search")
            .disabled(disabled || self.disabled)
    }
}

struct NativePurchaseMarketplace<Layout: View>: View {
    private struct Initial: Decodable {
        let configured: Bool?
        let aiConfigured: Bool?
        let snapshot: NativePurchaseMarketplaceSnapshot?
    }

    @EnvironmentObject private var store: RollappStore
    let accountID: String?
    let wish: NativePurchaseWishChoice
    var compactAction = false
    var showsHeading = true
    @ViewBuilder let layout: (AnyView, NativeMarketplaceSearchAction?) -> Layout

    @State private var loaded: NativePurchaseMarketplaceSnapshot?
    @State private var preview: [NativePurchaseMarketplaceOffer]?
    @State private var configured: Bool?
    @State private var message: String?
    @State private var warning: String?
    @State private var error: String?
    @State private var finding = false
    @State private var attempt = 0
    @State private var retryOn: Date?
    @State private var retrySeconds = 0
    @State private var copied: String?

    var body: some View {
        layout(AnyView(results), accountID.map { _ in searchAction })
            .task { await load() }
            .task(id: attempt) {
                if attempt > 0 { await refresh() }
            }
            .task(id: retryOn) { await countDown() }
    }

    @ViewBuilder private var results: some View {
        let rows = visibleOffers
        if accountID != nil || !rows.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if showsHeading {
                    Text("Предложения").font(RollappStyle.font(18, weight: 650)).accessibilityAddTraits(.isHeader)
                }
                if let error { aside(error, warning: true) }
                else if let message { aside(message) }
                if let warning { aside(warning) }
                else if configured == false && error == nil {
                    aside("Нейропоиск не настроен. Доступны предложения из каталогов магазинов.")
                }
                if rows.isEmpty {
                    aside("Конкретные предложения пока не найдены.")
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
                } else {
                    let bestID = preview == nil ? rows.first(where: { $0.source != true })?.id : nil
                    ForEach(rows) { offer in
                        offerRow(offer, best: bestID == offer.id)
                    }
                }
            }
            .accessibilityIdentifier("native-marketplace-results")
        }
    }

    private var visibleOffers: [NativePurchaseMarketplaceOffer] {
        let snapshot = loaded.flatMap { $0.query.trimmed == wish.title.trimmed ? $0 : nil }
        let offers = preview ?? snapshot?.offers ?? []
        var original = sourceOffer
        if let url = original?.url, let match = offers.first(where: { $0.url == url }) {
            original = match
            original?.source = true
        }
        let valid = offers.filter {
            $0.source != true && $0.url != original?.url && RollappURL.link($0.url, allowHTTP: true) != nil
        }
            .sorted { left, right in
                if (left.available == true) != (right.available == true) { return left.available == true }
                if (left.score ?? 0) != (right.score ?? 0) { return (left.score ?? 0) > (right.score ?? 0) }
                guard let price = left.price else { return false }
                return right.price.map { price < $0 } ?? true
            }
        var services = Set<String>()
        var addresses = Set<String>()
        let alternatives = valid.filter {
            guard !services.contains($0.service), !addresses.contains($0.url) else { return false }
            services.insert($0.service)
            addresses.insert($0.url)
            return true
        }
        return (original.map { [$0] } ?? []) + alternatives
    }

    private var sourceOffer: NativePurchaseMarketplaceOffer? {
        guard let value = wish.url, let url = RollappURL.link(value, allowHTTP: true),
              let host = url.host?.lowercased() else { return nil }
        let marketplace = Self.marketplace(host)
        return .init(marketplaceId: marketplace?.0, marketplace: marketplace?.1 ?? host, mark: marketplace?.2,
                     title: wish.title, url: value, price: wish.price, currency: wish.currency, available: nil,
                     seller: nil, delivery: nil, source: true, score: nil)
    }

    private static func marketplace(_ host: String) -> (String, String, String)? {
        let known = [("ozon.ru", "ozon", "Ozon", "O"), ("wildberries.ru", "wildberries", "Wildberries", "WB"),
                     ("market.yandex.ru", "yandex-market", "Яндекс Маркет", "Я"),
                     ("megamarket.ru", "megamarket", "Мегамаркет", "М"), ("dns-shop.ru", "dns", "DNS", "DNS"),
                     ("samokat.ru", "samokat", "Самокат", "С"), ("auto.ru", "auto-ru", "Авто.ру", "А"),
                     ("avito.ru", "avito", "Авито", "А"), ("drom.ru", "drom", "Дром", "Д")]
        guard let entry = known.first(where: { host == $0.0 || host.hasSuffix("." + $0.0) }) else { return nil }
        return (entry.1, entry.2, entry.3)
    }

    private func offerRow(_ offer: NativePurchaseMarketplaceOffer, best: Bool) -> some View {
        Button {
            UIPasteboard.general.string = offer.url
            copied = offer.id
        } label: {
            HStack(spacing: 10) {
                Text(offer.mark ?? String(offer.marketplace.prefix(1)).uppercased())
                    .font(RollappStyle.font(13, weight: 650))
                    .frame(width: 38, height: 38)
                    .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 9))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(offer.marketplace + (best ? " · Лучшее" : ""))
                        .font(RollappStyle.font(16, weight: 650))
                    aside(offer.title).lineLimit(1).truncationMode(.tail)
                    let delivery = [offer.seller?.nonempty, offer.delivery?.nonempty].compactMap { $0 }.joined(separator: " · ")
                    if !delivery.isEmpty { aside(delivery) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .trailing, spacing: 4) {
                    if let price = offer.price {
                        Text(price.formatted(.currency(code: offer.currency ?? "RUB").locale(NativePurchaseSchedule.locale)))
                            .font(RollappStyle.font(13, weight: 650)).monospacedDigit()
                        if offer.available == true { aside("в наличии") }
                    }
                    aside(copied == offer.id ? "Скопировано" : "Копировать")
                }
            }
            .padding(12).frame(minHeight: 64)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(offer.marketplace + " · " + offer.title)
        .accessibilityHint("Копирует адрес предложения")
    }

    private func aside(_ value: String, warning: Bool = false) -> some View {
        Text(value).font(RollappStyle.font(13)).foregroundStyle(warning ? .orange : RollappStyle.muted)
    }

    private var searchAction: NativeMarketplaceSearchAction {
        let hasResults = loaded?.offers.contains { $0.source != true } == true
        let action = configured == false ? (hasResults ? "Обновить из магазинов" : "Найти в магазинах") : hasResults ? "Обновить" : "Найти лучшие"
        let accessible = finding ? "Ищем…" : retrySeconds > 0 ? "Через \(retrySeconds) сек" : action
        let label = compactAction && !finding && retrySeconds == 0 ? (hasResults ? "Обновить" : "Найти лучшие") : accessible
        return .init(label: label, accessibleLabel: accessible, disabled: finding || retrySeconds > 0) { attempt += 1 }
    }

    private func load() async {
        guard let accountID, let path = NativePurchaseSchedule.marketplacePath(wish.id) else { return }
        do {
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let initial = try JSONDecoder().decode(Initial.self, from: data)
            try Task.checkCancellation()
            configured = initial.aiConfigured ?? initial.configured
            if attempt == 0 { loaded = initial.snapshot }
        } catch {
            if !(error is CancellationError), attempt == 0 { self.error = error.localizedDescription }
        }
    }

    private func refresh() async {
        guard let accountID else { return }
        finding = true
        error = nil
        warning = nil
        preview = nil
        message = "Ищем предложения…"
        retryOn = nil
        defer { finding = false }
        do {
            try await store.refreshPurchaseMarketplace(wishID: wish.id, accountID: accountID) { event in
                switch event {
                case let .status(text): message = text
                case let .offers(offers):
                    preview = offers
                    message = "Показываем найденные предложения. Поиск продолжается…"
                case let .warning(text): warning = text
                case let .done(snapshot):
                    preview = nil
                    loaded = snapshot
                    message = "Предложения обновлены"
                case let .error(text): throw RollappAPIError.response(422, text)
                }
            }
        } catch {
            guard !(error is CancellationError) else { return }
            message = nil
            self.error = error.localizedDescription
            if let throttle = error as? NativePurchaseMarketplaceThrottled, let seconds = throttle.retryAfterSeconds, seconds > 0 {
                retrySeconds = min(seconds, 86_400)
                retryOn = Date().addingTimeInterval(TimeInterval(retrySeconds))
            }
        }
    }

    private func countDown() async {
        guard let retryOn else { return }
        while !Task.isCancelled {
            retrySeconds = max(0, Int(ceil(retryOn.timeIntervalSinceNow)))
            if retrySeconds == 0 { error = nil; return }
            do { try await Task.sleep(for: .seconds(1)) }
            catch { return }
        }
    }
}

struct NativePurchaseMarketplaceReview: View {
    let accountID: String
    let wish: NativePurchaseWishChoice

    var body: some View {
        NativePurchaseMarketplace(accountID: accountID, wish: wish) { results, search in
            VStack(alignment: .leading, spacing: 8) {
                results
                search?.button()
            }
        }
    }
}
