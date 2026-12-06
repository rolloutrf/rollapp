import AppKit
import CoreText
import ImageIO
import SwiftUI

enum MacRollappStyle {
    static let background = Color(white: 10.0 / 255)
    static let card = Color(white: 23.0 / 255)
    static let secondary = Color(white: 38.0 / 255)
    static let foreground = Color(white: 250.0 / 255)
    static let muted = Color(white: 163.0 / 255)
    static let primary = Color(white: 229.0 / 255)
    static let border = Color.white.opacity(0.15)
    static let destructive = Color(red: 1, green: 100.0 / 255, blue: 103.0 / 255)
    static let destructiveBackground = Color(red: 54.0 / 255, green: 35.0 / 255, blue: 34.0 / 255)
    static let control: CGFloat = 48
    static let gap: CGFloat = 8
    static let collection: CGFloat = 1024
    static let page: CGFloat = 1280
    static let drawer: CGFloat = 576

    private static let geist: CGFont? = {
        guard let url = Bundle.main.url(forResource: "Geist", withExtension: "ttf"),
              let provider = CGDataProvider(url: url as CFURL) else { return nil }
        return CGFont(provider)
    }()

    static func font(_ size: CGFloat, weight: Int = 400) -> Font {
        guard let geist else { return .system(size: size, weight: weight >= 600 ? .semibold : .regular) }
        let base = CTFontCreateWithGraphicsFont(geist, size, nil, nil)
        guard let axes = CTFontCopyVariationAxes(base) as? [[String: Any]],
              let axis = axes.first?[kCTFontVariationAxisIdentifierKey as String] as? NSNumber else { return Font(base) }
        let descriptor = CTFontDescriptorCreateCopyWithVariation(CTFontCopyFontDescriptor(base), axis, CGFloat(weight))
        return Font(CTFontCreateWithFontDescriptor(descriptor, size, nil))
    }

    static func inset(_ width: CGFloat) -> CGFloat { width > 1180 ? 32 : 24 }

    static func columns(_ width: CGFloat) -> [GridItem] {
        Array(repeating: GridItem(.flexible(minimum: 1), spacing: 24), count: width >= 980 ? 4 : 3)
    }
}

struct MacRollappControl: View {
    @Environment(\.isEnabled) private var enabled
    let symbol: String
    var selected = false
    var destructive = false

    var body: some View {
        Image(systemName: symbol).font(.system(size: 20, weight: .medium))
            .frame(width: MacRollappStyle.control, height: MacRollappStyle.control)
            .foregroundStyle(!enabled ? MacRollappStyle.muted : destructive ? MacRollappStyle.destructive
                             : selected ? MacRollappStyle.background : MacRollappStyle.foreground)
            .background(!enabled ? MacRollappStyle.secondary : destructive ? MacRollappStyle.destructiveBackground
                        : selected ? MacRollappStyle.primary : MacRollappStyle.card, in: Circle())
            .overlay(Circle().strokeBorder(selected && enabled ? .clear : MacRollappStyle.border))
            .contentShape(Circle())
            .accessibilityHidden(true)
    }
}

struct MacRollappAction: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    var primary = false
    var expands = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(MacRollappStyle.font(18, weight: 500))
            .padding(.horizontal, 24)
            .frame(maxWidth: expands ? .infinity : nil, minHeight: MacRollappStyle.control)
            .foregroundStyle(!enabled ? MacRollappStyle.muted : primary ? MacRollappStyle.background : MacRollappStyle.foreground)
            .background(!enabled ? MacRollappStyle.secondary : primary ? MacRollappStyle.primary : MacRollappStyle.card, in: Capsule())
            .overlay(Capsule().strokeBorder(primary && enabled ? .clear : MacRollappStyle.border))
            .opacity(configuration.isPressed ? 0.84 : 1)
            .contentShape(Capsule())
    }
}

struct MacRollappMark: View {
    var body: some View {
        if let location = Bundle.main.url(forResource: "RollappMark", withExtension: "png"),
           let image = NSImage(contentsOf: location) {
            Image(nsImage: image).resizable().scaledToFit().accessibilityHidden(true)
        }
    }
}

private final class MacMediaRedirectPolicy: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
private enum MacMedia {
    static let cache: NSCache<NSURL, NSImage> = {
        let cache = NSCache<NSURL, NSImage>()
        cache.totalCostLimit = 64 * 1024 * 1024
        return cache
    }()
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForResource = 15
        return URLSession(configuration: configuration, delegate: MacMediaRedirectPolicy(), delegateQueue: nil)
    }()

    static func url(_ address: String?) -> URL? {
        guard let address,
              let url = URL(string: address, relativeTo: URL(string: "https://xn--80avakiab.xn--p1ai"))?.absoluteURL,
              url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }

    static func image(_ url: URL) async -> NSImage? {
        if let image = cache.object(forKey: url as NSURL) { return image }
        let limit = 12 * 1024 * 1024
        guard let (bytes, response) = try? await session.bytes(from: url),
              let http = response as? HTTPURLResponse, http.statusCode == 200,
              response.mimeType?.hasPrefix("image/") == true, response.expectedContentLength <= limit else { return nil }
        var data = Data()
        do {
            for try await byte in bytes {
                guard data.count < limit else { return nil }
                data.append(byte)
            }
        } catch { return nil }
        guard !Task.isCancelled,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 1000
              ] as CFDictionary) else { return nil }
        let image = NSImage(cgImage: pixels, size: NSSize(width: pixels.width, height: pixels.height))
        cache.setObject(image, forKey: url as NSURL, cost: pixels.bytesPerRow * pixels.height)
        return image
    }
}

struct MacRollappImage<Placeholder: View>: View {
    let address: String?
    var alignment: Alignment = .center
    @ViewBuilder let placeholder: () -> Placeholder
    @State private var loaded: (URL, NSImage)?

    var body: some View {
        let url = MacMedia.url(address)
        GeometryReader { frame in
            if let loaded, loaded.0 == url {
                Image(nsImage: loaded.1).resizable().scaledToFill()
                    .frame(width: frame.size.width, height: frame.size.height, alignment: alignment)
                    .clipped()
            } else {
                placeholder().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .accessibilityHidden(true)
        .task(id: url) {
            guard let url, let image = await MacMedia.image(url), !Task.isCancelled else { return }
            loaded = (url, image)
        }
    }
}
