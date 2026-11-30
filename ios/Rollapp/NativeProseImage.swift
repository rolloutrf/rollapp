import Foundation

struct NativeProseImage {
    static let blockMarker = #"<div data-inline-block="true">"#

    enum Alignment: String { case left, center, right }

    struct Dimensions: Equatable {
        let width: Int
        let height: Int

        static func resizing(width: Double, height: Double, requestedWidth: Double, limit: Double) -> Self? {
            guard width.isFinite, height.isFinite, requestedWidth.isFinite, limit.isFinite,
                  width > 0, height > 0, limit >= 1 else { return nil }
            let ratio = width / height
            guard (1.0 / 100_000...100_000).contains(ratio) else { return nil }
            let maximum = floor(min(limit, 100_000, 100_000 * ratio))
            guard maximum >= 1 else { return nil }
            let next = max(1, min(maximum, requestedWidth.rounded()))
            return .init(width: Int(next), height: Int(max(1, (next / ratio).rounded())))
        }
    }

    struct Details: Equatable {
        var address = ""
        var alt = ""
        var width = ""
        var alignment: Alignment = .left

        func validWidth(previous: NativeProseImage?) -> Bool {
            width.isEmpty || width == previous?.widthText || Self.pixelWidth(width) != nil
        }

        private static func pixelWidth(_ width: String) -> Int? {
            guard width.utf8.allSatisfy({ (48...57).contains($0) }),
                  let number = Int(width), (1...100_000).contains(number) else { return nil }
            return number
        }

        var normalizedWidth: String? { Self.pixelWidth(width).map(String.init) }
    }

    enum Width {
        case points(Double), proportion(Double)

        init?(_ source: String?) {
            guard let source else { return nil }
            if source.hasSuffix("%"), let value = Self.positive(String(source.dropLast())) {
                self = .proportion(value / 100)
            } else if let value = Self.positive(source) {
                self = .points(value)
            } else {
                return nil
            }
        }

        private static func positive(_ text: String) -> Double? {
            guard let value = Double(text), (0...100_000).contains(value), value > 0 else { return nil }
            return value
        }
    }

    let source: String
    let address: String
    let alt: String?
    let title: String?
    let width: Width?
    let widthText: String?
    let height: Double?
    let alignment: Alignment
    private(set) var caption: String?

    var details: Details {
        .init(address: address, alt: alt ?? "", width: widthText ?? "", alignment: alignment)
    }

    var cellMarkup: String {
        if let root = NativeTableHTML.parse(source) {
            return root.tag == "div" ? root.elements.first?.raw ?? source : root.raw
        }
        let values = [("src", Optional(address)), ("alt", alt), ("title", title)]
        let attributes = values.compactMap { name, value in
            value.map { " \(name)=\"\(NativeProseHTML.escape($0))\"" }
        }
        return "<img" + attributes.joined() + "/>"
    }

    static func canSetAddress(_ address: String, previous: Self?) -> Bool {
        if let previous, address == previous.address { return true }
        return allowed(address) && (address.hasPrefix("/") || address.lowercased().hasPrefix("https://"))
    }

    static func canonical(_ source: String) -> Self? {
        guard let root = NativeTableHTML.parse(source) else { return nil }
        let block: NativeTableHTML.Element
        if root.tag == "div" {
            guard root.attributes.count == 1, root.attributes.value("data-inline-block") == "true",
                  root.elements.count == 1, root.children.count == 1, let child = root.elements.first else { return nil }
            block = child
        } else {
            block = root
        }

        let image: NativeTableHTML.Element
        var caption: String?
        if block.tag == "figure" {
            let children = block.elements
            guard block.attributes.value("data-type") == "captionedImage",
                  block.hasOnlyElements, children.count == 2, children[1].tag == "figcaption" else { return nil }
            image = children[0]
            let captionSource = Self.rich(children[1].body)
            guard NativeProseSource(captionSource, inlineOnly: true).captionHTML() != nil else { return nil }
            caption = captionSource
        } else {
            image = block
        }
        let attributes = image.attributes
        guard image.tag == "img", let address = attributes.value("src"), allowed(address) else { return nil }
        let height = attributes.value("height").flatMap(Double.init).flatMap {
            $0.isFinite && $0 > 0 && $0 <= 100_000 ? $0 : nil
        }
        let width = attributes.value("width")
        return Self(source: source, address: address, alt: attributes.value("alt"), title: attributes.value("title"),
                    width: Width(width), widthText: width, height: height,
                    alignment: attributes.value("data-image-align").flatMap(Alignment.init) ?? .left, caption: caption)
    }

    static func applying(_ details: Details, to previous: Self? = nil) -> Self? {
        guard canSetAddress(details.address, previous: previous), details.validWidth(previous: previous) else { return nil }
        if let previous, details == previous.details { return previous }
        let oldLeaf = previous?.imageMarkup
        var attrs = oldLeaf?.attributes ?? [NativeTableHTML.Attribute(name: "src", value: details.address)]
        attrs.set("src", details.address)
        if previous == nil || previous?.details.alt != details.alt { attrs.set("alt", details.alt) }
        if oldLeaf == nil { attrs.set("title", previous?.title) }
        let widthChanged = details.width != (previous?.widthText ?? "")
        if widthChanged {
            attrs.set("width", details.normalizedWidth)
            attrs.set("data-width-number", details.normalizedWidth == nil ? nil : "true")
        }
        if widthChanged || previous?.address != details.address {
            attrs.set("height", nil)
            attrs.set("data-height-number", nil)
        }
        if details.alignment != (previous?.alignment ?? .left) {
            attrs.set("data-image-align", details.alignment.rawValue)
        }
        let leaf = "<img" + attrs.markup + "/>"
        let source: String
        if let previous, let oldLeaf, let range = previous.source.range(of: oldLeaf.raw) {
            source = previous.source.replacingCharacters(in: range, with: leaf)
        } else {
            source = blockMarker + leaf + "</div>"
        }
        var result = canonical(source)
        result?.caption = previous?.caption
        return result
    }

    private var imageMarkup: NativeTableHTML.Element? {
        guard let root = NativeTableHTML.parse(source) else { return nil }
        let block = root.tag == "div" ? root.elements.first : root
        let leaf = block?.tag == "figure" ? block?.elements.first : block
        return leaf?.tag == "img" ? leaf : nil
    }

    func resizing(_ size: Dimensions) -> Self? {
        guard (1...100_000).contains(size.width), (1...100_000).contains(size.height),
              widthText.flatMap(Double.init) != Double(size.width) || height != Double(size.height) else { return nil }
        let previous = imageMarkup
        var attributes = previous?.attributes ?? [NativeTableHTML.Attribute(name: "src", value: address)]
        if previous == nil {
            attributes.set("alt", alt)
            attributes.set("title", title)
        }
        attributes.set("width", String(size.width))
        attributes.set("height", String(size.height))
        attributes.set("data-width-number", "true")
        attributes.set("data-height-number", "true")
        let leaf = "<img" + attributes.markup + "/>"
        let rewritten: String
        if let previous, let range = source.range(of: previous.raw) {
            rewritten = source.replacingCharacters(in: range, with: leaf)
        } else {
            rewritten = Self.blockMarker + leaf + "</div>"
        }
        var result = Self.canonical(rewritten)
        result?.caption = caption
        return result
    }

    func settingCaption(_ value: String) -> Self? {
        guard value != caption, let html = NativeProseSource(value, inlineOnly: true).captionHTML() else { return nil }
        let root = NativeTableHTML.parse(source)
        let block = root?.tag == "div" ? root?.elements.first : root
        let next: String
        if let figure = block, figure.tag == "figure", let previous = figure.elements.last,
           previous.tag == "figcaption", let range = source.range(of: previous.raw, options: .backwards) {
            next = source.replacingCharacters(in: range, with: previous.opening + html + previous.closing)
        } else {
            let figure = #"<figure data-type="captionedImage">"# + cellMarkup + "<figcaption>" + html + "</figcaption></figure>"
            if let block, let range = source.range(of: block.raw), root?.tag == "div" {
                next = source.replacingCharacters(in: range, with: figure)
            } else {
                next = Self.blockMarker + figure + "</div>"
            }
        }
        var result = Self.canonical(next)
        // Preserve the active field's editing representation until the document is reloaded.
        result?.caption = value
        return result
    }

    static func markdown(_ source: String) -> Self? {
        let trimmed = source.trimmingCharacters(in: .whitespaces)
        guard source.prefix(while: { $0 == " " }).count < 4, !source.hasPrefix("\t"), trimmed.hasPrefix("![") else {
            return nil
        }
        let input = trimmed as NSString
        var depth = 1
        var offset = 2
        while offset < input.length {
            switch input.character(at: offset) {
            case 92 where offset + 1 < input.length:
                offset += 2
                continue
            case 91: depth += 1
            case 93: depth -= 1
            default: break
            }
            if depth == 0 { break }
            offset += 1
        }
        guard depth == 0, offset + 1 < input.length else { return nil }
        let label = input.substring(with: NSRange(2..<offset))
        guard let parsed = NativeMarkdownLink.parse(in: input, closeLabel: offset, label: label),
              parsed.end == input.length else { return nil }
        let address = NativeProseHTML.decode(parsed.link.href)
        guard allowed(address) else { return nil }
        let alt = NativeProseHTML.decode(label.replacingOccurrences(of: #"\\([[:punct:]])"#, with: "$1", options: .regularExpression))
        return Self(source: source, address: address, alt: alt, title: parsed.link.title,
                    width: nil, widthText: nil, height: nil, alignment: .left, caption: nil)
    }

    private static func rich(_ html: String) -> String {
        if html.isEmpty { return "" }
        return "<span data-inline-rich>" + html.replacingOccurrences(of: "\n", with: "&#10;").replacingOccurrences(of: "\r", with: "&#13;") + "</span>"
    }

    private static func allowed(_ address: String) -> Bool {
        let lower = address.lowercased()
        return NativeProseLink.isAllowed(address) &&
            (address.hasPrefix("/") || lower.hasPrefix("https://") || lower.hasPrefix("http://"))
    }
}
