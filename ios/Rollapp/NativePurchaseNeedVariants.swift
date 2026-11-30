import SwiftUI

struct NativePurchaseNeedVariants: View {
    private struct Comparison: Decodable {
        struct Offer: Decodable, Identifiable {
            let wishId: String
            let status: String
            let quote: NativePurchasePriceWatch.Quote?
            var id: String { wishId }
        }

        let checkedAt: String
        let offers: [Offer]
    }

    private struct Variant: Identifiable {
        let wish: NativePurchaseWishChoice
        let offer: Comparison.Offer?
        let deliveryOn: String?
        let withinBudget: Bool
        let onTime: Bool?
        var id: String { wish.id }

        func rank(neededBy: String) -> Int {
            if offer?.quote == nil { return 3 }
            if !withinBudget || onTime == false { return 2 }
            return !neededBy.isEmpty && onTime == nil ? 1 : 0
        }
    }

    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let needID: String
    let wishes: [NativePurchaseWishChoice]
    let criteria: String
    let neededBy: String
    let preferredWishID: String?
    let budget: Int?
    let selectedWishID: String
    let select: (String) -> Void

    @State private var result: Comparison?
    @State private var attempt = 0
    @State private var checking = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !criteria.isEmpty { Text(criteria).textSelection(.enabled) }
            if !neededBy.isEmpty { Text("Получить к " + NativePurchaseSchedule.dateLabel(neededBy)) }
            Text("Варианты").font(RollappStyle.font(18, weight: 650)).accessibilityAddTraits(.isHeader)
            if wishes.isEmpty {
                Text("Добавьте подходящие товары при редактировании потребности.")
                    .foregroundStyle(RollappStyle.muted)
            } else {
                Button(checking ? "Проверяем…" : "Проверить цены и доставку") { attempt += 1 }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(checking || !NativePurchaseSchedule.needID(needID))
            }
            if let error { Text(error).font(RollappStyle.font(16)).foregroundStyle(.orange) }
            if let checked = NativePurchaseSchedule.checkedAt(result?.checkedAt) {
                Text("Проверено " + checked).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            ForEach(variants) { variant in
                row(variant)
            }
        }
        .task(id: attempt) {
            guard attempt > 0 else { return }
            await compare()
        }
    }

    private var variants: [Variant] {
        let checkDate = NativePurchaseSchedule.instant(result?.checkedAt).map(PlanningDateKey.string)
        let rows = wishes.map { wish in
            let offer = result?.offers.first { $0.wishId == wish.id }
            let latest = offer?.quote?.deliveryDays.flatMap { days in
                checkDate.flatMap { date in NativePurchaseSchedule.add(days: days.max, to: date) }
            }
            return Variant(wish: wish, offer: offer, deliveryOn: latest,
                withinBudget: offer?.quote.flatMap { quote in budget.map { quote.totalMinor <= $0 } } ?? false,
                onTime: neededBy.isEmpty ? nil : latest.map { $0 <= neededBy })
        }
        guard result != nil else { return rows }
        return rows.sorted { left, right in
            let leftRank = left.rank(neededBy: neededBy)
            let rightRank = right.rank(neededBy: neededBy)
            if leftRank != rightRank { return leftRank < rightRank }
            let leftAmount = left.offer?.quote?.totalMinor ?? Int.max
            let rightAmount = right.offer?.quote?.totalMinor ?? Int.max
            if leftAmount != rightAmount { return leftAmount < rightAmount }
            return (left.offer?.quote?.deliveryDays?.max ?? Int.max) < (right.offer?.quote?.deliveryDays?.max ?? Int.max)
        }
    }

    private func row(_ variant: Variant) -> some View {
        let selected = variant.id == selectedWishID
        return VStack(alignment: .leading, spacing: 8) {
            Text(variant.wish.title).font(RollappStyle.font(18, weight: 650))
            if preferredWishID == variant.id { caption("Подошёл раньше") }
            if let quote = variant.offer?.quote {
                Text(quote.amount + " с доставкой · " + quote.store)
                if let day = variant.deliveryOn {
                    caption("Доставка ориентировочно до " + NativePurchaseSchedule.dateLabel(day, includesYear: false))
                } else {
                    caption("Срок доставки не подтверждён")
                }
                caption(variant.withinBudget ? "В бюджете" : "Выше бюджета", warning: !variant.withinBudget)
                if let onTime = variant.onTime {
                    caption(onTime ? "К нужной дате" : "Позже нужной даты", warning: !onTime)
                }
            } else if let status = variant.offer?.status {
                caption(unconfirmed(status))
            }
            Button(selected ? "Выбран" : "Выбрать") { select(selected ? "" : variant.id) }
                .buttonStyle(RollappPageActionStyle(filled: selected))
                .accessibilityLabel("Выбрать " + variant.wish.title)
                .accessibilityAddTraits(selected ? .isSelected : [])
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private func caption(_ label: String, warning: Bool = false) -> some View {
        Text(label).font(RollappStyle.font(13)).foregroundStyle(warning ? .orange : RollappStyle.muted)
    }

    private func unconfirmed(_ status: String) -> String {
        switch status {
        case "no-link": "Добавьте ссылку на товар в желание."
        case "unavailable": "Магазин не ответил на проверку."
        default: "Итог с доставкой не подтверждён."
        }
    }

    private func compare() async {
        guard NativePurchaseSchedule.needID(needID), !checking else { return }
        checking = true
        error = nil
        defer { checking = false }
        do {
            let path = "/api/dashboard/purchase-needs/" + needID + "/compare"
            let data = try await store.nativeJSON(path: path, method: "POST", object: [:], expectedAccountID: accountID)
            let decoded = try JSONDecoder().decode(Comparison.self, from: data)
            try Task.checkCancellation()
            result = decoded
        } catch {
            if !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }
}
