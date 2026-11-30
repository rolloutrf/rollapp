import SwiftUI

struct NativePlanningCalendar: View {
    let board: PlanningBoard
    let deviceEvents: [PlanningTask]
    let deviceEventsError: String?
    @Binding var selectedDate: Date
    @Binding var period: PlanningCalendarPeriod
    let busy: Bool
    let open: (PlanningCalendarOccurrence) -> Void
    let create: (String, Int, Int) -> Void
    let saveSchedule: (PlanningCalendarOccurrence, PlanningCalendarTaskSchedule) -> Void
    let refresh: () async -> Void
    let reloadDeviceEvents: () async -> Void
    var synchronize: (() -> Void)? = nil
    var subscriptionAccountID: String? = nil

    var body: some View {
        let tasks = board.tasks + deviceEvents
        let days = period.days(around: selectedDate)
        NativeCalendarGrid(days: days, schedule: .init(tasks: tasks, days: days),
            records: tasks.map { .task($0) }, columns: board.columns, deviceEventsError: deviceEventsError,
            selectedDate: $selectedDate, period: $period, busy: busy, canCreate: !board.columns.isEmpty,
            subscriptionAccountID: subscriptionAccountID,
            open: open, create: create, saveSchedule: saveSchedule, refresh: refresh, reloadDeviceEvents: reloadDeviceEvents,
            toolbarActions: syncButton)
    }

    @ViewBuilder private var syncButton: some View {
        if let synchronize {
            Button(action: synchronize) { RollappControl(symbol: "calendar.badge.clock") }
                .buttonStyle(.plain)
                .accessibilityLabel("Синхронизация с Apple Calendar")
                .accessibilityIdentifier("calendar-open-sync")
        }
    }
}

struct NativeCalendarGrid<ToolbarActions: View>: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var monthDrag = NativeCalendarMonthDrag()
    @State private var dateMove: PlanningCalendarOccurrence?
    @State private var confirmedMove: (event: PlanningCalendarOccurrence, date: Date)?

    let days: [PlanningCalendarDay]
    let schedule: PlanningCalendarSchedule
    let records: [PlanningCalendarOccurrence.Source]
    var columns: [PlanningColumn] = []
    var deviceEventsError: String? = nil
    @Binding var selectedDate: Date
    @Binding var period: PlanningCalendarPeriod
    let busy: Bool
    let canCreate: Bool
    var booking = false
    var subscriptionAccountID: String? = nil
    let open: (PlanningCalendarOccurrence) -> Void
    let create: (String, Int, Int) -> Void
    var saveSchedule: (PlanningCalendarOccurrence, PlanningCalendarTaskSchedule) -> Void = { _, _ in }
    let refresh: () async -> Void
    var reloadDeviceEvents: () async -> Void = {}
    let toolbarActions: ToolbarActions

    private var selected: PlanningCalendarDay { .init(selectedDate) }
    private var today: String { PlanningDateKey.string(.now) }
    private var subscriptions: Bool { subscriptionAccountID != nil }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            VStack(spacing: 0) {
                toolbar(width: width)
                if let accountID = subscriptionAccountID {
                    let month = PlanningCalendarPeriod.month.days(around: selectedDate)
                    let monthSchedule = period == .month || period == .list || period == .year ? schedule
                        : PlanningCalendarSchedule(tasks: records.compactMap { source in
                            if case let .task(task) = source { return task }
                            return nil
                        }, days: month)
                    let events = month.filter { $0.month == selected.month }.flatMap { monthSchedule[$0.id] }
                    NativeCalendarSubscriptionSummary(accountID: accountID, month: String(selected.month), totals: .init(events))
                        .id(accountID)
                        .padding(.horizontal, RollappStyle.inset(width))
                        .padding(.vertical, 8)
                }
                if let deviceEventsError {
                    HStack(spacing: RollappStyle.gap) {
                        Text("Не удалось обновить события устройства. \(deviceEventsError)").calendarCaption()
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Button("Повторить") { Task { await reloadDeviceEvents() } }
                            .buttonStyle(RollappPageActionStyle())
                    }
                    .padding(.horizontal, RollappStyle.inset(width))
                }
                switch period {
                case .day, .week:
                    if subscriptions && period == .day {
                        let amounts = NativeCalendarSubscription.Totals(schedule[selected.id]).dayLabel
                        Text(amounts.isEmpty ? "За день · Нет списаний" : "За день · " + amounts)
                            .calendarCaption().padding(.horizontal, RollappStyle.inset(width))
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
                    }
                    let layout = NativeCalendarTimelineLayout(days: days, schedule: schedule, viewportWidth: width)
                    NativeCalendarTimeline(layout: layout, selected: selected.id, today: today, schedule: schedule,
                        records: records, canCreate: canCreate, booking: booking, subscriptions: subscriptions, busy: busy,
                        openDay: showDay, openEvent: open, create: create, saveSchedule: saveSchedule)
                case .month:
                    ScrollView {
                        monthGrid(days, schedule: schedule, month: selected.month, compact: width < 768)
                        if width < 768 { agenda(selected, events: schedule[selected.id], heading: false) }
                    }
                    .refreshable { await refresh() }
                case .year:
                    yearGrid(schedule: schedule, width: width)
                case .list:
                    monthAgenda(days, schedule: schedule)
                }
            }
        }
        .sheet(item: $dateMove, onDismiss: finishDateMove) { event in
            NativeCalendarDateMoveSheet(event: event) { date in
                confirmedMove = (event, date)
                dateMove = nil
            }
        }
        .onChange(of: selected.id) { cancelMonthInteractions() }
        .onChange(of: period) { cancelMonthInteractions() }
        .onChange(of: records) { cancelMonthInteractions() }
        .onChange(of: busy) { if busy { cancelMonthInteractions() } }
        .onChange(of: scenePhase) { if scenePhase != .active { cancelMonthInteractions() } }
        .onDisappear { cancelMonthInteractions() }
    }

    private func toolbar(width: CGFloat) -> some View {
        Group {
            if width >= 768 {
                HStack(spacing: RollappStyle.gap) {
                    periodTabs
                    periodNavigation
                    Spacer(minLength: 0)
                    toolbarActions
                }
            } else {
                VStack(spacing: RollappStyle.gap) {
                    HStack(spacing: RollappStyle.gap) {
                        periodNavigation
                        toolbarActions
                    }
                    periodTabs
                }
            }
        }
        .padding(.horizontal, RollappStyle.chromeInset(width))
        .padding(.vertical, 8)
        .disabled(busy)
    }

    private var periodTabs: some View {
        HStack(spacing: 0) {
            ForEach(Array(PlanningCalendarPeriod.allCases.dropLast().enumerated()), id: \.element) { index, item in
                Button { period = item } label: {
                    Text(item.title)
                        .font(RollappStyle.font(18, weight: period == item ? 600 : 400))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .padding(.horizontal, 8)
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                        .background(period == item ? RollappStyle.secondary : .clear, in: Capsule())
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(period == item ? .isSelected : [])
                .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                .accessibilityIdentifier("calendar-period-\(item.rawValue)")
            }
        }
        .background(RollappStyle.card, in: Capsule())
        .overlay(Capsule().strokeBorder(RollappStyle.border))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Вид календаря")
        .accessibilityAction(named: Text("Список месяца")) { period = .list }
        .background {
            Button("Список месяца") { period = .list }
                .keyboardShortcut("5", modifiers: .command)
                .frame(width: 0, height: 0)
                .clipped()
                .opacity(0)
                .accessibilityHidden(true)
        }
    }

    private var periodNavigation: some View {
        HStack(spacing: RollappStyle.gap) {
            Button { selectedDate = period.shifted(selectedDate, by: -1) } label: {
                RollappControl(symbol: "chevron.left")
            }
            .accessibilityLabel("Предыдущий период")
            .keyboardShortcut(.leftArrow, modifiers: .command)
            Button { selectedDate = .now } label: {
                ViewThatFits(in: .horizontal) {
                    Text(calendarDateLabel(selectedDate))
                    Text(selectedDate.formatted(.dateTime.day(.twoDigits).month(.twoDigits).weekday(.abbreviated)
                        .locale(Locale(identifier: "ru_RU"))))
                    Text(selectedDate.formatted(.dateTime.day(.twoDigits).month(.twoDigits)
                        .locale(Locale(identifier: "ru_RU"))))
                }
                .font(RollappStyle.font(18))
                .lineLimit(1)
                .padding(.horizontal, booking ? 8 : 12)
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: Capsule())
                .overlay(Capsule().strokeBorder(RollappStyle.border))
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Сегодня. Выбрано: \(calendarDateLabel(selectedDate))")
            .accessibilityHint("Перейти к сегодняшней дате")
            .keyboardShortcut("t", modifiers: .command)
            Button { selectedDate = period.shifted(selectedDate, by: 1) } label: {
                RollappControl(symbol: "chevron.right")
            }
            .accessibilityLabel("Следующий период")
            .keyboardShortcut(.rightArrow, modifiers: .command)
        }
        .buttonStyle(.plain)
    }

    private func monthGrid(_ days: [PlanningCalendarDay], schedule: PlanningCalendarSchedule,
                           month: Substring, compact: Bool) -> some View {
        let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: 0), count: 7)
        return LazyVGrid(columns: columns, spacing: 0) {
            weekdayHeadings(alignment: compact ? .center : .trailing)
            ForEach(days) { day in
                let events = schedule[day.id]
                let count = events.count
                let movable = booking || busy ? [] : events.filter(\.canReschedule)
                let totals = subscriptions ? NativeCalendarSubscription.Totals(events) : nil
                let foreground = day.id == selected.id ? RollappStyle.card
                    : day.month == month ? RollappStyle.foreground : RollappStyle.muted
                Button { showDay(day.date) } label: {
                    VStack(spacing: 2) {
                        if let totals {
                            HStack(spacing: 3) {
                                monthDayNumber(day, compact: compact)
                                if count > 0 { Circle().fill(foreground).frame(width: 4, height: 4) }
                            }
                            ForEach(Array(totals.cellLabels.enumerated()), id: \.offset) { _, label in
                                Text(label).font(RollappStyle.font(13)).lineLimit(1)
                                    .minimumScaleFactor(0.75).accessibilityHidden(true)
                            }
                        } else {
                            monthDayNumber(day, compact: compact)
                            Circle().fill(count > 0 ? foreground : .clear).frame(width: 4, height: 4)
                        }
                    }
                    .padding(compact ? 2 : 12)
                    .frame(maxWidth: .infinity, minHeight: compact ? 60 : 119,
                           alignment: compact ? .center : .topTrailing)
                    .contentShape(Rectangle())
                    .foregroundStyle(foreground)
                    .background(day.id == selected.id ? RollappStyle.primary : day.isWeekend ? RollappStyle.card : .clear)
                    .overlay(alignment: .top) { Rectangle().fill(RollappStyle.border).frame(height: 1) }
                    .overlay(alignment: .trailing) {
                        if !compact && day.weekday != 1 { Rectangle().fill(RollappStyle.border).frame(width: 1) }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(subscriptions
                    ? [calendarDateLabel(day.date), "подписок: \(count)", totals?.dayLabel ?? ""]
                        .filter { !$0.isEmpty }.joined(separator: ", ")
                    : dayLabel(day, count: count))
                .accessibilityAddTraits(day.id == selected.id ? .isSelected : [])
                .accessibilityIdentifier("calendar-month-day-\(day.id)")
                .modifier(NativeCalendarMonthDragSource(owner: monthDrag,
                    event: !compact && count == 1 ? movable.first : nil))
                .modifier(NativeCalendarMonthDropTarget(owner: monthDrag, day: day.id,
                    enabled: !booking && !busy, move: moveToDate))
                .contextMenu {
                    if !compact && count > 1 {
                        ForEach(movable) { event in
                            Button("Перенести «\(event.title)»", systemImage: "calendar") { dateMove = event }
                        }
                    }
                }
                .accessibilityActions {
                    ForEach(movable) { event in
                        Button("Перенести «\(event.title)»") { dateMove = event }
                    }
                }
            }
        }
    }

    private func monthDayNumber(_ day: PlanningCalendarDay, compact: Bool) -> some View {
        Text(day.number == 1
             ? day.date.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "ru_RU")))
             : String(day.number))
            .font(RollappStyle.font(compact ? 13 : 16, weight: day.id == today ? 650 : 400))
            .lineLimit(1)
            .minimumScaleFactor(0.75)
    }

    private func yearGrid(schedule: PlanningCalendarSchedule, width: CGFloat) -> some View {
        let count = width < 768 ? 1 : width <= 1100 ? 3 : 4
        let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: width > 1100 ? 36 : 20, alignment: .top),
                            count: count)
        return ScrollView {
            LazyVGrid(columns: columns, spacing: 32) {
                ForEach(PlanningCalendarPeriod.months(in: selectedDate), id: \.self) { month in
                    let yearMonth = PlanningDateKey.string(month).prefix(7)
                    Button {
                        selectedDate = month
                        period = .month
                    } label: {
                        Text(month.formatted(.dateTime.month(.wide).locale(Locale(identifier: "ru_RU"))).localizedCapitalized)
                            .font(RollappStyle.font(18, weight: 600))
                            .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("calendar-year-month-\(yearMonth)")
                    .calendarMiniMonth(month, yearMonth: yearMonth, selected: selected.id, today: today,
                                       schedule: schedule, dayLabel: dayLabel, showDay: showDay)
                }
            }
            .padding(.horizontal, RollappStyle.inset(width))
            .padding(.vertical, 12)
        }
        .refreshable { await refresh() }
    }

    private func monthAgenda(_ days: [PlanningCalendarDay], schedule: PlanningCalendarSchedule) -> some View {
        let listed = days.filter { $0.month == selected.month && !schedule[$0.id].isEmpty }
        return ScrollView {
            if listed.isEmpty {
                RollappEmptyState(symbol: "calendar", title: booking ? "В этом месяце нет слотов."
                                    : subscriptions ? "В этом месяце нет списаний." : "В этом месяце планов нет.",
                                  message: booking ? "Откройте день или неделю и отметьте доступное время."
                                      : subscriptions ? "Добавьте подписку, чтобы видеть даты следующих платежей."
                                      : "Задачи и события с датой появятся в этом списке.")
                    .padding(24)
            } else {
                LazyVStack(spacing: 0) {
                    ForEach(listed) { day in agenda(day, events: schedule[day.id]) }
                }
            }
        }
        .refreshable { await refresh() }
    }

    private func agenda(_ day: PlanningCalendarDay, events: [PlanningCalendarOccurrence], heading: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if heading {
                Text(calendarDateLabel(day.date)).font(RollappStyle.font(18, weight: 600))
                    .accessibilityAddTraits(.isHeader)
            }
            if events.isEmpty {
                Text(booking ? "На этот день слотов нет." : subscriptions ? "На этот день списаний нет."
                     : "На этот день планов нет.").foregroundStyle(RollappStyle.muted)
            } else if subscriptions {
                Text("За день · " + NativeCalendarSubscription.Totals(events).dayLabel).calendarCaption()
            }
            ForEach(events) { event in
                let task = event.task
                let column = columns.first { $0.id == task?.columnId }?.title
                Button { open(event) } label: {
                    HStack(alignment: .top, spacing: 8) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(event.title).strikethrough(event.completed)
                            if subscriptions {
                                Text("Списание по подписке").calendarCaption()
                            } else if let status = event.bookingStatus {
                                Text(status).calendarCaption()
                            } else if task?.isDeviceEvent == true {
                                Text("Apple Calendar").calendarCaption()
                            } else if task?.isShared == true, let name = task?.organizerName {
                                Text("Организатор: \(name)").calendarCaption()
                            } else if let column {
                                Text(column).calendarCaption()
                            }
                            if let task {
                                if !task.location.isEmpty {
                                    Text(subscriptions ? NativeCalendarSubscription.serviceLabel(task.location) : task.location).calendarCaption()
                                }
                                if !task.relatedTitles.isEmpty {
                                    Text(task.relatedTitles.joined(separator: ", ")).calendarCaption()
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(subscriptions ? event.task?.subscriptionPrice?.label ?? "Без суммы" : event.timeLabel)
                            .calendarCaption().monospacedDigit()
                    }
                    .frame(minHeight: RollappStyle.control)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityIdentifier("calendar-agenda-event-\(event.id)")
                .modifier(NativeCalendarMonthDragSource(owner: monthDrag,
                    event: period == .month && !busy && event.canReschedule ? event : nil))
                .accessibilityActions {
                    if !busy && event.canReschedule {
                        Button("Перенести на другую дату") { dateMove = event }
                    }
                }
            }
        }
        .font(RollappStyle.font(18))
        .frame(maxWidth: 760, alignment: .leading)
        .padding(16)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .top) { Rectangle().fill(RollappStyle.border).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(subscriptions ? "Списания" : "Задачи") на \(calendarDateLabel(day.date))")
    }

    private func showDay(_ date: Date) {
        selectedDate = date
        period = .day
    }

    private func moveToDate(_ event: PlanningCalendarOccurrence, _ day: String) {
        guard !busy, !booking, scenePhase == .active, day != event.day.id, event.canReschedule,
              records.contains(event.source), PlanningDateKey.date(day) != nil, let task = event.task else { return }
        saveSchedule(event, PlanningCalendarTaskSchedule(task).moving(to: day))
    }

    private func finishDateMove() {
        guard let move = confirmedMove else { return }
        confirmedMove = nil
        moveToDate(move.event, PlanningDateKey.string(move.date))
    }

    private func cancelMonthInteractions() {
        monthDrag.cancel()
        dateMove = nil
        confirmedMove = nil
    }

    private func dayLabel(_ day: PlanningCalendarDay, count: Int) -> String {
        let prefix = day.id == today ? "Сегодня. " : ""
        return "\(prefix)\(calendarDateLabel(day.date)), задач: \(count)"
    }
}

private struct NativeCalendarDateMoveSheet: View {
    @Environment(\.dismiss) private var dismiss
    let event: PlanningCalendarOccurrence
    let select: (Date) -> Void
    @State private var day: Date

    init(event: PlanningCalendarOccurrence, select: @escaping (Date) -> Void) {
        self.event = event
        self.select = select
        _day = State(initialValue: event.day.date)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                Text(event.title)
                    .font(RollappStyle.font(18, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                DatePicker("Новая дата", selection: $day, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .labelsHidden()
                    .environment(\.locale, Locale(identifier: "ru_RU"))
                    .frame(maxWidth: 380)
                    .padding(16)
            }
            .frame(maxWidth: .infinity)
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle("Перенести на другую дату")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Назад") { dismiss() }.keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Перенести") { select(day) }
                        .disabled(PlanningDateKey.string(day) == event.day.id)
                }
            }
        }
    }
}

private extension View {
    func calendarMiniMonth(_ month: Date, yearMonth: Substring, selected: String, today: String,
                           schedule: PlanningCalendarSchedule, dayLabel: @escaping (PlanningCalendarDay, Int) -> String,
                           showDay: @escaping (Date) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            self
            let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: 0), count: 7)
            LazyVGrid(columns: columns, spacing: 0) {
                weekdayHeadings(alignment: .center)
                ForEach(PlanningCalendarPeriod.month.days(around: month)) { day in
                    let count = schedule[day.id].count
                    let currentMonth = day.month == yearMonth
                    let isToday = currentMonth && day.id == today
                    let isSelected = currentMonth && day.id == selected
                    let foreground = isToday ? RollappStyle.card : currentMonth ? RollappStyle.foreground : RollappStyle.muted
                    Button { showDay(day.date) } label: {
                        VStack(spacing: 1) {
                            Text(String(day.number)).font(RollappStyle.font(13))
                            Circle().fill(count > 0 ? foreground : .clear).frame(width: 3, height: 3)
                        }
                        .frame(maxWidth: .infinity, minHeight: 28)
                        .foregroundStyle(foreground)
                        .background(isToday ? RollappStyle.primary : isSelected ? RollappStyle.secondary : .clear,
                                    in: RoundedRectangle(cornerRadius: 6))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(dayLabel(day, count))
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
        }
    }

    func calendarCaption() -> some View {
        font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }
}

private func weekdayHeadings(alignment: Alignment) -> some View {
    ForEach(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"], id: \.self) { name in
        Text(name).calendarCaption()
            .padding(.horizontal, alignment == .trailing ? 12 : 0)
            .frame(maxWidth: .infinity, minHeight: 28, alignment: alignment)
            .accessibilityHidden(true)
    }
}

func calendarDateLabel(_ date: Date) -> String {
    date.formatted(.dateTime.weekday(.wide).day().month(.wide).year().locale(Locale(identifier: "ru_RU")))
}

private struct NativeCalendarTimeline: View {
    let layout: NativeCalendarTimelineLayout
    let selected: String
    let today: String
    let schedule: PlanningCalendarSchedule
    let records: [PlanningCalendarOccurrence.Source]
    let canCreate: Bool
    let booking: Bool
    let subscriptions: Bool
    let busy: Bool
    let openDay: (Date) -> Void
    let openEvent: (PlanningCalendarOccurrence) -> Void
    let create: (String, Int, Int) -> Void
    let saveSchedule: (PlanningCalendarOccurrence, PlanningCalendarTaskSchedule) -> Void

    @State private var dragPreview: NativeCalendarDragPreview?
    @State private var tapGuard = NativeCalendarTapGuard()

    private struct Anchor: Hashable { let day: String }
    nonisolated private static let scrollSpace = "CalendarTimeline"
    private static let pointsPerMinute = NativeCalendarTimelineLayout.pointsPerMinute
    private static let rulerWidth = NativeCalendarTimelineLayout.rulerWidth
    private static let gridHeight = NativeCalendarTimelineLayout.gridHeight
    private var days: [PlanningCalendarDay] { layout.days }
    private var isWeek: Bool { days.count > 1 }
    private var headerHeight: CGFloat { layout.headerHeight }
    private var columnWidth: CGFloat { layout.columnWidth }
    private var unscheduled: [PlanningCalendarOccurrence] {
        days.flatMap { day in schedule[day.id].filter { $0.interval == nil } }
    }
    private var hasAllDay: Bool {
        days.contains { day in schedule[day.id].contains { $0.interval == (0..<1440) } }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(isWeek ? [.horizontal, .vertical] : .vertical) {
                VStack(alignment: .leading, spacing: 0) {
                    if !unscheduled.isEmpty { unscheduledEvents }
                    ZStack(alignment: .topLeading) {
                        HStack(alignment: .top, spacing: 0) {
                            Color.clear.frame(width: Self.rulerWidth, height: Self.gridHeight)
                            ForEach(Array(days.enumerated()), id: \.element.id) { index, day in timeColumn(day, index: index) }
                        }
                        .padding(.top, headerHeight)
                        if let dragPreview { preview(dragPreview) }
                        ruler.padding(.top, headerHeight).zIndex(1)
                        if isWeek { weekHeader.zIndex(2) }
                    }
                    .background {
                        NativeCalendarGestureSurface(
                            source: .init(layout: layout, records: records, canCreate: canCreate, busy: busy, selected: selected,
                                          subscriptions: subscriptions),
                            tapGuard: tapGuard,
                            showPreview: { dragPreview = $0 }, create: create, save: saveSchedule
                        )
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                    }
                    .padding(.bottom, 24)
                }
                .frame(width: layout.width, alignment: .leading)
            }
            .coordinateSpace(name: Self.scrollSpace)
            .accessibilityLabel("Расписание по времени")
            .task(id: days.map(\.id).joined(separator: "/") + String(hasAllDay)) {
                await Task.yield()
                if !Task.isCancelled { proxy.scrollTo(Anchor(day: selected), anchor: .top) }
            }
        }
    }

    private var weekHeader: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: Self.rulerWidth)
            ForEach(days) { weekHeading($0) }
        }
        .frame(height: headerHeight)
        .background(RollappStyle.background)
        .overlay(alignment: .bottom) { Rectangle().fill(RollappStyle.border).frame(height: 1) }
        .overlay(alignment: .leading) {
            RollappStyle.background.frame(width: Self.rulerWidth, height: headerHeight)
                .visualEffect { content, geometry in
                    content.offset(x: max(0, -geometry.frame(in: .named(Self.scrollSpace)).minX))
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .visualEffect { content, geometry in
            content.offset(y: max(0, -geometry.frame(in: .named(Self.scrollSpace)).minY))
        }
    }

    private func weekHeading(_ day: PlanningCalendarDay) -> some View {
        let current = day.id == today
        let display = day.date.formatted(.dateTime.day().weekday(.abbreviated).locale(Locale(identifier: "ru_RU")))
        let total = subscriptions ? NativeCalendarSubscription.Totals(schedule[day.id]).dayLabel : ""
        return Button { openDay(day.date) } label: {
            VStack(spacing: 0) {
                Text(display.capitalized)
                if !total.isEmpty { Text(total).font(RollappStyle.font(13)).lineLimit(1) }
            }
                .font(RollappStyle.font(15, weight: current ? 650 : 400))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .foregroundStyle(current ? RollappStyle.card : RollappStyle.foreground)
                .background(current ? RollappStyle.primary : .clear, in: RoundedRectangle(cornerRadius: 8))
                .frame(width: columnWidth, height: headerHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel([calendarDateLabel(day.date), total].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(day.id == selected ? .isSelected : [])
    }

    private var ruler: some View {
        VStack(spacing: 0) {
            ForEach(0..<24) { hour in
                Text(PlanningDateKey.clock(hour * 60))
                    .calendarCaption().monospacedDigit()
                    .padding(.trailing, 10)
                    .padding(.top, 4)
                    .frame(width: Self.rulerWidth, height: 60 * Self.pointsPerMinute, alignment: .topTrailing)
            }
        }
        .background(RollappStyle.background)
        .visualEffect { content, geometry in
            content.offset(x: max(0, -geometry.frame(in: .named(Self.scrollSpace)).minX))
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var unscheduledEvents: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(subscriptions ? "Списания без свободного места на шкале" : "Нет свободного получасового слота").calendarCaption()
            ForEach(unscheduled) { event in
                Button {
                    openEvent(event)
                } label: {
                    Text("\(calendarDateLabel(event.day.date)) · \(event.title)" +
                         (subscriptions ? " · " + (event.task?.subscriptionPrice?.label ?? "Без суммы") : ""))
                        .font(RollappStyle.font(18))
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy)
            }
        }
        .padding(16)
        .frame(width: layout.viewportWidth, alignment: .leading)
    }

    private func timeColumn(_ day: PlanningCalendarDay, index: Int) -> some View {
        ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                ForEach(0..<48) { slot in timeSlot(day, start: slot * 30) }
            }
            .background(day.isWeekend ? RollappStyle.card.opacity(0.35) : .clear)
            .overlay(alignment: .leading) { Rectangle().fill(RollappStyle.border).frame(width: 1).allowsHitTesting(false) }
            VStack(spacing: 0) {
                Color.clear.frame(height: hasAllDay ? 0 : max(0, 480 * Self.pointsPerMinute - headerHeight))
                Color.clear.frame(width: 1, height: 1).id(Anchor(day: day.id))
                Spacer(minLength: 0)
            }
            .frame(width: columnWidth, height: Self.gridHeight)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            ForEach(layout.entries[day.id] ?? []) { item in
                eventTile(item)
                    .opacity(dragPreview?.kind == .move && dragPreview?.event?.id == item.id ? 0.35 : 1)
                    .offset(x: item.frame.minX - layout.originX(index), y: item.frame.minY - headerHeight)
            }
            if day.id == today { nowLine }
        }
        .frame(width: columnWidth, height: Self.gridHeight, alignment: .topLeading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(calendarDateLabel(day.date))
    }

    private func timeSlot(_ day: PlanningCalendarDay, start: Int) -> some View {
        Button {
            if tapGuard.allowsActivation { create(day.id, start, min(60, 1440 - start)) }
        } label: {
            Color.clear
                .frame(width: columnWidth, height: RollappStyle.control)
                .contentShape(Rectangle())
                .overlay(alignment: .top) {
                    if start % 60 == 0 { Rectangle().fill(RollappStyle.border).frame(height: 1) }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(subscriptions ? "Добавить подписку \(calendarDateLabel(day.date))"
            : "\(booking ? "Добавить слот" : "Добавить задачу") \(calendarDateLabel(day.date)), \(PlanningDateKey.clock(start))")
        .accessibilityIdentifier("calendar-slot-\(day.id)-\(start)")
        .disabled(busy || !canCreate)
    }

    private func eventTile(_ item: NativeCalendarTimelineLayout.Event) -> some View {
        let event = item.occurrence
        let height = item.frame.height
        let width = item.frame.width
        return ZStack(alignment: .topLeading) {
            Button {
                if tapGuard.allowsActivation { openEvent(event) }
            } label: {
                eventAppearance(event, height: height, width: width)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(event.title)
            .accessibilityValue(subscriptions
                ? [event.task?.subscriptionPrice?.label ?? "Без суммы", event.task.map { NativeCalendarSubscription.serviceLabel($0.location) }]
                    .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ". ")
                : [event.timeLabel, event.bookingStatus, event.task?.location].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ". "))
            .accessibilityIdentifier("calendar-event-\(event.id)")
            if event.canReschedule && !subscriptions {
                let handle = item.resizeFrame
                Button {
                    if tapGuard.allowsActivation { openEvent(event) }
                } label: {
                    Capsule()
                        .fill(RollappStyle.muted)
                        .frame(width: height < 94 ? min(12, width) : 24, height: 3)
                        .frame(width: handle.width, height: handle.height)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Изменить длительность: \(event.title)")
                .accessibilityIdentifier("calendar-resize-\(event.id)")
                .accessibilityAction(named: Text("Увеличить на 15 минут")) { resize(event, by: 15) }
                .accessibilityAction(named: Text("Уменьшить на 15 минут")) { resize(event, by: -15) }
                .offset(x: handle.minX - item.frame.minX, y: handle.minY - item.frame.minY)
            }
        }
        .disabled(busy)
    }

    private func resize(_ event: PlanningCalendarOccurrence, by amount: Double) {
        guard !busy, event.canReschedule, let interval = event.interval else { return }
        let next = PlanningCalendarDrag.resize(interval, by: amount)
        if next != interval { saveSchedule(event, .init(day: event.day.id, minutes: next)) }
    }

    @ViewBuilder private func preview(_ drag: NativeCalendarDragPreview) -> some View {
        ZStack(alignment: .topLeading) {
            if let day = drag.day, let interval = drag.interval, let index = days.firstIndex(where: { $0.id == day }) {
                let x = drag.kind == .resize ? drag.event?.frame.minX ?? layout.originX(index) + 2 : layout.originX(index) + 2
                let width = drag.kind == .resize ? drag.event?.frame.width ?? columnWidth - 4 : columnWidth - 4
                let height = CGFloat(interval.count) * Self.pointsPerMinute
                let shape = RoundedRectangle(cornerRadius: 7)
                shape.fill(RollappStyle.secondary.opacity(drag.kind == .move ? 0.35 : 0.94))
                    .overlay(shape.strokeBorder(RollappStyle.muted, style: StrokeStyle(lineWidth: 1, dash: drag.kind == .move ? [4, 4] : [])))
                    .overlay(alignment: .topLeading) {
                        if drag.kind != .move {
                            let label = PlanningDateKey.clock(interval.lowerBound) + "–" + PlanningDateKey.clock(interval.upperBound)
                            Text(label).calendarCaption().monospacedDigit().lineLimit(1)
                                .minimumScaleFactor(0.72).padding(.horizontal, 6).padding(.top, 3)
                        }
                    }
                    .frame(width: max(1, width), height: height)
                    .offset(x: x, y: headerHeight + CGFloat(interval.lowerBound) * Self.pointsPerMinute)
            }
            if let ghost = drag.ghost, let event = drag.event?.occurrence {
                let projected = PlanningCalendarOccurrence(source: event.source, day: event.day, interval: drag.interval ?? event.interval)
                eventAppearance(projected, height: ghost.height, width: ghost.width, frozenOffset: drag.titleOffset)
                    .opacity(drag.day == nil ? 0.4 : 0.85)
                    .offset(x: ghost.minX, y: ghost.minY)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func eventAppearance(_ event: PlanningCalendarOccurrence, height: CGFloat, width: CGFloat,
                                 frozenOffset: CGFloat? = nil) -> some View {
        let compact = height < 94
        let topInset = headerHeight + 8
        let handleHeight: CGFloat = event.canReschedule && !subscriptions ? 20 : 0
        let slot = event.booking
        let pending = slot?.bookingStatus == "pending"
        let shape = RoundedRectangle(cornerRadius: 7)
        return Group {
            Group {
                if compact {
                    HStack(spacing: 5) {
                        if !subscriptions, width >= 78, let start = event.interval?.lowerBound {
                            Text(PlanningDateKey.clock(start)).calendarCaption().monospacedDigit()
                                .fixedSize(horizontal: true, vertical: false)
                        }
                        Text(event.title)
                            .font(RollappStyle.font(13, weight: 600))
                            .strikethrough(event.completed).lineLimit(1)
                        if subscriptions && width >= 72 {
                            Text(event.task?.subscriptionPrice?.label ?? "Без суммы").calendarCaption().lineLimit(1)
                        }
                    }
                    .padding(.horizontal, 6)
                    .padding(.trailing, event.canReschedule && !subscriptions && width >= 48 ? 20 : 0)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                } else {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(event.title).font(RollappStyle.font(16, weight: 600))
                            .strikethrough(event.completed).lineLimit(height < 120 || width < 100 ? 1 : 2)
                        Text(subscriptions ? event.task?.subscriptionPrice?.label ?? "Без суммы" : event.timeLabel)
                            .calendarCaption().monospacedDigit().lineLimit(1)
                            .minimumScaleFactor(0.72)
                        if let status = event.bookingStatus { Text(status).calendarCaption().lineLimit(1) }
                        if let task = event.task {
                            if !task.location.isEmpty { Text(task.location).calendarCaption().lineLimit(1) }
                            if !task.relatedTitles.isEmpty {
                                Text(task.relatedTitles.joined(separator: ", ")).calendarCaption().lineLimit(1)
                            }
                        }
                    }
                    .padding(.horizontal, width < 100 ? 5 : 8)
                    .padding(.vertical, 6)
                    .visualEffect { content, geometry in
                        let safeOffset = max(0, height - geometry.size.height - handleHeight)
                        let stickyOffset = frozenOffset ?? max(0, topInset - geometry.frame(in: .named(Self.scrollSpace)).minY)
                        return content.offset(y: min(safeOffset, stickyOffset))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
            .frame(width: width, height: height)
            .foregroundStyle(event.completed ? RollappStyle.muted : RollappStyle.foreground)
            .background {
                shape.fill(slot == nil ? RollappStyle.secondary : RollappStyle.card)
                    .overlay {
                        if let slot { shape.fill(RollappStyle.primary.opacity(slot.bookingId == nil ? 0.16 : 0.28)) }
                    }
            }
            .overlay(shape.strokeBorder(slot == nil ? RollappStyle.border : RollappStyle.muted.opacity(slot?.bookingId == nil ? 0.45 : 0.75),
                                        style: StrokeStyle(lineWidth: 1, dash: pending ? [4, 3] : [])))
            .clipShape(shape)
            .contentShape(Rectangle())
        }
    }

    private var nowLine: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            if PlanningDateKey.string(context.date) == today {
                let parts = PlanningDateKey.calendar.dateComponents([.hour, .minute], from: context.date)
                let minute = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
                Rectangle()
                    .fill(RollappStyle.primary)
                    .frame(width: columnWidth, height: 2)
                    .overlay(alignment: .leading) { Circle().fill(RollappStyle.primary).frame(width: 8, height: 8) }
                    .offset(y: CGFloat(minute) * Self.pointsPerMinute)
                    .accessibilityLabel("Сейчас \(PlanningDateKey.clock(minute))")
            }
        }
        .allowsHitTesting(false)
    }
}
