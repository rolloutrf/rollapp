import SwiftUI
import UIKit

struct NativeProfileInvitesScreen: View {
    let accountID: String
    @EnvironmentObject private var store: RollappStore
    @FocusState private var editingEmail: Bool

    @State private var email = ""
    @State private var invitations: [Invitation] = []
    @State private var readingHistory = true
    @State private var historyError: String?
    @State private var deliveryError: String?
    @State private var deliveryNotice: String?
    @State private var sending: Delivery?
    @State private var copied: CopyFeedback?
    @State private var historyTask: Task<Void, Never>?

    private struct History: Decodable { let invites: [Invitation] }

    private struct Invitation: Decodable, Identifiable {
        let id: UUID
        let email: String
        let createdAt: String?
        let expiresAt: String?
        let status: String
        let canResend: Bool?
        let copyUrl: String?

        var presentation: (title: String, symbol: String?) {
            switch status {
            case "pending": ("Отправляется", "clock")
            case "sent": ("Отправлено", "paperplane")
            case "failed": ("Ошибка отправки", "exclamationmark.circle")
            case "expired": ("Истекло", "timer")
            case "accepted": ("Принято", "checkmark")
            default: (status, nil)
            }
        }

        var dateLabel: String? {
            let isSent = status == "sent"
            guard let date = nativeProfileTimestamp(isSent ? expiresAt : createdAt) else { return nil }
            let formatted = date.formatted(.dateTime.day(.twoDigits).month(.twoDigits).year()
                .locale(Locale(identifier: "ru_RU")))
            return (isSent ? "до " : "создано ") + formatted
        }

        var link: String? {
            guard status == "sent", let copyUrl, let url = URL(string: copyUrl), RollappURL.isFirstParty(url)
            else { return nil }
            return copyUrl
        }
    }

    private struct HistoryRow: Identifiable {
        let invitation: Invitation
        let offersResend: Bool
        var id: UUID { invitation.id }
    }

    private enum Delivery {
        case new(String)
        case resend(Invitation)

        var id: UUID? {
            if case let .resend(invite) = self { invite.id } else { nil }
        }
    }

    private struct CopyFeedback {
        let id: UUID
        let message: String
    }

    private var hasAccess: Bool {
        guard case let .signedIn(account) = store.session, account.id == accountID else { return false }
        return account.canInvite == true
    }

    private var busy: Bool { sending != nil || store.isSaving || store.isRefreshing }

    private var visibleInvitations: [HistoryRow] {
        var seen = Set<String>()
        return invitations.compactMap { invite in
            let latest = seen.insert(invite.email).inserted
            if !latest, ["failed", "expired"].contains(invite.status) { return nil }
            return HistoryRow(invitation: invite, offersResend: latest && invite.canResend != false &&
                              ["sent", "failed", "expired"].contains(invite.status))
        }
    }

    var body: some View {
        NativeProfileSectionSurface(title: "Инвайты", identifier: "native-profile-invites",
                                    busy: sending != nil, showsFooter: hasAccess) {
            if hasAccess {
                VStack(alignment: .leading, spacing: 24) {
                    form
                    history
                }
            } else {
                Text("Нет права отправлять приглашения").font(RollappStyle.font(18))
            }
        } footer: {
            Button(sendTitle, action: sendNew)
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || email.trimmed.isEmpty)
                .accessibilityLabel("Отправить приглашение")
                .accessibilityIdentifier("native-profile-invites-send")
            if historyError != nil {
                Button(action: reload) { RollappControl(symbol: "arrow.clockwise") }
                    .buttonStyle(.plain)
                    .disabled(busy)
                    .accessibilityLabel("Обновить историю")
                    .accessibilityIdentifier("native-profile-invites-retry")
            }
        }
        .onAppear(perform: reload)
        .onDisappear { historyTask?.cancel() }
        .onChange(of: hasAccess) {
            if hasAccess {
                reload()
            } else {
                historyTask?.cancel()
                invitations = []
                copied = nil
                deliveryError = nil
                deliveryNotice = nil
                historyError = nil
                email = ""
            }
        }
    }

    private var sendTitle: String {
        if sending != nil, sending?.id == nil { return "Отправляем…" }
        return historyError == nil ? "Отправить приглашение" : "Отправить"
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading("Новое приглашение")
            VStack(alignment: .leading, spacing: 8) {
                Text("Email получателя").font(RollappStyle.font(16, weight: 600))
                TextField("", text: $email)
                    .font(RollappStyle.font(18))
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.send)
                    .onSubmit(sendNew)
                    .focused($editingEmail)
                    .disabled(sending != nil)
                    .padding(.horizontal, 14)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    .accessibilityLabel("Email получателя")
                    .accessibilityIdentifier("native-profile-invites-email")
                Text("Одноразовая ссылка действует до 10 дней. Для регистрации нужен Яндекс ID.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            if let deliveryError {
                Text(deliveryError).font(RollappStyle.font(18)).foregroundStyle(.red)
                    .accessibilityIdentifier("native-profile-invites-delivery-error")
            }
            if let deliveryNotice {
                Text(deliveryNotice).font(RollappStyle.font(18))
                    .accessibilityIdentifier("native-profile-invites-delivered")
            }
        }
    }

    private var history: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading("История приглашений")
            if readingHistory {
                ProgressView("Загружаем историю…").font(RollappStyle.font(18))
            }
            if let historyError {
                Text(historyError).font(RollappStyle.font(18)).foregroundStyle(.red)
                    .accessibilityIdentifier("native-profile-invites-history-error")
            } else if !readingHistory, invitations.isEmpty {
                Text("Приглашений пока нет.").font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            }
            if !visibleInvitations.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Divider()
                    ForEach(visibleInvitations) { item in
                        row(item)
                        Divider()
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Приглашения")
            }
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func row(_ item: HistoryRow) -> some View {
        let invite = item.invitation
        let status = invite.presentation
        return VStack(alignment: .leading, spacing: RollappStyle.gap) {
            HStack(spacing: RollappStyle.gap) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: invite.email).font(RollappStyle.font(18))
                        .fixedSize(horizontal: false, vertical: true)
                    metadata(for: invite)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if invite.link != nil || item.offersResend {
                    Menu {
                        if invite.link != nil {
                            Button("Скопировать ссылку", systemImage: "link") { copy(invite) }
                        }
                        if item.offersResend {
                            Button("Отправить снова", systemImage: "arrow.clockwise") { deliver(.resend(invite)) }
                        }
                    } label: {
                        if sending?.id == invite.id {
                            ProgressView().frame(width: RollappStyle.control, height: RollappStyle.control)
                        } else {
                            RollappGlyph(symbol: "ellipsis")
                                .frame(width: RollappStyle.control, height: RollappStyle.control)
                                .contentShape(Rectangle())
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                    .accessibilityLabel("Действия с приглашением — \(invite.email), \(status.title)")
                    .accessibilityIdentifier("native-profile-invite-actions-\(invite.id.uuidString.lowercased())")
                }
            }
            if let copied, copied.id == invite.id {
                Text(copied.message).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .padding(.vertical, 12)
    }

    @ViewBuilder
    private func metadata(for invite: Invitation) -> some View {
        let status = invite.presentation
        let state = HStack(spacing: 4) {
            if let symbol = status.symbol {
                Image(systemName: symbol).accessibilityHidden(true)
            }
            Text(status.title)
        }
        .foregroundStyle(invite.status == "failed" ? .red : RollappStyle.muted)

        if let date = invite.dateLabel {
            let dateLabel = Text(date).foregroundStyle(RollappStyle.muted)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: RollappStyle.gap) {
                    state
                    Text("·").foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
                    dateLabel
                }
                .fixedSize(horizontal: true, vertical: false)
                VStack(alignment: .leading, spacing: 4) {
                    state
                    dateLabel
                }
            }
            .font(RollappStyle.font(13))
        } else {
            state.font(RollappStyle.font(13))
        }
    }

    private func reload() {
        guard hasAccess, sending == nil else { return }
        historyTask?.cancel()
        historyTask = Task { await readHistory() }
    }

    private func readHistory() async {
        guard hasAccess, !Task.isCancelled else { return }
        historyError = nil
        readingHistory = true
        do {
            let data = try await store.nativeData(path: "/api/me/invites", expectedAccountID: accountID)
            let history = try JSONDecoder().decode(History.self, from: data)
            guard hasAccess, !Task.isCancelled else { return }
            invitations = history.invites
        } catch {
            guard hasAccess, !Task.isCancelled else { return }
            if case RollappAPIError.response(403, _) = error {
                invitations = []
                copied = nil
            }
            historyError = error is DecodingError ? RollappAPIError.invalidResponse.localizedDescription
                : error.localizedDescription
        }
        readingHistory = false
    }

    private func sendNew() {
        guard hasAccess, !busy, !email.trimmed.isEmpty else { return }
        let address = email.trimmed
        guard address.utf16.count <= 160,
              address.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) != nil else {
            deliveryError = "Укажите корректный email"
            deliveryNotice = nil
            editingEmail = true
            return
        }
        deliver(.new(address))
    }

    private func deliver(_ delivery: Delivery) {
        guard hasAccess, !busy else { return }
        historyTask?.cancel()
        editingEmail = false
        sending = delivery
        deliveryError = nil
        deliveryNotice = nil
        copied = nil
        Task {
            defer { sending = nil }
            do {
                switch delivery {
                case let .new(address):
                    _ = try await store.nativeJSON(path: "/api/me/invites", method: "POST",
                                                   object: ["email": address], expectedAccountID: accountID)
                    guard hasAccess else { return }
                    email = ""
                    deliveryNotice = "Приглашение отправлено."
                case let .resend(invite):
                    _ = try await store.nativeJSON(path: "/api/me/invites/\(invite.id.uuidString.lowercased())/resend",
                                                   method: "POST", object: nil, expectedAccountID: accountID)
                    guard hasAccess else { return }
                    deliveryNotice = "Новое приглашение отправлено."
                }
            } catch {
                guard hasAccess else { return }
                deliveryError = error.localizedDescription
            }
            await readHistory()
        }
    }

    private func copy(_ invitation: Invitation) {
        guard hasAccess, !busy, let link = invitation.link else { return }
        guard let expiration = nativeProfileTimestamp(invitation.expiresAt), expiration > Date() else {
            copied = .init(id: invitation.id, message: "Срок действия ссылки истёк.")
            return
        }
        UIPasteboard.general.string = link
        copied = .init(id: invitation.id, message: "Ссылка скопирована.")
    }
}

struct NativeTelegramWaitlistScreen: View {
    let accountID: String
    @EnvironmentObject private var store: RollappStore

    private struct Waitlist: Decodable {
        struct Entry: Decodable, Identifiable {
            let username: String
            let requestedAt: String
            var id: String { username }
        }

        let entries: [Entry]
    }

    @State private var entries: [Waitlist.Entry]?
    @State private var failure: String?
    @State private var copiedUsername: String?
    @State private var attempt = 0

    private var hasAccess: Bool {
        guard case let .signedIn(account) = store.session, account.id == accountID else { return false }
        return account.canViewTelegramWaitlist == true
    }

    var body: some View {
        NativeProfileSectionSurface(title: "Заявки из Telegram", identifier: "native-profile-telegram-waitlist",
                                    busy: false, showsFooter: failure != nil && hasAccess) {
            if !hasAccess {
                Text("Нет доступа к заявкам из Telegram").font(RollappStyle.font(18))
            } else if let failure {
                Text(failure).font(RollappStyle.font(18)).foregroundStyle(.red)
            } else if let entries {
                if entries.isEmpty {
                    Text("Пока никто не оставил Telegram.").font(RollappStyle.font(18))
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        Divider()
                        ForEach(entries) { entry in
                            row(entry)
                            Divider()
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Заявки с главной страницы")
                }
            } else {
                ProgressView("Загружаем заявки…").font(RollappStyle.font(18))
            }
        } footer: {
            Button("Повторить") {
                failure = nil
                attempt += 1
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .accessibilityIdentifier("native-profile-telegram-retry")
        }
        .task(id: ReadKey(attempt: attempt, hasAccess: hasAccess)) { await load() }
    }

    private struct ReadKey: Equatable {
        let attempt: Int
        let hasAccess: Bool
    }

    private func row(_ entry: Waitlist.Entry) -> some View {
        let time = nativeProfileTimestamp(entry.requestedAt)?.formatted(.dateTime.day().month(.abbreviated)
            .year().hour().minute().locale(Locale(identifier: "ru_RU"))) ?? entry.requestedAt
        return VStack(alignment: .leading, spacing: 4) {
            Button {
                guard hasAccess else { return }
                UIPasteboard.general.string = "@" + entry.username
                copiedUsername = entry.username
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: "@" + entry.username).font(RollappStyle.font(18)).underline()
                    Text(time).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("@\(entry.username), \(time)")
            .accessibilityHint("Копирует имя пользователя Telegram")
            .accessibilityIdentifier("native-profile-telegram-\(entry.username)")
            if copiedUsername == entry.username {
                Text("Имя пользователя скопировано.").font(RollappStyle.font(13))
                    .foregroundStyle(RollappStyle.muted)
                    .padding(.bottom, 8)
            }
        }
    }

    private func load() async {
        guard hasAccess else {
            entries = nil
            copiedUsername = nil
            failure = nil
            return
        }
        do {
            let data = try await store.nativeData(path: "/api/me/telegram-waitlist", expectedAccountID: accountID)
            let waitlist = try JSONDecoder().decode(Waitlist.self, from: data)
            guard hasAccess, !Task.isCancelled else { return }
            entries = waitlist.entries
        } catch {
            guard hasAccess, !Task.isCancelled else { return }
            entries = nil
            copiedUsername = nil
            failure = error is DecodingError ? RollappAPIError.invalidResponse.localizedDescription
                : error.localizedDescription
        }
    }
}

struct NativeProfileSectionSurface<Content: View, Footer: View>: View {
    let title: String
    let identifier: String
    let busy: Bool
    let showsFooter: Bool
    @ViewBuilder let content: () -> Content
    @ViewBuilder let footer: () -> Footer
    @Environment(\.rollappTemporalFieldLayout) private var layout
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if layout.compact { heading }
                content()
            }
            .frame(maxWidth: 688, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .rollappTransparentScrollEdge(.vertical)
        .accessibilityIdentifier(identifier + "-scroll")
        .safeAreaInset(edge: .top, spacing: 0) {
            if !layout.compact {
                HStack(spacing: RollappStyle.gap) {
                    back
                    heading
                    Spacer(minLength: 0)
                }
                .padding([.horizontal, .top], 16)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if layout.compact || showsFooter {
                HStack(spacing: RollappStyle.gap) {
                    if layout.compact { back }
                    if showsFooter { footer() } else { Spacer(minLength: 0) }
                }
                .padding(16)
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationBarBackButtonHidden()
        .toolbar(.hidden, for: .navigationBar)
        .interactiveDismissDisabled(busy)
    }

    private var heading: some View {
        Text(title).font(RollappStyle.font(24, weight: 600))
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(identifier + "-title")
    }

    private var back: some View {
        Button { dismiss() } label: { RollappControl(symbol: "arrow.left", glass: true) }
            .buttonStyle(.plain)
            .disabled(busy)
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel("Назад")
            .accessibilityIdentifier(identifier + "-back")
    }
}

func nativeProfileTimestamp(_ value: String?) -> Date? {
    guard let value else { return nil }
    return (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
        ?? (try? Date(value, strategy: .iso8601))
}
