import SwiftUI

/// The same edition as the public pages, available before pairing and offline.
struct NativeAppInformation: View {
    enum Page: String, CaseIterable, Identifiable {
        case privacy, support

        var id: String { rawValue }
        var label: String {
            guard let info = NativeAppInformation.information else {
                return self == .privacy ? "Конфиденциальность" : "Поддержка"
            }
            return self == .privacy ? info.privacy.title : info.support.title
        }
    }

    private struct Information: Decodable {
        struct Document: Decodable {
            struct Section: Decodable {
                let heading: String
                let text: String
            }

            let title: String
            let intro: String
            let sections: [Section]
        }

        let email: String
        let publisher: String
        let updated: String
        let privacyApproved: Bool
        let privacy: Document
        let support: Document
    }

    private static let information: Information? = {
        guard let url = Bundle.main.url(forResource: "ios-information", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Information.self, from: data)
    }()

    let page: Page

    var body: some View {
        NativeProfileSectionSurface(title: page.label, identifier: "ios-" + page.rawValue,
                                    busy: false, showsFooter: false) {
            if let info = Self.information {
                let document = page == .privacy ? info.privacy : info.support
                if page == .privacy && (!info.privacyApproved || info.publisher.trimmed.isEmpty) {
                    Text("Предварительная редакция").foregroundStyle(RollappStyle.muted)
                }
                Text(verbatim: info.updated).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Text(verbatim: document.intro)
                if page == .support { contact(info) }
                ForEach(document.sections, id: \.heading) { section in
                    VStack(alignment: .leading, spacing: RollappStyle.gap) {
                        Text(verbatim: section.heading).font(RollappStyle.font(20, weight: 600))
                            .accessibilityAddTraits(.isHeader)
                        Text(verbatim: section.text)
                    }
                }
                if page == .privacy { contact(info) }
            } else {
                Text("Не удалось прочитать документ. Обновите приложение и попробуйте снова.")
            }
        } footer: { EmptyView() }
        .font(RollappStyle.font(18))
    }

    @ViewBuilder private func contact(_ info: Information) -> some View {
        if !info.publisher.isEmpty { Text(verbatim: info.publisher) }
        Text(verbatim: info.email).textSelection(.enabled)
        Button("Скопировать почту") { UIPasteboard.general.string = info.email }
            .buttonStyle(RollappPageActionStyle(stretches: true))
            .accessibilityIdentifier("ios-copy-support-email")
    }
}
