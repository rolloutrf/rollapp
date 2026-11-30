import SwiftUI

struct NativeBookingPlannerContext {
    let selectedDate: Binding<Date>
    let period: Binding<PlanningCalendarPeriod>
    var manualScheduleRequest = 0
}

struct NativeBookingPlannerGrid<ToolbarActions: View>: View {
    let slots: [NativeBookingSlot]
    @Binding var selectedDate: Date
    @Binding var period: PlanningCalendarPeriod
    let busy: Bool
    let openSlot: (NativeBookingSlot) -> Void
    let select: (NativeBookingSchedule.Selection) -> Void
    let reject: (String) -> Void
    let refresh: () async -> Void
    let toolbarActions: ToolbarActions

    private var bookingSchedule: NativeBookingSchedule { .init(zone: PlanningDateKey.calendar.timeZone) }

    var body: some View {
        let days = period.days(around: selectedDate)
        NativeCalendarGrid(days: days, schedule: .init(bookings: slots, days: days, calendar: bookingSchedule.calendar),
            records: slots.map { .booking($0) }, selectedDate: $selectedDate, period: $period,
            busy: busy, canCreate: true, booking: true, open: { event in
                if let slot = event.booking { openSlot(slot) }
            }, create: { day, start, length in
                guard !busy, let date = days.first(where: { $0.id == day })?.date else { return }
                do {
                    select(try bookingSchedule.selection(day: date, minutes: start..<(start + length),
                                                         now: .now, existing: slots))
                } catch {
                    reject(error.localizedDescription)
                }
            }, refresh: refresh, toolbarActions: toolbarActions)
    }
}
