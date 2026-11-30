import SwiftUI

struct NativePurchaseScheduleView: View {
    let schedule: NativePurchaseSchedule
    let today: String
    let wide: Bool
    let open: (NativePurchaseDestination) -> Void

    @State private var expandedForecast = false
    @State private var expandedOverdue = false
    @State private var expandedUpcoming = false

    var body: some View {
        if !schedule.priceNotices.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                heading("Цена уложилась в бюджет")
                ForEach(schedule.priceNotices) { plan in
                    if let notice = plan.priceWatch?.notice {
                        NativePurchasePriceNotice(title: plan.title, quote: notice) {
                            open(.review(id: plan.id, title: plan.title))
                        }
                    }
                }
            }
        }

        let forecast = schedule.forecast(from: today)
        if !forecast.groups.isEmpty {
            forecastSection(forecast)
        }

        let plans = schedule.orderedPlans
        if plans.isEmpty {
            RollappEmptyState(symbol: "list.clipboard", title: "Планов пока нет",
                              message: "Запланируйте покупку из меню желания.", compact: true)
                .frame(maxWidth: .infinity)
        } else {
            let overdue = plans.filter { $0.dueOn < today }
            let upcoming = plans.filter { $0.dueOn >= today }
            if !overdue.isEmpty {
                planList("Просроченные пересмотры", overdue, expanded: $expandedOverdue, overdue: true)
            }
            if !upcoming.isEmpty {
                planList("Ближайшие планы", upcoming, expanded: $expandedUpcoming)
            }
        }

        if !schedule.activeSubscriptions.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Divider()
                heading("Подписки и продления")
                ForEach(schedule.activeSubscriptions) { subscription in
                    row(subscription.title, details:
                        (subscription.trial ? "Первое списание " : "Списание ")
                        + NativePurchaseSchedule.dateLabel(subscription.chargeOn) + " · " + subscription.amount,
                        label: "Открыть подписку: " + subscription.title) {
                        open(.subscription(subscription.id))
                    }
                }
            }
        }

        if let records = schedule.purchaseCollaborations, !records.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Divider()
                heading("Общие покупки и запросы")
                ForEach(records) { record in
                    row(record.title, details: record.summary, label: "Общая покупка: " + record.title) {
                        let canReview = schedule.purchasePlans.contains { $0.id == record.id }
                        open(.collaboration(.init(record: record, canReview: canReview)))
                    }
                }
            }
        }
    }

    private func forecastSection(_ forecast: NativePurchaseSchedule.Forecast) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            heading("Деньги на 30 дней")
            Text("\(NativePurchaseSchedule.dateLabel(today, includesYear: false)) – \(NativePurchaseSchedule.dateLabel(forecast.end, includesYear: false)) · покупки по дате пересмотра, подписки по ближайшему списанию")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            ForEach(forecast.groups) { group in
                forecastGroup(group)
            }
            Button(expandedForecast ? "Скрыть планы" : "Показать планы на 30 дней") { expandedForecast.toggle() }
                .buttonStyle(RollappPageActionStyle())
                .accessibilityAddTraits(expandedForecast ? .isSelected : [])
        }
    }

    private func forecastGroup(_ group: NativePurchaseSchedule.Forecast.Currency) -> some View {
        let money = { (amount: Int) in NativePurchaseMoney.format(amount, group.id) }
        return VStack(alignment: .leading, spacing: 8) {
            Text(group.id).font(RollappStyle.font(13, weight: 650)).foregroundStyle(RollappStyle.muted)
            Grid(alignment: .topLeading, horizontalSpacing: 8, verticalSpacing: 8) {
                GridRow {
                    metric("Запланировано", money(group.scheduledMinor))
                    metric("Уже отложили", money(group.savedMinor))
                    if wide { remaining(group) }
                }
                if !wide { GridRow { remaining(group) } }
            }
            if group.hasOverdue {
                Text("В просроченных планах ещё понадобится " + money(group.overdueMinor))
                    .font(RollappStyle.font(13)).foregroundStyle(.orange)
            }
            if expandedForecast {
                ForEach(group.items) { item in
                    let saved = item.savedMinor > 0 ? " · отложено " + money(item.savedMinor) : ""
                    row(item.title, details: NativePurchaseSchedule.dateLabel(item.date, includesYear: false)
                        + " · " + money(item.minor) + saved, label: "Открыть из прогноза: " + item.title) {
                        open(item.destination)
                    }
                }
            }
        }
        .padding(12)
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private func remaining(_ group: NativePurchaseSchedule.Forecast.Currency) -> some View {
        metric("Ещё понадобится", NativePurchaseMoney.format(group.scheduledMinor - group.savedMinor, group.id), prominent: true)
            .accessibilityIdentifier("native-purchase-forecast-remaining-" + group.id)
    }

    private func metric(_ label: String, _ value: String, prominent: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text(value).font(RollappStyle.font(18, weight: prominent ? 650 : 400)).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func planList(_ title: String, _ plans: [NativeScheduledPurchase], expanded: Binding<Bool>, overdue: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            heading(title)
            ForEach(expanded.wrappedValue ? plans : Array(plans.prefix(3))) { plan in
                HStack(spacing: RollappStyle.gap) {
                    row(plan.title, details: NativePurchaseSchedule.dateLabel(plan.dueOn) + " · " + plan.purchaseBudget.text,
                        label: "Пересмотреть покупку: " + plan.title, overdue: overdue) {
                        open(.review(id: plan.id, title: plan.title))
                    }
                    if plan.need != nil, NativePurchaseSchedule.needID(plan.id) {
                        Button { open(.need(plan)) } label: { RollappControl(symbol: "pencil") }
                            .buttonStyle(.plain).accessibilityLabel("Изменить потребность: " + plan.title)
                        Button { open(.collaboration(.init(plan: plan))) } label: { RollappControl(symbol: "square.and.arrow.up") }
                            .buttonStyle(.plain).accessibilityLabel("Пригласить к покупке: " + plan.title)
                    }
                }
            }
            if plans.count > 3 {
                Button(expanded.wrappedValue ? "Свернуть" : "Ещё \(plans.count - 3)") { expanded.wrappedValue.toggle() }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityHint(title)
            }
        }
    }

    private func row(_ title: String, details: String, label: String, overdue: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: RollappStyle.gap) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(RollappStyle.font(18))
                    Text(details).font(RollappStyle.font(13)).foregroundStyle(overdue ? .orange : RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                RollappGlyph(symbol: "chevron.right").foregroundStyle(RollappStyle.muted)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 8)
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(details)
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
    }
}

struct NativePurchasePriceNotice: View {
    var title = "Цена уложилась в бюджет"
    let quote: NativePurchasePriceWatch.Quote
    var open: (() -> Void)?

    var body: some View {
        HStack(alignment: .top, spacing: RollappStyle.gap) {
            RollappGlyph(symbol: "bell").accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(RollappStyle.font(18, weight: 650))
                Text("\(quote.amount) с доставкой · \(quote.store)").font(RollappStyle.font(18))
                if let date = NativePurchaseSchedule.checkedAt(quote.checkedAt) {
                    Text("Проверено " + date).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                if let open {
                    Button("Пересмотреть", action: open)
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityLabel("Пересмотреть предложение: " + title)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}
