import SwiftUI

struct NativePurchaseDestinationScreen: View {
    let destination: NativePurchaseDestination
    let accountID: String
    let saved: (Bool) -> Void
    var priceChanged: () -> Void = {}
    var openReview: ((String, String) -> Void)?

    var body: some View {
        switch destination {
        case let .review(id, title):
            NativePurchaseReviewScreen(id: id, sourceTitle: title, accountID: accountID,
                                       saved: saved, priceChanged: priceChanged)
        case let .subscription(id):
            NativePurchaseSubscriptionScreen(accountID: accountID, subscriptionID: id, saved: saved)
        case let .care(entry):
            NativePurchaseCareScreen(entry: entry, accountID: accountID) { saved(false) }
        case let .need(plan):
            NativePurchaseNeedScreen(accountID: accountID, plan: plan) { saved(false) }
        case let .collaboration(route):
            NativePurchaseCollaborationScreen(route: route, accountID: accountID, saved: { saved(false) },
                openReview: openReview.map { open in { open(route.id, route.title) } })
        }
    }
}

struct NativePurchaseForm<Content: View, Footer: View>: View {
    let title: String
    let subtitle: String?
    let busy: Bool
    let back: () -> Void
    @ViewBuilder let content: () -> Content
    @ViewBuilder let footer: () -> Footer

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 {
                RollappMessagePanel(allowsBackgroundDismissal: false) { width in
                    form(inset: RollappStyle.inset(width))
                }
            } else {
                form(inset: RollappStyle.inset(geometry.size.width))
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .preferredColorScheme(.dark)
        .foregroundStyle(RollappStyle.foreground)
        .interactiveDismissDisabled(busy)
    }

    private func form(inset: CGFloat) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: RollappStyle.gap) {
                Button(action: back) { RollappControl(symbol: "chevron.left", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Назад")
                    .keyboardShortcut(.cancelAction)
                    .disabled(busy)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
                    if let subtitle {
                        Text(subtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(inset)

            ScrollView {
                VStack(alignment: .leading, spacing: 16) { content() }
                    .frame(maxWidth: 640, alignment: .leading)
                    .padding(.horizontal, inset)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .scrollDismissesKeyboard(.interactively)

            HStack(spacing: RollappStyle.gap) { footer() }
                .padding(.horizontal, inset)
                .padding(.bottom, inset)
        }
        .font(RollappStyle.font(18))
    }
}

struct NativePurchaseField<Content: View>: View {
    let label: String
    @ViewBuilder let content: () -> Content

    init(_ label: String, @ViewBuilder content: @escaping () -> Content) {
        self.label = label
        self.content = content
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct NativePurchaseDateField: View {
    let label: String
    @Binding var value: String
    var clearable = false
    @State private var presented = false
    @State private var selection = Date()

    var body: some View {
        NativePurchaseField(label) {
            Button {
                selection = PlanningDateKey.date(value) ?? Date()
                presented = true
            } label: {
                HStack(spacing: RollappStyle.gap) {
                    Text(value.isEmpty ? "Выбрать дату" : NativePurchaseSchedule.dateLabel(value))
                    Spacer(minLength: 0)
                    RollappGlyph(symbol: "calendar")
                }
                .padding(.horizontal, 16)
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(value.isEmpty ? "Дата не выбрана" : NativePurchaseSchedule.dateLabel(value))
        }
        .sheet(isPresented: $presented) {
            NavigationStack {
                ScrollView {
                    DatePicker(label, selection: $selection, displayedComponents: .date)
                        .datePickerStyle(.graphical)
                        .labelsHidden()
                        .environment(\.locale, NativePurchaseSchedule.locale)
                        .frame(maxWidth: 380)
                        .padding(16)
                        .frame(maxWidth: .infinity)
                }
                .navigationTitle(label)
                .navigationBarTitleDisplayMode(.inline)
                .background(RollappStyle.background.ignoresSafeArea())
                .toolbarBackground(.hidden, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Назад") { presented = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Выбрать") {
                            value = PlanningDateKey.string(selection)
                            presented = false
                        }
                    }
                    if clearable && !value.isEmpty {
                        ToolbarItem(placement: .bottomBar) {
                            Button("Очистить дату") {
                                value = ""
                                presented = false
                            }
                        }
                    }
                }
            }
        }
    }
}

extension View {
    func rollappPurchaseInput() -> some View {
        font(RollappStyle.font(18))
            .padding(.horizontal, 16)
            .frame(minHeight: RollappStyle.control)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}

struct NativePurchaseLimitPreview: View {
    struct Previous {
        let dueOn: String
        let currency: String
        let minor: Int
    }

    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let dueOn: String
    let currency: String
    let minor: Int
    var previous: Previous?

    @State private var result: NativePurchaseMonth?
    @State private var loadedMonth: String?
    @State private var failed = false

    private var month: String { String(dueOn.prefix(7)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if loadedMonth == month, let limit = result?.limits.first(where: { $0.currency == currency }) {
                let old = previous.flatMap {
                    $0.dueOn.hasPrefix(month + "-") && $0.currency == currency ? $0.minor : nil
                } ?? 0
                let balance = limit.balance + old - minor
                Text(limit.status(for: balance) + " с учётом этой покупки.")
                    .font(RollappStyle.font(16))
                    .foregroundStyle(balance < 0 ? .orange : RollappStyle.muted)
            } else if failed {
                Text("Не удалось проверить лимит месяца.").font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            }
        }
        .task(id: month) { [month] in
            failed = false
            guard let path = NativePurchasePath.query(NativePurchasePath.month, name: "month", value: month) else { return }
            do {
                let bytes = try await store.nativeData(path: path, expectedAccountID: accountID)
                let decoded = try JSONDecoder().decode(NativePurchaseMonth.self, from: bytes)
                try Task.checkCancellation()
                result = decoded
                loadedMonth = month
            } catch {
                if !Task.isCancelled && !(error is CancellationError) { failed = true }
            }
        }
    }
}
