import SwiftUI
import UIKit

private final class NativeImageResponse: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class NativeImageLoader: ObservableObject {
    @Published private(set) var image: UIImage?
    private var loadedURL: URL?

    private static let cache = NSCache<NSURL, UIImage>()
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 25
        return URLSession(configuration: configuration, delegate: NativeImageResponse(), delegateQueue: nil)
    }()

    func load(_ url: URL?, privateImage: ((URL) async throws -> Data)?) async {
        loadedURL = url
        image = nil
        guard let url, url.scheme?.lowercased() == "https", url.user == nil, url.password == nil else { return }
        if let privateImage {
            guard let data = try? await privateImage(url), !Task.isCancelled, loadedURL == url else { return }
            image = UIImage(data: data)
            return
        }
        if let cached = Self.cache.object(forKey: url as NSURL) { image = cached; return }
        do {
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
            request.setValue("image/avif,image/webp,image/png,image/jpeg", forHTTPHeaderField: "Accept")
            let (data, response) = try await Self.session.data(for: request)
            guard !Task.isCancelled, loadedURL == url,
                  let http = response as? HTTPURLResponse, http.statusCode == 200,
                  http.value(forHTTPHeaderField: "Content-Type")?.lowercased().hasPrefix("image/") == true,
                  !data.isEmpty, data.count <= 12 * 1024 * 1024,
                  let decoded = UIImage(data: data) else { return }
            Self.cache.setObject(decoded, forKey: url as NSURL, cost: data.count)
            image = decoded
        } catch is CancellationError {
            return
        } catch {
            return
        }
    }
}

struct NativeRemoteImage<Placeholder: View>: View {
    let url: URL?
    var privateImage: ((URL) async throws -> Data)? = nil
    var contentMode: ContentMode = .fill
    @ViewBuilder let placeholder: () -> Placeholder
    @StateObject private var loader = NativeImageLoader()

    var body: some View {
        Group {
            if let image = loader.image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
            } else {
                placeholder()
            }
        }
        .task(id: url) { await loader.load(url, privateImage: privateImage) }
    }
}
