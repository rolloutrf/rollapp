import SwiftUI

struct NativeWishGroupManagement {
    let moveTargets: [WishListInfo]
    let busy: Bool
    let change: (NativeWishGroupMutation) async throws -> Void
}

struct NativeWishGroupMenu: View {
    let group: WishGroupInfo
    let management: NativeWishGroupManagement
    let rename: () -> Void
    @State private var confirmingDisband = false
    @State private var error: String?

    var body: some View {
        Menu {
            Button("Переименовать", systemImage: "pencil", action: rename)
            Menu {
                ForEach(management.moveTargets) { list in
                    Button(list.isGeneral ? "Не отсортированные" : list.title) {
                        submit(.move(group, targetID: list.id))
                    }
                }
            } label: {
                Label("Переместить в список", systemImage: "folder")
            }
            .disabled(management.moveTargets.isEmpty)
            Divider()
            Button("Расформировать", systemImage: "square.stack", role: .destructive) { confirmingDisband = true }
        } label: {
            RollappControl(symbol: "ellipsis")
        }
        .buttonStyle(.plain)
        .disabled(management.busy)
        .accessibilityLabel("Опции группы «\(group.name)»")
        .alert("Расформировать группу «\(group.name)»?", isPresented: $confirmingDisband) {
            Button("Отмена", role: .cancel) {}
            Button("Расформировать", role: .destructive) { submit(.disband(group)) }
        } message: {
            Text("Желания останутся в списке и снова будут показаны отдельно. Сбор закроется, а внесённые роллы останутся в кошельке владельца.")
        }
        .rollappError($error)
    }

    private func submit(_ mutation: NativeWishGroupMutation) {
        Task {
            do { try await management.change(mutation) }
            catch is CancellationError { return }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct NativeWishGroupSurface<Content: View>: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let group: WishGroupInfo
    let count: Int
    var shareToken: String? = nil
    var readOnly = false
    var management: NativeWishGroupManagement? = nil
    @ViewBuilder let content: (CGFloat) -> Content

    @StateObject private var fundraiser = NativeWishFundraiserState()
    @State private var showingFundraiser = false
    @State private var hasOpenedFundraiser = false
    @State private var showingSignIn = false
    @State private var showingWallet = false
    @State private var renaming = false
    @AccessibilityFocusState private var fundraiserFocused: Bool
    @AccessibilityFocusState private var menuFocused: Bool
    @AccessibilityFocusState private var closeFocused: Bool

    private var name: String { group.name }
    private var hasFundraiser: Bool {
        group.space == WishSpace.products.rawValue || group.space == WishSpace.transport.rawValue
    }
    private var context: NativeWishFundraiserContext {
        let accountID: String?
        if case let .signedIn(account) = store.session { accountID = account.id } else { accountID = nil }
        return .init(groupID: group.id, shareToken: shareToken, accountID: accountID, readOnly: readOnly)
    }

    private var groupSubtitle: String {
        if !hasFundraiser { return wishCountLabel(count) }
        guard fundraiser.context == context else { return "Загрузка сбора…" }
        if let data = fundraiser.data { return "Собрано \(NativeRollAmount(data.fundraiser?.raised ?? 0).text)" }
        return fundraiser.readError == nil ? "Загрузка сбора…" : "Сумма недоступна"
    }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    if hasFundraiser {
                        Button(action: openFundraiser) { RollappControl(symbol: "circle.circle", glass: true) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Открыть сбор группы «\(name)»")
                            .accessibilityIdentifier("native-wish-group-fundraiser")
                            .accessibilityFocused($fundraiserFocused)
                            .disabled(renaming || management?.busy == true)
                    } else {
                        RollappControl(symbol: "square.3.layers.3d").accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        if renaming, let management {
                            RollappGroupNameField(title: name, busy: management.busy, identifier: "native-wish-group-name",
                                                  done: endRenaming) { title in
                                try await management.change(.rename(group, title: title))
                            }
                        } else {
                            Text(name).font(RollappStyle.font(18, weight: 600))
                                .lineLimit(1).accessibilityAddTraits(.isHeader)
                                .accessibilityIdentifier("native-wish-group-title")
                        }
                        Text(groupSubtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            .accessibilityIdentifier("native-wish-group-summary")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let management, !renaming {
                        NativeWishGroupMenu(group: group, management: management) { renaming = true }
                            .accessibilityFocused($menuFocused)
                    }
                    Button { dismiss() } label: { RollappControl(symbol: "xmark", glass: true) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Закрыть группу")
                        .accessibilityIdentifier("native-wish-group-back")
                        .accessibilityFocused($closeFocused)
                        .disabled(renaming || management?.busy == true)
                }
                .padding(.horizontal, RollappStyle.inset(width)).padding(.vertical, 8)
                ScrollView {
                    content(width).padding(RollappStyle.inset(width))
                }
                .rollappTransparentScrollEdge(.vertical)
                .accessibilityIdentifier("native-wish-group-scroll")
            }
            .accessibilityHidden(showingFundraiser)
            .overlay {
                if showingFundraiser {
                    NativeWishFundraiserPanel(name: name, wide: width >= 768, context: context, fundraiser: fundraiser,
                                             close: closeFundraiser, signIn: { showingSignIn = true },
                                             openWallet: { showingWallet = true })
                        .id(context.accountID)
                }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: group.wishIds) { previous, current in
            if management != nil, current.count < previous.count { closeFocused = true }
        }
        .task(id: context) { [context] in
            guard hasFundraiser else { return }
            await fundraiser.load(context, using: store)
        }
        .sheet(isPresented: $showingSignIn) { RollappSignInScreen().environmentObject(store) }
        .fullScreenCover(isPresented: $showingWallet) { NativeWalletScreen().environmentObject(store) }
    }

    private func endRenaming() {
        renaming = false
        menuFocused = true
    }

    private func openFundraiser() {
        showingFundraiser = true
        if fundraiser.context == context { fundraiser.restorePending() }
        if hasOpenedFundraiser { Task { [context] in await fundraiser.load(context, using: store) } }
        hasOpenedFundraiser = true
    }

    private func closeFundraiser() {
        guard !fundraiser.busy else { return }
        showingFundraiser = false
        fundraiserFocused = true
    }
}

private struct NativeWishFundraiserPanel: View {
    @EnvironmentObject private var store: RollappStore
    let name: String
    let wide: Bool
    let context: NativeWishFundraiserContext
    @ObservedObject var fundraiser: NativeWishFundraiserState
    let close: () -> Void
    let signIn: () -> Void
    let openWallet: () -> Void

    @State private var editing = false
    @State private var target = ""
    @State private var amount = ""
    @State private var confirmation: UInt64?
    @State private var card: NativeFundraiserDemoCard?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var cardReady = false
    @State private var cardError: String?
    @State private var cardNotice: String?
    @State private var merchant = ""
    @State private var purchaseAmount = ""
    @State private var purchase: NativeFundraiserDemoPurchase?
    @FocusState private var field: Field?

    private enum Field { case target, amount, merchant, purchaseAmount }

    private struct CardSource: Equatable {
        let accountID: String
        let id: String
        let raised: UInt64
        let cardID: String
        let title: String
    }

    private var data: NativeWishFundraiserSnapshot? { fundraiser.context == context ? fundraiser.data : nil }
    private var fund: NativeWishFundraiser? { data?.fundraiser }
    private var pending: NativeFundraiserContribution? { fundraiser.context == context ? fundraiser.pending : nil }
    private var busy: Bool { fundraiser.busy || store.isSaving || store.isRefreshing }
    private var ready: Bool { !busy && !fundraiser.reading && fundraiser.readError == nil }
    private var canEdit: Bool { data?.isOwner == true && !context.readOnly && data?.accountsAvailable != false }
    private var canContribute: Bool {
        !context.readOnly && data?.isOwner != true && context.accountID != nil &&
        ((data?.accountsAvailable != false && fund?.status == .active) || pending != nil)
    }
    private var canSignIn: Bool { !context.readOnly && data?.signedIn == false && fund?.status == .active }
    private var minimumTarget: UInt64 { max(1, fund?.raised ?? 0) }
    private var enteredTarget: UInt64? { NativeWishFundraiser.amount(target).flatMap { $0 >= minimumTarget ? $0 : nil } }
    private var enteredAmount: UInt64? {
        NativeWishFundraiser.amount(amount).flatMap { $0 <= min(data?.balance ?? 0, fund?.remaining ?? 0) ? $0 : nil }
    }
    private var error: String? { fundraiser.storageError ?? fundraiser.mutationError ?? fundraiser.readError }
    private var cardSource: CardSource? {
        guard canEdit, let accountID = context.accountID, let fund, let account = data?.account,
              account.id == fund.id, account.balance == fund.target, let issued = account.card,
              issued.provider == "emulator" else { return nil }
        return .init(accountID: accountID, id: fund.id, raised: account.balance, cardID: issued.id, title: name)
    }
    private var demoPurchaseAmount: UInt64? {
        guard merchant.trimmed.nonempty != nil, merchant.trimmed.utf16.count <= 100 else { return nil }
        return NativeWishFundraiser.amount(purchaseAmount).flatMap { $0 <= (card?.balance ?? 0) ? $0 : nil }
    }

    var body: some View {
        RollappMessagePanel(allowsBackgroundDismissal: !fundraiser.busy, wideWidth: 576,
                           wideBackground: RollappStyle.card, onClose: close) { _ in
            VStack(spacing: 0) {
                header
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if let fund {
                            overview(fund)
                            if !editing && cardSource != nil { cardBody }
                        } else if data != nil && !editing {
                            Text(canEdit ? "Откройте общий сбор для этой группы." : "Для этой группы пока нет сбора.")
                        } else if data == nil && fundraiser.readError == nil {
                            ProgressView("Загрузка сбора…")
                        }
                        if editing { targetField }
                        if canContribute { amountField }
                        if canSignIn { Text("Войдите, чтобы внести роллы.") }
                        if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("native-fundraiser-error") }
                        if let notice = fundraiser.notice { Text(notice).accessibilityIdentifier("native-fundraiser-notice") }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                }
                .rollappTransparentScrollEdge(.vertical)
                .scrollDismissesKeyboard(.interactively)
                .accessibilityIdentifier("native-fundraiser-scroll")
                footer
            }
        }
        .task(id: cardSource) { loadCard() }
        .accessibilityAction(.escape, close)
        .alert(confirmationTitle, isPresented: Binding(get: { confirmation != nil },
                                                       set: { if !$0 { confirmation = nil } })) {
            if let value = confirmation {
                Button(pending == nil ? "Подтвердить взнос" : "Проверить взнос") {
                    Task {
                        await fundraiser.contribute(amount: value, using: store)
                        if fundraiser.pending == nil && fundraiser.mutationError == nil { amount = "" }
                    }
                }
                .disabled(busy)
            }
            Button("Назад", role: .cancel) {}
        } message: {
            if pending != nil {
                Text("Сбор «\(name)». Проверим результат запроса без повторного списания.")
            } else {
                Text("Сбор «\(name)». Роллы поступят на отдельный счёт сбора. Отменить перевод после подтверждения нельзя.")
            }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Сбор роллов").font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
                Text(name).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: close) { RollappControl(symbol: "xmark", glass: true) }
                .buttonStyle(.plain).disabled(fundraiser.busy)
                .accessibilityLabel("Закрыть сбор")
                .accessibilityIdentifier("native-fundraiser-close")
        }
        .padding([.horizontal, .top], 16)
        .padding(.bottom, 8)
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
            let distance = wide ? value.translation.width : value.translation.height
            let cross = wide ? value.translation.height : value.translation.width
            if distance > 70 && abs(cross) < distance / 2 { close() }
        })
    }

    private func overview(_ fund: NativeWishFundraiser) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(fund.status == .completed ? "Цель достигнута" : fund.status == .closed ? "Приостановлен" : "Сбор открыт")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(NativeRollAmount(fund.raised).text).font(RollappStyle.font(24, weight: 600))
                    .accessibilityIdentifier("native-fundraiser-raised")
                Spacer(minLength: 0)
                Text("из \(NativeRollAmount(fund.target).text)").foregroundStyle(RollappStyle.muted)
            }
            ProgressView(value: min(1, Double(fund.raised) / Double(max(1, fund.target))))
                .tint(RollappStyle.primary)
                .accessibilityLabel("Прогресс сбора")
                .accessibilityValue("Собрано \(NativeRollAmount(fund.raised).text) из \(NativeRollAmount(fund.target).text)")
            Text("Участников: \(fund.contributors.formatted()). " + (fund.remaining == 0 ? "Спасибо за поддержку!" : "Осталось \(NativeRollAmount(fund.remaining).text)."))
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text(data?.accountsAvailable == false ? "Счета сборов временно недоступны." : "Новые взносы зачисляются на отдельный счёт сбора в роллах.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if let account = data?.account {
                Text("На счёте \(NativeRollAmount(account.balance).text)")
            }
        }
    }

    private var targetField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Цель сбора, роллы").font(RollappStyle.font(16, weight: 600))
            TextField("Целое число", text: $target).keyboardType(.numberPad)
                .focused($field, equals: .target)
                .onSubmit(saveTarget)
                .accessibilityLabel("Цель сбора, роллы").accessibilityIdentifier("native-fundraiser-target")
                .rollappWishInput().disabled(busy)
            Text("От \(NativeRollAmount(minimumTarget).number) до \(NativeRollAmount(NativeWishFundraiser.maximumTransfer).number) роллов.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private var amountField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Сумма взноса, роллы").font(RollappStyle.font(16, weight: 600))
            TextField("Целое число", text: pending.map { .constant(String($0.amount)) } ?? $amount)
                .keyboardType(.numberPad).focused($field, equals: .amount).onSubmit(confirmContribution)
                .accessibilityLabel("Сумма взноса, роллы").accessibilityIdentifier("native-fundraiser-amount")
                .rollappWishInput().disabled(busy || pending != nil)
            if let balance = data?.balance {
                Text("На балансе \(NativeRollAmount(balance).text). " +
                     (!amount.isEmpty && enteredAmount == nil && pending == nil ?
                      "Укажите целую сумму в пределах баланса и остатка до цели." : "Комиссия — 0 роллов."))
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
    }

    private var confirmationTitle: String {
        if pending != nil { return "Проверить взнос?" }
        return "Внести \(NativeRollAmount(confirmation ?? 0).text)?"
    }

    private var cardBody: some View {
        VStack(alignment: .leading, spacing: 12) {
            RollappFlowLayout {
                HStack(spacing: 8) {
                    RollappGlyph(symbol: "creditcard")
                    Text("Виртуальная карта").font(RollappStyle.font(18, weight: 600))
                }
                Text("Тестовый режим").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            Text("Тестовая карта для пробных покупок на этом устройстве.")
            if let card, let source = cardSource {
                Text("Тестовая карта · \(source.cardID.suffix(8))").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Text("\(NativeRollAmount(card.balance).text) · тестовый баланс").font(RollappStyle.font(18, weight: 600))
                    .accessibilityIdentifier("native-fundraiser-demo-balance")
                if !busy && purchase == nil {
                    Button(action: openWallet) {
                        Text("Открыть «Финансы»").underline()
                            .frame(minHeight: RollappStyle.control)
                    }.buttonStyle(.plain)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Тестовый магазин").font(RollappStyle.font(16, weight: 600))
                    TextField("Название магазина", text: $merchant).focused($field, equals: .merchant)
                        .accessibilityLabel("Тестовый магазин").accessibilityIdentifier("native-fundraiser-demo-merchant")
                        .rollappWishInput()
                    Text("Сумма тестовой покупки, роллы").font(RollappStyle.font(16, weight: 600))
                    TextField("Целое число", text: $purchaseAmount).keyboardType(.numberPad)
                        .focused($field, equals: .purchaseAmount).onSubmit(confirmDemoPurchase)
                        .accessibilityLabel("Сумма тестовой покупки").accessibilityIdentifier("native-fundraiser-demo-amount")
                        .rollappWishInput()
                }
                .disabled(busy || purchase != nil)
                if let purchase { Text("Подтвердить тестовую покупку в «\(purchase.merchant)» на \(NativeRollAmount(purchase.amount).text)?") }
                if !card.purchases.isEmpty {
                    Text("Тестовые покупки").font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                    ForEach(card.purchases) { record in Text("\(record.merchant) · \(NativeRollAmount(record.amount).text)") }
                }
            }
            if let cardError { Text(cardError).foregroundStyle(.red) }
            if let cardNotice { Text(cardNotice) }
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.background, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private var footer: some View {
        RollappSheetFooter {
            VStack(spacing: RollappStyle.gap) {
                if editing || purchase != nil {
                    RollappSheetActionPair(allowsRow: wide && !dynamicTypeSize.isAccessibilitySize) { fundraiserActions }
                } else {
                    fundraiserActions
                }
                if error != nil {
                    action(data == nil ? "Повторить" : "Обновить сбор") {
                        fundraiser.restorePending()
                        Task { await fundraiser.load(context, using: store, clearMutationError: true) }
                    }
                    .disabled(busy || fundraiser.reading)
                }
                if cardError != nil && !cardReady {
                    action("Перечитать карту", run: loadCard).disabled(!ready)
                }
            }
        }
    }

    @ViewBuilder private var fundraiserActions: some View {
        if editing {
            action(fund == nil ? "Открыть сбор" : "Сохранить", primary: true, run: saveTarget)
                .disabled(!ready || enteredTarget == nil)
                .accessibilityIdentifier("native-fundraiser-save")
            action("Отмена") { editing = false; field = nil }.disabled(busy)
                .accessibilityIdentifier("native-fundraiser-cancel")
        } else if canEdit {
            if let fund {
                if purchase != nil {
                    action("Подтвердить покупку", primary: true, run: buyWithDemoCard).disabled(!ready || !cardReady)
                    action("Отмена") { purchase = nil }.disabled(busy)
                } else {
                    if cardSource != nil {
                        action(wide ? "Эмулировать покупку" : "Покупка", primary: true, run: confirmDemoPurchase)
                            .accessibilityLabel("Эмулировать покупку").disabled(!ready || !cardReady || demoPurchaseAmount == nil)
                    } else {
                        action("Изменить цель", run: editTarget).disabled(!ready)
                        if fund.status == .closed {
                            action("Возобновить") {
                                Task { _ = await fundraiser.save(target: fund.target, accepting: true, using: store) }
                            }
                            .disabled(!ready)
                        }
                    }
                }
            } else {
                action("Организовать сбор", primary: true, run: editTarget).disabled(!ready)
                    .accessibilityIdentifier("native-fundraiser-start")
            }
        } else if canContribute {
            action(pending == nil ? "Внести роллы" : "Проверить взнос", primary: true, run: confirmContribution)
                .disabled(busy || fundraiser.reading || fundraiser.storageError != nil ||
                          (pending == nil && (!ready || enteredAmount == nil)))
        } else if canSignIn {
            action("Войти", primary: true, run: signIn)
        }
    }

    private func action(_ title: String, primary: Bool = false, run: @escaping () -> Void) -> some View {
        Button(title, action: run).buttonStyle(RollappPageActionStyle(filled: primary, stretches: true))
    }

    private func editTarget() {
        target = fund.map { String($0.target) } ?? ""
        editing = true
        field = .target
    }

    private func saveTarget() {
        guard editing, ready, let target = enteredTarget else { return }
        field = nil
        Task { if await fundraiser.save(target: target, accepting: fund?.accepting, using: store) { editing = false } }
    }

    private func confirmContribution() {
        guard canContribute, !busy, !fundraiser.reading, fundraiser.storageError == nil,
              let value = pending?.amount ?? (ready ? enteredAmount : nil) else { return }
        field = nil
        confirmation = value
    }

    private func loadCard() {
        cardReady = false
        cardError = nil
        guard let source = cardSource, let fund, let account = data?.account else { card = nil; return }
        do {
            card = try NativeFundraiserCardSandbox.issue(accountID: source.accountID, fund: fund, account: account, title: name)
            cardReady = true
        } catch {
            card = nil
            cardError = "Не удалось загрузить тестовую карту."
        }
    }

    private func confirmDemoPurchase() {
        guard ready, cardReady, purchase == nil, let amount = demoPurchaseAmount else { return }
        field = nil
        cardNotice = nil
        purchase = .init(id: UUID(), merchant: merchant.trimmed, amount: amount)
    }

    private func buyWithDemoCard() {
        guard ready, cardReady, let purchase, let source = cardSource else { return }
        do {
            card = try NativeFundraiserCardSandbox.purchase(accountID: source.accountID, fundraiserID: source.id, intent: purchase)
            self.purchase = nil
            purchaseAmount = ""
            cardError = nil
            cardNotice = "Тестовая покупка выполнена."
        } catch { cardError = error.localizedDescription }
    }
}
