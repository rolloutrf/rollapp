import SwiftUI

struct NativeProfileAccountsScreen: View {
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let profileChanged: Bool

    @State private var list: NativeAccountList?
    @State private var isLoading = true
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var pendingID: String?
    @State private var showingPairing = false

    private var actionsDisabled: Bool {
        profileChanged || isLoading || pendingID != nil || store.isSaving || store.isRefreshing
    }

    private var canAdd: Bool {
        guard let list, loadError == nil else { return false }
        return list.accounts.count < min(list.maxAccounts, NativeSessionCredentials.accountLimit)
    }

    var body: some View {
        NativeProfileSectionSurface(title: "Аккаунты", identifier: "native-profile-accounts",
                                    busy: pendingID != nil, showsFooter: canAdd) {
            if profileChanged {
                Text("Сохраните изменения профиля, чтобы переключить аккаунт.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            if let actionError { Text(actionError).foregroundStyle(.red) }
            if let loadError {
                Text(loadError).foregroundStyle(.red)
                Button("Повторить") { Task { await load() } }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
            } else if let list {
                VStack(spacing: 4) {
                    ForEach(list.accounts) { account in accountRow(account) }
                }
                if !canAdd {
                    Text("Чтобы добавить аккаунт, уберите один из сохранённых.")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            } else {
                ProgressView("Загружаем аккаунты…")
            }
        } footer: {
            Button("Добавить аккаунт") { showingPairing = true }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .disabled(actionsDisabled)
                .accessibilityIdentifier("native-profile-accounts-add")
        }
        .task { await load() }
        .sheet(isPresented: $showingPairing, onDismiss: {
            Task { await load() }
        }) {
            RollappSignInScreen(keepingAccountID: accountID)
        }
    }

    @ViewBuilder private func accountRow(_ account: NativeSavedAccount) -> some View {
        if account.active {
            HStack(spacing: RollappStyle.gap) {
                label(account)
                RollappGlyph(symbol: "checkmark").accessibilityHidden(true)
            }
            .padding(.horizontal, 8)
            .frame(minHeight: RollappStyle.control)
            .accessibilityElement(children: .combine)
            .accessibilityValue("Активный аккаунт")
            .accessibilityAddTraits(.isSelected)
            .accessibilityIdentifier("native-profile-accounts-active")
        } else {
            HStack(spacing: RollappStyle.gap) {
                Button { Task { await change(account, removing: false) } } label: {
                    label(account)
                        .padding(.horizontal, 8)
                        .frame(minHeight: RollappStyle.control)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Переключиться на @\(account.username)")
                Button { Task { await change(account, removing: true) } } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Убрать @\(account.username) с этого устройства")
            }
            .disabled(actionsDisabled)
        }
    }

    private func label(_ account: NativeSavedAccount) -> some View {
        HStack(spacing: RollappStyle.gap) {
            AvatarImage(name: account.name, avatarURL: account.avatarUrl, size: 32)
            VStack(alignment: .leading, spacing: 4) {
                Text(account.name).font(RollappStyle.font(18)).lineLimit(1)
                Text("@\(account.username) · \(account.accountType == "business" ? "Бизнес" : "Личный")")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func load() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        do {
            list = try await store.savedAccounts(expectedAccountID: accountID)
        } catch is CancellationError {
            return
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func change(_ account: NativeSavedAccount, removing: Bool) async {
        guard !actionsDisabled else { return }
        pendingID = account.id
        actionError = nil
        defer { pendingID = nil }
        do {
            if removing {
                try await store.removeSavedAccount(account.id, expectedAccountID: accountID)
                await load()
            } else {
                try await store.switchSavedAccount(account.id, expectedAccountID: accountID)
            }
        } catch is CancellationError {
            return
        } catch {
            actionError = error.localizedDescription
            if removing || (error as? RollappAPIRejection)?.code == "SAVED_ACCOUNT_UNAVAILABLE" {
                await load()
            }
        }
    }
}
