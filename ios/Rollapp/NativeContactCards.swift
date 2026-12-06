import SwiftUI
import UIKit

func copyContactLink(_ url: URL) {
    UIPasteboard.general.url = url
    UIAccessibility.post(notification: .announcement, argument: "Ссылка скопирована")
}

enum NativeContactStyle {
    // Matches the company palette in src/modules/profile/profile-card-accent.js.
    private static let accents: [UInt32] = [0x9b72e8, 0x5b8def, 0x43bd83, 0xe66a8f, 0xf2a65a, 0x49a7a1, 0x7d83ea]

    static let categories: [(id: String, name: String)] = [
        ("Analytics", "Аналитика"), ("Business Development", "BizDev"), ("CEO", "CEO"),
        ("Coach", "Коучинг"), ("Design", "Дизайн"), ("Development", "Разработка"),
        ("Editor", "Редактура"), ("Founder", "Основатели"), ("Government", "Госсектор"),
        ("HR", "HR"), ("Investor", "Инвестиции"), ("Management", "Управление"),
        ("Marketing", "Маркетинг"), ("Product", "Продукт"), ("Project", "Проекты"),
        ("PR", "PR"), ("Strategy", "Стратегия"), ("Tracker", "Трекинг"),
    ]

    static func category(_ value: String) -> String { categories.first { $0.id == value }?.name ?? value }

    static func accent(_ company: String) -> Color {
        let index = company.unicodeScalars.reduce(0) { ($0 + Int($1.value)) % accents.count }
        return color(accents[index])
    }

    static func color(_ value: UInt32) -> Color {
        Color(red: Double(value >> 16) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}

struct NativeContactLinkPresentation {
    let label: String
    let mark: String
    let color: Color
    let isSocial: Bool

    init(url: URL, authoredLabel: String = "") {
        let host = url.host()?.lowercased() ?? ""
        let supplied = authoredLabel.trimmed.lowercased()
        let rollapp = host == RollappURL.host || host.hasSuffix("." + RollappURL.host)
        let info: (String, String, UInt32)
        var social = true
        switch (host, supplied) {
        case _ where rollapp || supplied.contains("роллапп") || supplied.contains("rollapp"):
            info = ("Роллапп", "Р", 0x8b9299)
        case _ where Self.matches(host, ["facebook.com", "fb.com"]) || supplied == "fb" || supplied.contains("facebook"):
            info = ("Facebook", "f", 0x1877f2)
        case _ where Self.matches(host, ["linkedin.com"]) || supplied.contains("linkedin"):
            info = ("LinkedIn", "in", 0x0a66c2)
        case _ where Self.matches(host, ["t.me", "telegram.me", "telegram.org"]) || supplied == "tg" || supplied.contains("telegram"):
            info = ("Telegram", "TG", 0x229ed9)
        case _ where Self.matches(host, ["instagram.com"]) || supplied.contains("insta"):
            info = ("Instagram", "IG", 0xd94680)
        case _ where Self.matches(host, ["x.com", "twitter.com"]) || supplied == "x" || supplied.contains("twitter"):
            info = ("X", "X", 0x8b9299)
        case _ where Self.matches(host, ["vk.com", "vkontakte.ru"]) || supplied == "vk" || supplied.contains("вконтакте") || supplied.contains("vkontakte"):
            info = ("VK", "VK", 0x2787f5)
        default:
            let domain = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
            info = (authoredLabel.nonempty ?? String(domain.prefix(40)).nonempty ?? "Сайт", "↗", 0x6f7f8f)
            social = false
        }
        (label, mark) = (info.0, info.1)
        color = NativeContactStyle.color(info.2)
        isSocial = social
    }

    private static func matches(_ host: String, _ domains: [String]) -> Bool {
        domains.contains { host == $0 || host.hasSuffix("." + $0) }
    }
}

struct NativeContactNotes: View {
    let source: String
    let accent: Color
    let followLink: (URL) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Заметки").font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
            if source.trimmed.isEmpty {
                Text("В исходной заметке только основные данные контакта.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            } else {
                let blocks = source.replacingOccurrences(of: "\r\n", with: "\n")
                    .split(separator: #/\n{2,}/#).map { String($0).trimmed }.filter { !$0.isEmpty }
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(blocks.indices, id: \.self) { index in
                        let block = blocks[index]
                        if let heading = block.firstMatch(of: #/^#{1,3}[^\S\n]+([^\n]+)(?:\n([\s\S]*))?$/#) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(heading.output.1).font(RollappStyle.font(16, weight: 680))
                                    .accessibilityAddTraits(.isHeader)
                                if let body = heading.output.2 { paragraph(String(body)) }
                            }
                        } else {
                            paragraph(block)
                        }
                    }
                }
            }
        }
        .environment(\.openURL, OpenURLAction { url in
            followLink(url)
            return .handled
        })
    }

    private func paragraph(_ source: String) -> some View {
        Text(Self.linkedText(source))
            .font(RollappStyle.font(18))
            .foregroundStyle(.primary.opacity(0.7))
            .tint(accent)
            .textSelection(.enabled)
    }

    private static func linkedText(_ source: String) -> AttributedString {
        var result = AttributedString()
        var start = source.startIndex
        for match in source.matches(of: #/(?i)https?:\/\/[^\s)<>]+/#) {
            result += AttributedString(String(source[start..<match.range.lowerBound]))
            let matched = source[match.range]
            let address = matched.dropLast(matched.reversed().prefix { ".,;:".contains($0) }.count)
            var link = AttributedString(String(address))
            if var components = URLComponents(string: String(address)) {
                components.scheme = components.scheme?.lowercased()
                link.link = RollappURL.link(components.string, allowHTTP: true)
            }
            result += link
            result += AttributedString(String(matched[address.endIndex...]))
            start = match.range.upperBound
        }
        result += AttributedString(String(source[start...]))
        return result
    }
}

struct NativeContactGridCard: View {
    let contact: NativeContact
    let compact: Bool
    let ownerAddress: String?
    let proximity: String?
    let open: () -> Void
    let linkAction: (URL) -> Void
    var changeFavorite: (() -> Void)?
    var favoritePending = false

    var body: some View {
        let accent = NativeContactStyle.accent(contact.company)
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                summary(accent)
                    .padding(compact ? 7 : 8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(["Открыть контакт \(contact.name)", proximity].compactMap { $0 }.joined(separator: ", "))
            .accessibilityIdentifier("native-contact-open-\(contact.id)")
            if changeFavorite != nil || contact.hasNotes || !links.isEmpty {
                Rectangle().fill(RollappStyle.border.opacity(0.45)).frame(height: 1)
                    .accessibilityHidden(true)
                footer
                    .padding(.horizontal, compact ? 6 : 8)
                    .padding(.top, 9)
                    .padding(.bottom, 4)
            }
        }
        .rollappContactCardFrame(compact: compact, accent: accent)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-contact-card-\(contact.id)")
    }

    private func summary(_ accent: Color) -> some View {
        VStack(alignment: .leading, spacing: compact ? 13 : 18) {
            HStack(alignment: .top, spacing: compact ? 9 : 12) {
                NativeContactAvatar(contact: contact, size: compact ? 54 : 60, ownerAddress: ownerAddress)
                    .accessibilityHidden(true)
                if !contact.category.isEmpty {
                    Text(NativeContactStyle.category(contact.category))
                        .font(RollappStyle.font(13, weight: 650)).lineLimit(1)
                        .foregroundStyle(accent)
                        .padding(.horizontal, compact ? 7 : 9)
                        .frame(minHeight: compact ? 26 : 28)
                        .background(accent.opacity(0.14), in: Capsule())
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(contact.name).font(RollappStyle.font(compact ? 16 : 18, weight: 680)).lineLimit(2, reservesSpace: false)
                if !contact.company.isEmpty {
                    Label(contact.company, systemImage: "building.2")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(2)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(contact.role.nonempty ?? (contact.hasNotes ? "Есть заметки" : "Роль не указана"))
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(2)
                if let proximity {
                    Label(proximity, systemImage: "mappin")
                        .font(RollappStyle.font(13, weight: 600)).foregroundStyle(accent)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(minHeight: compact ? 36 : 42, alignment: .topLeading)
        }
        .padding(.bottom, compact ? 4 : 8)
    }

    private var links: [(id: UUID, url: URL, label: String)] {
        contact.links.compactMap { link in
            RollappURL.link(link.url, allowHTTP: true).map { (link.id, $0, link.label) }
        }
    }

    private var footer: some View {
        HStack(alignment: .bottom, spacing: RollappStyle.gap) {
            if let changeFavorite {
                NativeContactFavorite(name: contact.name, favorite: contact.favorite, pending: favoritePending,
                                      size: 28, action: changeFavorite)
                    .accessibilityIdentifier("native-contact-favorite-\(contact.id)")
            }
            RollappFlowLayout {
                if contact.hasNotes {
                    Button("Заметки", action: open).font(RollappStyle.font(13))
                        .frame(minHeight: 36).foregroundStyle(RollappStyle.muted)
                }
                ForEach(links, id: \.id) { link in
                    NativeContactSocialButton(url: link.url, label: link.label, contactName: contact.name,
                                              compact: compact, action: linkAction)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
    }
}

struct NativeContactFavorite: View {
    @Environment(\.isEnabled) private var enabled
    let name: String
    let favorite: Bool
    let pending: Bool
    let size: CGFloat
    let action: () -> Void

    var body: some View {
        let accent = NativeContactStyle.color(0xf6c453)
        Button(action: action) {
            Group {
                if pending { ProgressView().controlSize(.small) }
                else {
                    Image(systemName: favorite ? "star.fill" : "star")
                        .font(.system(size: size == RollappStyle.control ? 20 : 14))
                }
            }
            .foregroundStyle(favorite && enabled ? accent : RollappStyle.muted)
            .frame(width: size, height: size)
            .background(favorite && enabled ? accent.opacity(0.12) : RollappStyle.card, in: Circle())
            .overlay(Circle().strokeBorder(favorite && enabled ? accent.opacity(0.46) : RollappStyle.border))
            .frame(minWidth: 36, minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(pending)
        .accessibilityLabel(favorite ? "Убрать \(name) из избранного" : "Добавить \(name) в избранное")
        .accessibilityAddTraits(favorite ? .isSelected : [])
    }
}

struct NativeContactSocialButton: View {
    let url: URL
    let label: String
    let contactName: String
    let compact: Bool
    let action: (URL) -> Void

    var body: some View {
        let platform = NativeContactLinkPresentation(url: url, authoredLabel: label)
        let internalDestination = NativeDocumentDestination(url.absoluteString) != nil
        Button { action(url) } label: {
            HStack(spacing: 6) {
                Text(platform.mark).font(RollappStyle.font(11, weight: 800))
                    .frame(minWidth: 16, minHeight: 16)
                    .background(platform.color, in: .rect(cornerRadius: 5))
                if !compact {
                    Text(platform.label).font(RollappStyle.font(13, weight: 650)).lineLimit(1)
                        .frame(maxWidth: 70)
                }
            }
            .foregroundStyle(RollappStyle.foreground)
            .padding(.horizontal, compact ? 6 : 8)
            .frame(height: 30)
            .background(platform.color.opacity(0.10), in: Capsule())
            .overlay(Capsule().strokeBorder(platform.color.opacity(0.30)))
            .frame(minWidth: 36, minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(internalDestination ? "\(platform.label): \(contactName)" : "Скопировать ссылку \(platform.label) · \(contactName)")
    }
}
