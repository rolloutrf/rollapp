import SwiftUI

struct RollappTemporalFieldLayout: Equatable {
    let compact: Bool
    let viewport: CGRect
}

private struct RollappTemporalFieldLayoutKey: EnvironmentKey {
    static let defaultValue = RollappTemporalFieldLayout(compact: false,
        viewport: CGRect(x: 0, y: 0, width: 768, height: 600))
}

extension EnvironmentValues {
    var rollappTemporalFieldLayout: RollappTemporalFieldLayout {
        get { self[RollappTemporalFieldLayoutKey.self] }
        set { self[RollappTemporalFieldLayoutKey.self] = newValue }
    }
}

private struct NativeTemporalPopoverPlacement {
    let edge: Edge
    let height: CGFloat

    init(anchor: CGRect, viewport: CGRect, height preferred: CGFloat) {
        let clearance: CGFloat = 32
        let below = viewport.maxY - anchor.maxY - clearance
        let above = anchor.minY - viewport.minY - clearance
        let opensBelow = below >= preferred || below >= above
        edge = opensBelow ? .top : .bottom
        height = min(preferred, max(88, opensBelow ? below : above))
    }
}

struct NativePlanningDateField: View {
    @Environment(\.rollappTemporalFieldLayout) private var layout
    let label: String
    let identifier: String
    @Binding var value: String
    var minimum: String? = nil
    var maximum: String? = nil
    var clearable = false
    var disabled = false
    var invalid = false
    var navigation = false

    @State private var page = false
    @State private var popover = false
    @State private var pending: String?
    @State private var anchor = CGRect.zero
    @AccessibilityFocusState private var triggerFocused: Bool

    private var displayValue: String { Self.display(value) ?? "Выберите дату" }
    private var bounds: NativeDateFieldBounds {
        .init(minimum: minimum, maximum: maximum, value: value)
    }

    var body: some View {
        let placement = NativeTemporalPopoverPlacement(anchor: anchor, viewport: layout.viewport,
            height: clearable && !value.isEmpty ? 422 : 368)
        Button {
            pending = nil
            if layout.compact { page = true } else { popover = true }
        } label: {
            if navigation, let day = PlanningDateKey.date(value) {
                let locale = Locale(identifier: "ru_RU")
                let date = day.formatted(.dateTime.day(.twoDigits).month(.twoDigits).locale(locale))
                let weekday = day.formatted(.dateTime.weekday(.abbreviated).locale(locale))
                Text(date + ", " + weekday.capitalized)
                    .font(RollappStyle.font(18)).lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                    .background(RollappStyle.secondary, in: Capsule())
                    .contentShape(Capsule())
            } else {
                NativeTemporalFieldLabel(text: displayValue, symbol: "calendar", placeholder: Self.display(value) == nil,
                                         invalid: invalid)
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityLabel(label)
        .accessibilityValue(Self.display(value) ?? "Не выбрана")
        .accessibilityFocused($triggerFocused)
        .disabled(disabled)
        .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { anchor = $0 }
        .fullScreenCover(isPresented: $page, onDismiss: finishPage) { datePage }
        .popover(isPresented: $popover, attachmentAnchor: .rect(.bounds), arrowEdge: placement.edge) {
            calendarScroll(compact: false)
                .frame(width: 330, height: placement.height)
                .presentationCompactAdaptation(.popover)
        }
        .onChange(of: disabled) { if disabled { cancel() } }
        .onChange(of: layout.compact) { if page || popover { cancel() } }
    }

    private var datePage: some View {
        calendarScroll(compact: true)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack {
                    Button(action: cancel) { RollappControl(symbol: "arrow.left", glass: true) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Назад")
                        .accessibilityIdentifier("planning-date-back")
                        .keyboardShortcut(.cancelAction)
                    Spacer(minLength: 0)
                }
                .padding(16)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .preferredColorScheme(.dark)
            .accessibilityAction(.escape) { cancel() }
    }

    private func calendarScroll(compact: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if compact {
                    Text(label).font(RollappStyle.font(24, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("planning-date-title")
                }
                NativeDateFieldCalendar(value: value, bounds: bounds, select: choose)
                if clearable && !value.isEmpty {
                    Button("Очистить дату") { choose("") }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                        .accessibilityIdentifier("planning-date-clear")
                }
            }
            .frame(maxWidth: 560)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .rollappTransparentScrollEdge(.vertical)
        .accessibilityIdentifier("planning-date-calendar")
    }

    private func choose(_ key: String) {
        guard allowed(key) else { return }
        if page {
            pending = key
            page = false
        } else if popover {
            popover = false
            value = key
        }
    }

    private func allowed(_ key: String) -> Bool {
        !disabled && (key.isEmpty ? clearable : bounds.contains(key))
    }

    private func cancel() {
        pending = nil
        page = false
        popover = false
    }

    private func finishPage() {
        let candidate = pending
        pending = nil
        if let candidate, allowed(candidate) { value = candidate }
        if !disabled { triggerFocused = true }
    }

    static func display(_ value: String) -> String? {
        guard PlanningDateKey.date(value) != nil else { return nil }
        let parts = value.split(separator: "-")
        return parts.reversed().joined(separator: ".")
    }
}

struct NativePlanningTimeField: View {
    @Environment(\.rollappTemporalFieldLayout) private var layout
    let label: String
    let identifier: String
    @Binding var value: String
    var clearable = false
    var disabled = false

    @State private var sheet = false
    @State private var popover = false
    @State private var hour = 0
    @State private var minute = 0
    @State private var pending: String?
    @State private var anchor = CGRect.zero
    @AccessibilityFocusState private var triggerFocused: Bool

    var body: some View {
        let hasTime = PlanningDateKey.minutes(value) != nil
        let placement = NativeTemporalPopoverPlacement(anchor: anchor, viewport: layout.viewport,
            height: clearable && !value.isEmpty ? 322 : 272)
        Button {
            let minutes = PlanningDateKey.minutes(value) ?? PlanningDateKey.minutes(PlanningDateKey.timeString(Date())) ?? 0
            hour = minutes / 60
            minute = minutes % 60
            pending = nil
            if layout.compact { sheet = true } else { popover = true }
        } label: {
            NativeTemporalFieldLabel(text: hasTime ? value : "Выберите время", symbol: "clock", placeholder: !hasTime)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityLabel(label)
        .accessibilityValue(hasTime ? value : "Не выбрано")
        .accessibilityFocused($triggerFocused)
        .disabled(disabled)
        .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { anchor = $0 }
        .sheet(isPresented: $sheet, onDismiss: finishSheet) {
            picker
                .presentationDetents([.height(clearable && !value.isEmpty ? 342 : 292)])
                .presentationBackground(RollappStyle.card)
        }
        .popover(isPresented: $popover, attachmentAnchor: .rect(.bounds), arrowEdge: placement.edge) {
            picker.frame(width: 300, height: placement.height)
                .presentationCompactAdaptation(.popover)
        }
        .onChange(of: disabled) { if disabled { cancel() } }
        .onChange(of: layout.compact) { if sheet || popover { cancel() } }
    }

    private var picker: some View {
        ScrollView {
            VStack(spacing: RollappStyle.gap) {
                Text(label).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                HStack(spacing: RollappStyle.gap) {
                    Picker("Часы", selection: $hour) {
                        ForEach(0..<24) { Text(String(format: "%02d", $0)).tag($0) }
                    }
                    .accessibilityIdentifier("planning-time-hours")
                    Text(":").accessibilityHidden(true)
                    Picker("Минуты", selection: $minute) {
                        ForEach(0..<60) { Text(String(format: "%02d", $0)).tag($0) }
                    }
                    .accessibilityIdentifier("planning-time-minutes")
                }
                .pickerStyle(.wheel)
                .frame(height: 154)
                HStack(spacing: RollappStyle.gap) {
                    Button("Отмена", action: cancel)
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                        .accessibilityIdentifier("planning-time-cancel")
                        .keyboardShortcut(.cancelAction)
                    Button("Готово") { choose(PlanningDateKey.clock(hour * 60 + minute)) }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .accessibilityIdentifier("planning-time-done")
                }
                if clearable && !value.isEmpty {
                    Button("Очистить время") { choose("") }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                        .accessibilityIdentifier("planning-time-clear")
                }
            }
            .frame(maxWidth: 440)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .rollappTransparentScrollEdge(.vertical)
        .accessibilityIdentifier("planning-time-picker")
        .preferredColorScheme(.dark)
        .accessibilityAction(.escape) { cancel() }
    }

    private func choose(_ time: String) {
        guard !disabled else { return }
        if sheet {
            pending = time
            sheet = false
        } else if popover {
            popover = false
            value = time
        }
    }

    private func cancel() {
        pending = nil
        sheet = false
        popover = false
    }

    private func finishSheet() {
        let candidate = pending
        pending = nil
        if !disabled, let candidate { value = candidate }
        if !disabled { triggerFocused = true }
    }
}

private struct NativeDateFieldBounds {
    let first: String
    let last: String
    let firstMonth: String
    let lastMonth: String
    let years: ClosedRange<Int>

    init(minimum: String?, maximum: String?, value: String) {
        let authored = PlanningDateKey.date(value) != nil ? value : nil
        let lower = minimum.flatMap { PlanningDateKey.date($0) == nil ? nil : $0 }
        let upper = maximum.flatMap { PlanningDateKey.date($0) == nil ? nil : $0 }
        first = lower ?? min("1900-01-01", min(authored ?? "1900-01-01", upper ?? "1900-01-01"))
        last = upper ?? max("2100-12-31", max(authored ?? "2100-12-31", lower ?? "2100-12-31"))
        firstMonth = String(min(first, last).prefix(7))
        lastMonth = String(max(first, last).prefix(7))
        let startYear = Int(firstMonth.prefix(4)) ?? 1900
        let endYear = Int(lastMonth.prefix(4)) ?? 2100
        years = startYear...endYear
    }

    func contains(_ key: String) -> Bool {
        key >= first && key <= last && PlanningDateKey.date(key) != nil
    }

    func initialMonth(_ value: String) -> Date {
        let key = PlanningDateKey.date(value) == nil ? PlanningDateKey.string(Date()) : value
        let month = min(max(String(key.prefix(7)), firstMonth), lastMonth)
        return PlanningDateKey.date(month + "-01") ?? Date()
    }

    func containsMonth(_ key: String) -> Bool { key >= firstMonth && key <= lastMonth }
}

private struct NativeDateFieldCalendar: View {
    private static let months = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август",
                                 "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"]
    private static let weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
    private static let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: 0), count: 7)

    let value: String
    let bounds: NativeDateFieldBounds
    let select: (String) -> Void
    @State private var month: Date
    @FocusState private var focusedDay: String?

    init(value: String, bounds: NativeDateFieldBounds, select: @escaping (String) -> Void) {
        self.value = value
        self.bounds = bounds
        self.select = select
        _month = State(initialValue: bounds.initialMonth(value))
    }

    var body: some View {
        let year = PlanningDateKey.calendar.component(.year, from: month)
        let index = PlanningDateKey.calendar.component(.month, from: month)
        let key = PlanningDateKey.string(month).prefix(7)
        VStack(spacing: RollappStyle.gap) {
            HStack(spacing: RollappStyle.gap) {
                Menu {
                    ForEach(1...12, id: \.self) { candidate in
                        Button(Self.months[candidate - 1]) { move(year: year, index: candidate) }
                            .disabled(!bounds.containsMonth(Self.monthKey(year: year, index: candidate)))
                            .accessibilityAddTraits(candidate == index ? .isSelected : [])
                    }
                } label: { NativeTemporalFieldLabel(text: Self.months[index - 1], symbol: "chevron.down") }
                .buttonStyle(.plain)
                .menuOrder(.fixed)
                .accessibilityLabel("Месяц")
                .accessibilityValue(Self.months[index - 1])
                .accessibilityIdentifier("planning-date-month")

                Menu {
                    ForEach(bounds.years, id: \.self) { candidate in
                        Button(String(candidate)) { move(year: candidate, index: index) }
                            .accessibilityAddTraits(candidate == year ? .isSelected : [])
                    }
                } label: { NativeTemporalFieldLabel(text: String(year), symbol: "chevron.down") }
                .buttonStyle(.plain)
                .menuOrder(.fixed)
                .accessibilityLabel("Год")
                .accessibilityValue(String(year))
                .accessibilityIdentifier("planning-date-year")
            }

            LazyVGrid(columns: Self.columns, spacing: 2) {
                ForEach(Self.weekdays, id: \.self) { day in
                    Text(day).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        .frame(maxWidth: .infinity, minHeight: 28)
                        .accessibilityHidden(true)
                }
                ForEach(days(in: key)) { day in dayButton(day, inMonth: day.month == key) }
            }
            .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow, .pageUp, .pageDown]) { press in
                moveFocus(press.key)
            }
        }
    }

    private func dayButton(_ day: PlanningCalendarDay, inMonth: Bool) -> some View {
        let selected = day.id == value
        let enabled = bounds.contains(day.id)
        let today = day.id == PlanningDateKey.string(Date())
        return Button { select(day.id) } label: {
            Text(String(day.number)).font(RollappStyle.font(16, weight: selected ? 600 : 400))
                .frame(maxWidth: .infinity, minHeight: 40)
                .foregroundStyle(selected ? RollappStyle.card : enabled && inMonth ? RollappStyle.foreground : RollappStyle.muted)
                .background(selected ? RollappStyle.primary : today ? RollappStyle.secondary : .clear,
                            in: RoundedRectangle(cornerRadius: 8))
                .opacity(enabled || selected ? 1 : 0.5)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .focused($focusedDay, equals: day.id)
        .accessibilityLabel(calendarDateLabel(day.date))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("planning-date-day-" + day.id)
    }

    private func days(in key: Substring) -> [PlanningCalendarDay] {
        let days = PlanningCalendarPeriod.month.days(around: month)
        let last = days.lastIndex { $0.month == key } ?? days.endIndex - 1
        return Array(days.prefix((last / 7 + 1) * 7))
    }

    private static func monthKey(year: Int, index: Int) -> String { String(format: "%04d-%02d", year, index) }

    private func move(year: Int, index: Int) {
        month = bounds.initialMonth(Self.monthKey(year: year, index: index) + "-01")
    }

    private func moveFocus(_ key: KeyEquivalent) -> KeyPress.Result {
        guard let focusedDay, let date = PlanningDateKey.date(focusedDay) else { return .ignored }
        let offset: Int
        switch key {
        case .leftArrow, .pageUp: offset = -1
        case .rightArrow, .pageDown: offset = 1
        case .upArrow: offset = -7
        case .downArrow: offset = 7
        default: return .ignored
        }
        let unit: Calendar.Component = key == .pageUp || key == .pageDown ? .month : .day
        guard let next = PlanningDateKey.calendar.date(byAdding: unit, value: offset, to: date) else { return .handled }
        let target = PlanningDateKey.string(next)
        guard bounds.contains(target) else { return .handled }
        if target.prefix(7) != PlanningDateKey.string(month).prefix(7) {
            month = bounds.initialMonth(target)
            Task { @MainActor in
                await Task.yield()
                self.focusedDay = target
            }
        } else {
            self.focusedDay = target
        }
        return .handled
    }
}

struct NativeTemporalFieldLabel: View {
    let text: String
    let symbol: String
    var placeholder = false
    var invalid = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: RollappStyle.gap) {
            Text(text).font(RollappStyle.font(18))
                .foregroundStyle(placeholder ? RollappStyle.muted : RollappStyle.foreground)
                .lineLimit(1)
            Spacer(minLength: 0)
            RollappGlyph(symbol: symbol).foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
        .background(RollappStyle.card, in: shape)
        .overlay(shape.strokeBorder(invalid ? Color.red : RollappStyle.border))
        .contentShape(Rectangle())
    }
}
