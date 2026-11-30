import Foundation
import libxml2

enum NativeWishlistProvider: String, CaseIterable, Identifiable {
    case ohmywishes, ozon, wb
    case yandexMarket = "yandex-market"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ohmywishes: "OhMyWishes"
        case .ozon: "Ozon"
        case .wb: "WB"
        case .yandexMarket: "Яндекс Маркет"
        }
    }

    var domains: [String] {
        switch self {
        case .ohmywishes: ["ohmywishes.com", "ohmywishes.ru"]
        case .ozon: ["ozon.ru"]
        case .wb: ["wildberries.ru", "wb.ru"]
        case .yandexMarket: ["market.yandex.ru"]
        }
    }

    func publicLink(_ value: String) -> String? {
        guard var url = Self.httpsURL(value.trimmingCharacters(in: .whitespacesAndNewlines), maxLength: 2048),
              let host = url.host,
              domains.contains(where: { host == $0 || host.hasSuffix("." + $0) }) else { return nil }
        if url.path.isEmpty { url.path = "/" }
        guard url.path != "/" || url.percentEncodedQuery?.isEmpty == false,
              let canonical = url.url?.absoluteString, canonical.utf16.count <= 2048 else { return nil }
        return canonical
    }

    func productLink(_ value: String) -> (id: String, url: String)? {
        let hosts: [String]
        let pattern: String
        switch self {
        case .ohmywishes: return nil
        case .ozon:
            hosts = ["ozon.ru", "www.ozon.ru"]
            pattern = #"^/product/(?:[^/]+-)?([0-9]{1,20})/?$"#
        case .wb:
            hosts = ["wildberries.ru", "www.wildberries.ru", "wb.ru", "www.wb.ru"]
            pattern = #"^/catalog/([0-9]{1,20})/detail\.aspx$"#
        case .yandexMarket:
            hosts = ["market.yandex.ru"]
            pattern = #"^/(?:card/[^/]+|product--[^/]+)/([0-9]{1,20})/?$"#
        }
        guard var url = Self.httpsURL(value, maxLength: 1000), let host = url.host, hosts.contains(host) else { return nil }
        let path = url.percentEncodedPath
        guard let matcher = try? NSRegularExpression(pattern: pattern),
              let match = matcher.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)),
              let idRange = Range(match.range(at: 1), in: path) else { return nil }
        url.query = nil
        url.fragment = nil
        guard let result = url.url?.absoluteString, result.utf16.count <= 1000 else { return nil }
        return (String(path[idRange]), result)
    }

    func imageLink(_ value: String) -> String {
        guard var url = Self.httpsURL(value, maxLength: 1000), let host = url.host else { return "" }
        let valid = switch self {
        case .ohmywishes: false
        case .ozon: host.hasSuffix(".ozone.ru")
        case .wb: host.range(of: #"^(?:(?:basket-[0-9]+\.)?wbbasket\.ru|basket-[0-9]+\.wbcontent\.net)$"#,
                             options: .regularExpression) != nil
        case .yandexMarket: host == "avatars.mds.yandex.net"
        }
        guard valid else { return "" }
        url.query = nil
        url.fragment = nil
        return url.url?.absoluteString ?? ""
    }

    private static func httpsURL(_ value: String, maxLength: Int) -> URLComponents? {
        guard value.utf16.count <= maxLength, value.lowercased().hasPrefix("https://"),
              value.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters).union(CharacterSet(charactersIn: "\\"))) == nil,
              var url = URLComponents(string: value), let host = url.host?.lowercased(),
              url.user == nil, url.password == nil, url.port == nil || url.port == 443 else { return nil }
        url.scheme = "https"
        url.host = host
        url.port = nil
        return url
    }
}

struct NativeWishlistClipboardProduct: Equatable {
    let url: String
    let title: String
    let imageUrl: String

    var payload: [String: String] { ["url": url, "title": title, "imageUrl": imageUrl] }
}

enum NativeWishlistClipboard {
    private static let prefix = "ROLLAPP_OZON_WISHLIST_V1\n"
    private static let maxItems = 1000
    private static let maxSize = 2_000_000

    enum Failure: LocalizedError {
        case noProducts, tooLarge, invalidList

        var errorDescription: String? {
            switch self {
            case .noProducts: "В буфере нет скопированных карточек этого магазина."
            case .tooLarge: "Скопируйте до 1000 карточек за раз."
            case .invalidList: "Проверьте список товаров и скопируйте его снова."
            }
        }
    }

    private struct CopiedProduct: Decodable {
        let url: String
        let title: String
        let imageUrl: String?
    }

    private struct Card {
        let url: String
        var title = ""
        var alt = ""
        var imageUrl = ""
    }

    static func products(provider: NativeWishlistProvider, text: String?, html: Data?) throws -> [NativeWishlistClipboardProduct] {
        if provider == .ozon, let text, text.hasPrefix(prefix) {
            return try readSavedList(text)
        }
        guard let html, !html.isEmpty else { throw Failure.noProducts }
        guard html.count <= maxSize * 4 else { throw Failure.tooLarge }
        guard let text = String(data: html, encoding: .utf8) else { throw Failure.invalidList }
        guard text.utf16.count <= maxSize else { throw Failure.tooLarge }
        return try readHTML(html, provider: provider)
    }

    private static func readSavedList(_ text: String) throws -> [NativeWishlistClipboardProduct] {
        guard text.utf16.count <= maxSize else { throw Failure.tooLarge }
        let payload = Data(text.dropFirst(prefix.count).utf8)
        guard let cards = try? JSONDecoder().decode([CopiedProduct].self, from: payload) else { throw Failure.invalidList }
        guard cards.count <= maxItems else { throw Failure.tooLarge }
        guard !cards.isEmpty else { throw Failure.noProducts }
        var seen = Set<String>()
        var products: [NativeWishlistClipboardProduct] = []
        for card in cards {
            let title = card.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty, !title.contains("\0"), title.utf16.count <= 160,
                  let product = NativeWishlistProvider.ozon.productLink(card.url) else { throw Failure.invalidList }
            if seen.insert(product.id).inserted {
                products.append(.init(url: product.url, title: title,
                                      imageUrl: NativeWishlistProvider.ozon.imageLink(card.imageUrl ?? "")))
            }
        }
        return products
    }

    private static func readHTML(_ html: Data, provider: NativeWishlistProvider) throws -> [NativeWishlistClipboardProduct] {
        let options = HTML_PARSE_NONET.rawValue | HTML_PARSE_NODEFDTD.rawValue
            | HTML_PARSE_NOERROR.rawValue | HTML_PARSE_NOWARNING.rawValue
        let document = html.withUnsafeBytes { bytes in
            htmlReadMemory(bytes.bindMemory(to: CChar.self).baseAddress, Int32(bytes.count), nil, "UTF-8", Int32(options))
        }
        guard let document else { throw Failure.noProducts }
        defer { xmlFreeDoc(document) }

        var cards: [String: Card] = [:]
        var order: [String] = []
        try visit(xmlDocGetRootElement(document)) { node in
            guard node.pointee.type == XML_ELEMENT_NODE, name(node) == "a",
                  let href = attribute(node, "href"), let product = provider.productLink(href) else { return }
            var card = cards[product.id] ?? Card(url: product.url)
            var text = ""
            visit(node.pointee.children) { child in
                if child.pointee.type == XML_TEXT_NODE, let content = child.pointee.content, text.utf16.count < 160 {
                    text += String(cString: content)
                } else if child.pointee.type == XML_ELEMENT_NODE, name(child) == "img" {
                    if card.alt.isEmpty { card.alt = title(attribute(child, "alt") ?? "") }
                    if card.imageUrl.isEmpty {
                        card.imageUrl = provider.imageLink(attribute(child, "src") ?? "")
                    }
                }
            }
            if card.title.isEmpty { card.title = title(text) }
            if cards[product.id] == nil { order.append(product.id) }
            cards[product.id] = card
            if order.count > maxItems { throw Failure.tooLarge }
        }
        let products = order.compactMap { id -> NativeWishlistClipboardProduct? in
            guard let card = cards[id] else { return nil }
            let selected = card.title.isEmpty ? card.alt : card.title
            guard !selected.isEmpty else { return nil }
            return .init(url: card.url, title: selected, imageUrl: card.imageUrl)
        }
        guard !products.isEmpty else { throw Failure.noProducts }
        return products
    }

    private static func visit(_ first: xmlNodePtr?, action: (xmlNodePtr) throws -> Void) rethrows {
        var next = first
        while let node = next {
            next = node.pointee.next
            if node.pointee.type == XML_ELEMENT_NODE,
               ["script", "style", "template", "noscript"].contains(name(node)) { continue }
            try action(node)
            try visit(node.pointee.children, action: action)
        }
    }

    private static func name(_ node: xmlNodePtr) -> String {
        node.pointee.name.map { String(cString: $0) } ?? ""
    }

    private static func attribute(_ node: xmlNodePtr, _ name: String) -> String? {
        guard let value = xmlGetProp(node, name) else { return nil }
        defer { xmlFree(value) }
        return String(cString: value)
    }

    private static func title(_ source: String) -> String {
        let clean = source.replacingOccurrences(of: "\0", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        return String(decoding: clean.utf16.prefix(160), as: UTF16.self)
    }
}
