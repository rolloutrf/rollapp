import PhotosUI
import SwiftUI

struct NativeEducationLogoSources: Equatable {
    struct Candidate: Equatable {
        let url: URL
        var needsSession = false
    }

    private struct Provider {
        let key: String
        let hosts: [String]
        let aliases: [String]
    }

    private static let providers = [
        Provider(key: "gopractice", hosts: ["gopractice.ru", "gopractice.io"],
                 aliases: ["go practice", "gopractice", "go practive"]),
        Provider(key: "productstar", hosts: ["productstar.ru"],
                 aliases: ["product star", "productstar"]),
    ]

    let candidates: [Candidate]

    init(section: NativeRecordCollectionSection, logo: String?, resource: String?, provider: String? = nil,
         title: String? = nil) {
        guard section.hasLogo else { candidates = []; return }
        let page = Self.pageURL(resource)
        var result: [Candidate] = []
        if let stored = RollappURL.link(logo), !Self.isAutomaticConferenceLogo(logo, resource: resource) {
            result.append(.init(url: stored, needsSession: Self.isResolverURL(stored)))
        }
        if let page, let resolver = RollappURL.addingQuery([.init(name: "url", value: page.absoluteString)],
                                                           to: RollappURL.page("api/education/course-logo")),
           !result.contains(where: { $0.url == resolver }) {
            result.append(.init(url: resolver, needsSession: true))
        }
        if section == .courses, let key = Self.providerKey(page: page, provider: provider, title: title) {
            let url = RollappURL.page("api/education/provider-logos/" + key)
            if !result.contains(where: { $0.url == url }) { result.append(.init(url: url)) }
        }
        candidates = result
    }

    static func isResolverURL(_ url: URL) -> Bool {
        guard RollappURL.isFirstParty(url), url.path == "/api/education/course-logo", url.fragment == nil,
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              items.count == 1, let item = items.first, item.name == "url" else { return false }
        return pageURL(item.value) != nil
    }

    static func uploadedID(_ value: String?) -> String? {
        guard let value, value.hasPrefix("/api/media/"), value.count == 47,
              let id = UUID(uuidString: String(value.dropFirst(11))) else { return nil }
        return id.uuidString.lowercased()
    }

    static func updatedConferenceLogo(_ current: String?, previousResource: String?, resource: String?) -> String {
        if let current = current?.nonempty, !isAutomaticConferenceLogo(current, resource: previousResource) { return current }
        return conferenceLogo(resource) ?? ""
    }

    private static func pageURL(_ value: String?) -> URL? {
        guard let value = value?.nonempty, value.utf8.count <= 2_000,
              let url = RollappURL.link(value, allowHTTP: true), var components = URLComponents(url: url,
                resolvingAgainstBaseURL: false), components.host?.isEmpty == false else { return nil }
        components.fragment = nil
        return components.url
    }

    private static func siteOrigin(_ value: String?) -> String? {
        guard let page = pageURL(value), let host = page.host, let scheme = page.scheme else { return nil }
        var origin = URLComponents()
        origin.scheme = scheme.lowercased()
        origin.host = host.lowercased()
        if let port = page.port, port != (scheme == "http" ? 80 : 443) { origin.port = port }
        return origin.string
    }

    private static func conferenceLogo(_ value: String?) -> String? {
        guard let origin = siteOrigin(value),
              let encoded = origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(
                CharacterSet(charactersIn: "-._*"))) else { return nil }
        return "https://www.google.com/s2/favicons?domain_url=\(encoded)&sz=128"
    }

    private static func isAutomaticConferenceLogo(_ logo: String?, resource: String?) -> Bool {
        guard let logo = logo?.nonempty, let url = URLComponents(string: logo), url.scheme == "https",
              url.host == "www.google.com", url.path == "/s2/favicons", let items = url.queryItems,
              items.first(where: { $0.name == "sz" })?.value == "128",
              let domain = items.first(where: { $0.name == "domain_url" })?.value else { return false }
        return domain == siteOrigin(resource)
    }

    private static func providerKey(page: URL?, provider: String?, title: String?) -> String? {
        if let host = page?.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")),
           let match = providers.first(where: { $0.hosts.contains { host == $0 || host.hasSuffix(".\($0)") } }) {
            return match.key
        }
        for name in [provider, title].compactMap({ $0 }) {
            let words = name.precomposedStringWithCompatibilityMapping.lowercased().replacingOccurrences(of: "ё", with: "е")
                .split { !$0.isLetter && !$0.isNumber }.map(String.init)
            if let match = providers.first(where: { provider in
                provider.aliases.contains { alias in
                    let parts = alias.split(separator: " ")
                    let compact = parts.joined()
                    return words.joined() == compact || words.indices.contains { index in
                        words.dropFirst(index).prefix(parts.count).joined() == compact
                    }
                }
            }) { return match.key }
        }
        return nil
    }
}

struct NativeEducationLogo: View {
    @EnvironmentObject private var store: RollappStore
    @StateObject private var loader = NativeImageLoader()
    let sources: NativeEducationLogoSources
    let symbol: String
    var iconSize: CGFloat = 20

    private struct LoadKey: Equatable {
        let owner: String?
        let sources: NativeEducationLogoSources
    }

    private var owner: String? {
        if case let .signedIn(account) = store.session { return account.id }
        return nil
    }

    var body: some View {
        Group {
            if let image = loader.image {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: symbol).font(.system(size: iconSize)).foregroundStyle(RollappStyle.muted)
            }
        }
        .task(id: LoadKey(owner: owner, sources: sources)) { [owner] in
            await loader.load(nil, privateImage: nil)
            for candidate in sources.candidates {
                guard !Task.isCancelled else { return }
                if candidate.needsSession {
                    guard let owner else { continue }
                    await loader.load(candidate.url) { url in
                        try await store.educationLogo(url: url, expectedAccountID: owner)
                    }
                } else {
                    await loader.load(candidate.url, privateImage: nil)
                }
                if loader.image != nil { return }
            }
        }
        .accessibilityHidden(true)
    }
}

struct NativeEducationLogoPicker: View {
    @Binding var photo: NativePhotoDraft?
    @Binding var loading: Bool
    let sources: NativeEducationLogoSources
    let section: NativeRecordCollectionSection
    let symbol: String
    let disabled: Bool

    @State private var choice: PhotosPickerItem?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            PhotosPicker(selection: $choice, matching: .images) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12).fill(RollappStyle.secondary)
                    if loading { ProgressView() }
                    else if let photo { Image(uiImage: photo.preview).resizable().scaledToFit() }
                    else { NativeEducationLogo(sources: sources, symbol: symbol, iconSize: 32) }
                }
                .frame(width: 80, height: 80)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
            }
            .buttonStyle(.plain)
            .disabled(disabled || loading)
            .accessibilityIdentifier("education-logo-picker")
            .accessibilityLabel(section == .courses ? "Выбрать логотип курса" : "Выбрать логотип конференции")
            .accessibilityHint("Открывает медиатеку")
            .accessibilityValue(photo == nil ? "" : "Выбрано фото")
            if let error {
                Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
                    .accessibilityIdentifier("education-logo-error")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: choice) {
            guard let choice else { return }
            loading = true
            error = nil
            defer { self.choice = nil; loading = false }
            do {
                guard let data = try await choice.loadTransferable(type: Data.self),
                      let draft = NativePhotoDraft(data: data) else {
                    error = "Выберите изображение размером до 8 МБ."
                    return
                }
                try Task.checkCancellation()
                photo = draft
            } catch is CancellationError {
                return
            } catch {
                self.error = "Не удалось открыть изображение."
            }
        }
    }
}
