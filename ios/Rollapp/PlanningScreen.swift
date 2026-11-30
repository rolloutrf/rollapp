import Foundation
import SwiftUI

private enum PlanningLoadState {
    case loading
    case ready(PlanningBoard)
    case failed(String)
}

private struct PlanningEditorRoute: Identifiable {
    let task: PlanningTask?
    let defaultDueOn: String?
    var startMinute: Int? = nil
    var duration: Int? = nil
    var draft: NativeAssistantTaskDraft? = nil
    var id: String { task?.id ?? "new" }
}

private struct PlanningReadOnlyRoute: Identifiable {
    let task: PlanningTask
    var occurrence: PlanningCalendarOccurrence? = nil
    var id: String { occurrence?.id ?? task.id }
}

private enum PlanningMode: String, CaseIterable, Decodable {
    case todo, calendar, kanban

    var title: String {
        switch self {
        case .todo: return "To Do"
        case .calendar: return "Календарь"
        case .kanban: return "Kanban"
        }
    }
}

private struct NativePlanningSpace: Decodable, Identifiable {
    let id: String
    let kind: PlanningMode
    let title: String
}

struct PlanningTasksScreen: View {
    static let calendarPage = NativeModulePage(title: "Календарь", symbol: "calendar",
        endpoint: "/api/planning/tasks?view=calendar", collection: "tasks", intro: "")
    static let todoPage = NativeModulePage(title: "To Do на каждый день", symbol: "checklist",
        endpoint: "/api/planning/tasks?view=todo", collection: "tasks", intro: "")
    static let kanbanPage = NativeModulePage(title: "Kanban-доска", symbol: "rectangle.split.3x1",
        endpoint: "/api/planning/tasks?view=kanban", collection: "tasks", intro: "")

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var store: RollappStore
    @EnvironmentObject private var calendarSync: NativeCalendarSync
    let page: NativeModulePage
    private let initialSpace: String?
    private let planner: RollappPlanningNavigation?

    @State private var state = PlanningLoadState.loading
    @State private var editor: PlanningEditorRoute?
    @State private var subscriptionEditor: NativeCalendarSubscriptionEditor.Route?
    @State private var selectedDate: Date
    @State private var choosingDay = false
    @State private var pendingDay = Date()
    @State private var applyDay: Date?
    @State private var dailyTitle = ""
    @State private var dailyRelated: [NativePlanningRelatedChoice] = []
    @State private var dailyComposerError: String?
    @State private var dailySubmitting = false
    @State private var dailyRelatedPicker: DailyComposerOwner?
    @State private var operationError: String?
    @State private var readonlyTask: PlanningReadOnlyRoute?
    @State private var purchaseDestination: NativePurchaseDestination?
    @State private var mode: PlanningMode
    @State private var calendarPeriod = PlanningCalendarPeriod.month
    @State private var bookingManualRequest = 0
    @State private var deviceEvents: (scope: String, tasks: [PlanningTask], error: String?)?
    @State private var deviceLoadRevision = 0
    @State private var calendarConnection: NativeCalendarSyncTarget?
    @State private var scheduleUndo: ScheduleUndo?
    @State private var spaces: [PlanningMode: [NativePlanningSpace]] = [:]
    @State private var selection: [PlanningMode: String] = [:]
    @State private var spacesError: String?
    @State private var creatingSpace = false
    @State private var creatingKanbanColumn = false
    @State private var loadedScope: String?
    @State private var pendingAssistantDraft: NativeAssistantTaskDraft?

    private struct ScheduleUndo: Identifiable {
        let id = UUID()
        let taskID: String
        let accountID: String
        let scope: String
        let before: PlanningCalendarTaskSchedule
        let after: PlanningCalendarTaskSchedule
    }

    private struct DailyComposerOwner: Hashable, Identifiable {
        let accountID: String
        let space: String
        let day: String

        var id: Self { self }
    }

    private var dailyOwner: DailyComposerOwner? {
        guard mode == .todo, let selectedSpace, case let .signedIn(account) = store.session else { return nil }
        return .init(accountID: account.id, space: selectedSpace, day: PlanningDateKey.string(selectedDate))
    }

    private var switchesMode: Bool { page.title == "Планирование" }
    private var datedMode: Bool { mode != .kanban }
    private var currentSpaces: [NativePlanningSpace] { spaces[mode] ?? [] }
    private var selectedSpace: String? {
        selection[mode] ?? currentSpaces.first?.id ?? (mode == .kanban ? nil : "main")
    }
    private var scope: String { mode.rawValue + "/" + (selectedSpace ?? "") }
    private var bookingSelected: Bool { mode == .calendar && selectedSpace == NativeBookingCalendarRoute.spaceID }
    private var subscriptionAccountID: String? {
        guard mode == .calendar, selectedSpace == NativeCalendarSubscription.spaceID,
              case let .signedIn(account) = store.session else { return nil }
        return account.id
    }
    private var deviceEventsScope: String? {
        mode == .calendar && !bookingSelected && subscriptionAccountID == nil && scenePhase == .active ? scope : nil
    }
    private var calendarSyncTarget: NativeCalendarSyncTarget? {
        guard mode == .calendar, !bookingSelected, subscriptionAccountID == nil, let selectedSpace,
              case let .signedIn(account) = store.session else { return nil }
        return .init(accountID: account.id, spaceID: selectedSpace)
    }

    private var calendarSyncRevision: Int {
        calendarSyncTarget.map { calendarSync.revisions[$0, default: 0] } ?? 0
    }

    init(page: NativeModulePage, initialDay: String? = nil,
         initialPeriod: PlanningCalendarPeriod? = nil, initialSpace: String? = nil,
         assistantDraft: NativeAssistantTaskDraft? = nil, planner: RollappPlanningNavigation? = nil) {
        self.page = page
        self.initialSpace = initialSpace
        self.planner = planner
        let view = page.endpoint.split(separator: "?", maxSplits: 1).last
        let initialMode: PlanningMode = view == "view=calendar" ? .calendar
            : (view == "view=todo" || page.title == "To Do") ? .todo : .kanban
        _mode = State(initialValue: initialMode)
        _selectedDate = State(initialValue: initialDay.flatMap(PlanningDateKey.date) ?? Date())
        _calendarPeriod = State(initialValue: initialPeriod ?? .month)
        _pendingAssistantDraft = State(initialValue: assistantDraft)
        if let initialSpace {
            _selection = State(initialValue: [initialMode: initialSpace])
        }
    }

    var body: some View {
        GeometryReader { geometry in
            let desktop = geometry.size.width >= 768
            NavigationStack {
                VStack(spacing: 0) {
                    if switchesMode {
                        Picker("Раздел планирования", selection: $mode) {
                            ForEach(PlanningMode.allCases, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .frame(minHeight: RollappStyle.control)
                        .padding(.horizontal, 16)
                        .disabled(store.isSaving)
                    }
                    boardContent(width: geometry.size.width)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay(alignment: .bottom) {
                            if let scheduleUndo, scheduleUndo.scope == scope, !bookingSelected {
                                scheduleConfirmation(scheduleUndo)
                            }
                        }
                }
                .background(RollappStyle.background.ignoresSafeArea())
                .foregroundStyle(RollappStyle.foreground)
                .navigationTitle(subscriptionAccountID == nil ? page.title : "Календарь подписок")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(planner == nil ? .visible : .hidden, for: .navigationBar)
                .toolbarBackground(.hidden, for: .navigationBar)
                .toolbar {
                    if planner == nil {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Закрыть", systemImage: "xmark") { dismiss() }
                        }
                    }
                    if desktop && planner == nil {
                        ToolbarItem(placement: .principal) {
                            spaceSelector.frame(maxWidth: 420)
                        }
                    }
                }
                .safeAreaInset(edge: .top, spacing: 0) {
                    if desktop && mode != .todo { planningHeader(width: geometry.size.width) }
                }
                .overlay(alignment: .top) {
                    if desktop && mode == .todo { planningHeader(width: geometry.size.width) }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if planner == nil {
                        spaceActions(showSelector: !desktop)
                    } else {
                        Color.clear.frame(height: RollappDockMetrics.rowInset).allowsHitTesting(false)
                    }
                }
                .overlay(alignment: .bottom) {
                    if let planner, case let .signedIn(account) = store.session {
                        RollappActionDock(account: account, width: geometry.size.width, planner: planner, hasAdd: true) {
                            Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: true) }
                                .accessibilityLabel("Назад в приложение")
                                .keyboardShortcut(.cancelAction)
                            if !desktop {
                                spaceSelector
                            } else {
                                Spacer(minLength: 0)
                            }
                        } add: {
                            addMenu
                        }
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
        .task(id: mode) { await loadSpaces(mode) }
        .task(id: scope) { await load() }
        .task(id: scheduleUndo?.id) {
            guard let item = scheduleUndo else { return }
            try? await Task.sleep(for: .seconds(8))
            if !Task.isCancelled && item.id == scheduleUndo?.id { scheduleUndo = nil }
        }
        .onChange(of: scope) { scheduleUndo = nil }
        .onChange(of: dailyOwner) {
            dailyTitle = ""
            dailyRelated = []
            dailyRelatedPicker = nil
            dailyComposerError = nil
        }
        .onChange(of: dailyTitle) { dailyComposerError = nil }
        .task(id: deviceEventsScope) {
            guard deviceEventsScope != nil else { return }
            while !Task.isCancelled {
                await loadDeviceEvents()
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .onChange(of: calendarSyncRevision) { _, _ in
            if deviceEventsScope != nil { Task { await loadDeviceEvents() } }
        }
        .fullScreenCover(isPresented: $choosingDay, onDismiss: {
            if let applyDay { selectedDate = applyDay }
            applyDay = nil
        }) { dayPicker }
        .fullScreenCover(item: $dailyRelatedPicker) { owner in
            NativePlanningRelatedPicker(accountID: owner.accountID, selected: dailyRelated) { choices in
                if dailyOwner == owner { dailyRelated = choices }
            }
        }
        .sheet(item: $calendarConnection) { target in
            NativeCalendarConnectionScreen(target: target, spaceTitle: selectedSpaceTitle ?? page.title)
        }
        .fullScreenCover(item: $subscriptionEditor) { route in
            NativeCalendarSubscriptionEditor(route: route) { task in
                if subscriptionAccountID == route.accountID, loadedScope == scope { accept(task) }
            } deleted: { id in
                if subscriptionAccountID == route.accountID, loadedScope == scope { remove(id) }
            }
        }
        .fullScreenCover(item: $purchaseDestination) { destination in
            if case let .signedIn(account) = store.session {
                NativePurchaseDestinationScreen(destination: destination, accountID: account.id) { recorded in
                    Task {
                        await load()
                        if recorded { await store.refresh() }
                    }
                }
            }
        }
        .sheet(item: $editor) { route in
            if case let .ready(board) = state, loadedScope == scope, let selectedSpace,
               case let .signedIn(account) = store.session {
                PlanningTaskEditor(task: route.task, defaultDueOn: route.defaultDueOn,
                                   defaultStartMinute: route.startMinute, defaultDuration: route.duration,
                                   columns: board.columns, space: selectedSpace, accountID: account.id,
                                   assistantDraft: route.draft) { task in
                    accept(task)
                } onDeleted: { id in
                    remove(id)
                }
            }
        }
        .sheet(item: $readonlyTask) { route in
            let task = route.task
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(task.title).font(RollappStyle.font(30, weight: 760))
                        if task.isDeviceEvent { Text("Apple Calendar").foregroundStyle(RollappStyle.muted) }
                        if let organizer = task.organizerName { Text("Организатор · \(organizer)") }
                        if let occurrence = route.occurrence {
                            Text(calendarDateLabel(occurrence.day.date) + " · " + occurrence.timeLabel)
                                .foregroundStyle(RollappStyle.muted)
                        }
                        if let location = task.location.nonempty { Label(location, systemImage: "mappin") }
                        if let description = task.description.nonempty { Text(description).textSelection(.enabled) }
                        if !task.attendeeNames.isEmpty {
                            Text("Участники · \(task.attendeeNames.joined(separator: ", "))")
                                .foregroundStyle(RollappStyle.muted)
                        }
                        if task.isDeviceEvent {
                            Text("Изменения из Apple Calendar появятся после следующей синхронизации.")
                                .foregroundStyle(RollappStyle.muted)
                        }
                    }
                    .font(RollappStyle.font(18))
                    .frame(maxWidth: 648, alignment: .leading)
                    .padding(16)
                    .frame(maxWidth: .infinity)
                }
                .background(RollappStyle.background.ignoresSafeArea())
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Закрыть", systemImage: "xmark") { readonlyTask = nil }
                    }
                }
            }
        }
        .sheet(isPresented: $creatingSpace) {
            PlanningSpaceEditor(mode: mode) { space in
                spaces[space.kind, default: []].append(space)
                selection[space.kind] = space.id
            }
        }
        .sheet(isPresented: $creatingKanbanColumn) {
            let requestedScope = scope
            NativeKanbanColumnSheet(busy: store.isSaving) { title in
                try await applyKanban(.addColumn(title: title), requestedScope: requestedScope)
            }
        }
        .rollappError($operationError)
    }

    @ViewBuilder private func boardContent(width: CGFloat) -> some View {
        if bookingSelected, case let .signedIn(account) = store.session {
            NativeBookingCalendar(address: account.address, revision: 0,
                planner: .init(selectedDate: $selectedDate, period: $calendarPeriod, manualScheduleRequest: bookingManualRequest))
        } else if let spacesError {
            ContentUnavailableView {
                Label("Списки недоступны", systemImage: "wifi.exclamationmark")
            } description: {
                Text(spacesError)
            } actions: {
                Button("Повторить") { Task { await loadSpaces(mode) } }
            }
        } else if selectedSpace == nil, spaces[mode] != nil {
            ContentUnavailableView("Пока нет досок", systemImage: "rectangle.split.3x1")
        } else if loadedScope != scope {
            ProgressView("Загружаем задачи…")
        } else {
            switch state {
            case .loading:
                ProgressView("Загружаем задачи…")
            case let .failed(message):
                ContentUnavailableView {
                    Label("Планирование недоступно", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case let .ready(board):
                if mode == .calendar {
                    let external = deviceEvents.flatMap { $0.scope == scope ? $0 : nil }
                    NativePlanningCalendar(board: board, deviceEvents: external?.tasks ?? [],
                        deviceEventsError: external?.error, selectedDate: $selectedDate, period: $calendarPeriod,
                        busy: store.isSaving || store.isRefreshing, open: openCalendarEvent,
                        create: { day, start, duration in
                            guard !board.columns.isEmpty else { return }
                            if let accountID = subscriptionAccountID {
                                subscriptionEditor = .init(accountID: accountID, task: nil, day: day)
                            } else {
                                editor = .init(task: nil, defaultDueOn: day, startMinute: start, duration: duration)
                            }
                        }, saveSchedule: saveCalendarSchedule, refresh: load, reloadDeviceEvents: loadDeviceEvents,
                        synchronize: calendarSyncTarget.map { target in { calendarConnection = target } },
                        subscriptionAccountID: subscriptionAccountID)
                        .id(scope)
                } else if mode == .kanban {
                    let requestedScope = scope
                    NativeKanbanBoard(board: board, width: width, busy: store.isSaving || store.isRefreshing,
                        edit: openTask, setCompleted: { setCompleted($0, completed: $1, occurrence: nil) },
                        apply: { try await applyKanban($0, requestedScope: requestedScope) }, refresh: load)
                        .id(requestedScope)
                } else {
                    dailyContent(board, width: width)
                }
            }
        }
    }

    @ViewBuilder private func planningHeader(width: CGFloat) -> some View {
        if let planner, case let .signedIn(account) = store.session {
            let destination = NativePlanningFlow.Destination.tasks(planner.section,
                day: datedMode ? PlanningDateKey.string(selectedDate) : nil,
                period: mode == .calendar ? calendarPeriod : nil, space: selectedSpace)
            RollappPlanningHeader(account: account, width: width, destination: destination.url) {
                spaceSelector
            }
            .padding(.bottom, RollappStyle.gap)
        }
    }

    private var selectedSpaceTitle: String? {
        currentSpaces.first(where: { $0.id == selectedSpace })?.title
    }

    private var spaceSelector: some View {
        let symbol = mode == .calendar ? "calendar" : mode == .todo ? "checklist" : "rectangle.split.3x1"
        let prompt = mode == .calendar ? "Выберите календарь" : mode == .todo ? "Выберите To Do-лист" : "Выберите доску"
        let title = selectedSpaceTitle ?? (spaces[mode] == nil && spacesError == nil ? "Загрузка…" : prompt)
        return Menu {
            ForEach(currentSpaces) { space in
                Button(space.title, systemImage: space.id == selectedSpace ? "checkmark" : "list.bullet") {
                    selection[mode] = space.id
                }
            }
            if spacesError != nil {
                Button("Повторить загрузку") { Task { await loadSpaces(mode) } }
            } else if currentSpaces.isEmpty {
                Text(spaces[mode] == nil ? "Загрузка…" : "Нет доступных пространств")
            }
        } label: {
            RollappPlanningScopeLabel(title: title, symbol: symbol, expands: true)
        }
        .buttonStyle(.plain)
        .disabled(store.isSaving)
        .accessibilityLabel("Выбрать пространство планирования")
        .accessibilityValue(title)
    }

    private func spaceActions(showSelector: Bool) -> some View {
        HStack(spacing: RollappStyle.gap) {
            if showSelector {
                spaceSelector
            } else {
                Spacer(minLength: 0)
            }
            addMenu
        }
        .frame(maxWidth: showSelector ? 760 : .infinity)
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }

    private var addMenu: some View {
        Menu {
            if bookingSelected {
                Button("Разметить слот", systemImage: "calendar.badge.plus") { calendarPeriod = .day }
                Button("Добавить несколько слотов", systemImage: "plus") { bookingManualRequest += 1 }
            } else if case let .ready(board) = state, loadedScope == scope {
                if let accountID = subscriptionAccountID, !board.columns.isEmpty {
                    Button("Новая подписка", systemImage: "plus") {
                        subscriptionEditor = .init(accountID: accountID, task: nil, day: PlanningDateKey.string(selectedDate))
                    }
                } else if !board.columns.isEmpty {
                    Button(mode == .calendar ? "Новая задача в календаре" : mode == .kanban ? "Новая карточка" : "Новая задача",
                           systemImage: "plus") {
                        let day = PlanningCalendarDay(selectedDate)
                        let next = mode == .todo ? PlanningCalendarSchedule(tasks: board.tasks, days: [day]).nextTaskStart(on: day.id) : nil
                        editor = .init(task: nil, defaultDueOn: datedMode ? day.id : nil,
                                       startMinute: next, duration: mode == .todo ? 30 : nil)
                    }
                }
                if mode == .kanban {
                    Button("Добавить список", systemImage: "list.bullet.rectangle") { creatingKanbanColumn = true }
                }
            }
            if spaces[mode] != nil {
                Button(PlanningSpaceEditor.title(for: mode), systemImage: "plus.rectangle") { creatingSpace = true }
            }
        } label: {
            RollappControl(symbol: "plus", prominent: true, glass: true)
        }
        .buttonStyle(.plain)
        .disabled(store.isSaving || store.isRefreshing || (loadedScope != scope && spaces[mode] == nil))
        .accessibilityLabel("Добавить")
    }

    private func openCalendarEvent(_ event: PlanningCalendarOccurrence) {
        guard let task = event.task else { return }
        if let accountID = subscriptionAccountID, !task.isShared, !task.isDeviceEvent, !task.hasManagedSource {
            subscriptionEditor = .init(accountID: accountID, task: task, day: event.day.id)
        } else if !task.isShared, !task.isDeviceEvent, let purchaseSource = task.purchaseSource {
            purchaseDestination = purchaseSource.destination
        } else if task.isShared || task.isDeviceEvent || task.hasManagedSource {
            readonlyTask = .init(task: task, occurrence: event)
        } else {
            editor = .init(task: task, defaultDueOn: nil)
        }
    }

    private func openTask(_ task: PlanningTask) {
        if !task.isShared, !task.isDeviceEvent, let purchaseSource = task.purchaseSource {
            purchaseDestination = purchaseSource.destination
        } else if task.isShared || task.isDeviceEvent || task.hasManagedSource {
            readonlyTask = .init(task: task)
        } else {
            editor = .init(task: task, defaultDueOn: nil)
        }
    }

    private func applyKanban(_ change: PlanningKanbanChange, requestedScope: String) async throws {
        guard mode == .kanban, scope == requestedScope, loadedScope == requestedScope, let selectedSpace,
              case let .signedIn(account) = store.session else {
            throw CancellationError()
        }
        let result = try await store.updateKanban(change, space: selectedSpace, expectedAccountID: account.id)
        guard scope == requestedScope, loadedScope == requestedScope, case var .ready(board) = state else { return }
        if let columns = result.columns { board.columns = columns }
        if let tasks = result.tasks { board.tasks = tasks }
        state = .ready(board)
        if let task = result.task { accept(task) }
    }

    private func scheduleConfirmation(_ item: ScheduleUndo) -> some View {
        HStack(spacing: 8) {
            Text(subscriptionAccountID == nil ? "Расписание обновлено" : "Дата списания обновлена")
                .font(RollappStyle.font(15, weight: 600))
            Button("Отменить") { Task { await undoSchedule(item) } }
                .buttonStyle(RollappPageActionStyle())
                .disabled(store.isSaving || store.isRefreshing)
        }
        .padding(8)
        .padding(.leading, 8)
        .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private func saveCalendarSchedule(_ event: PlanningCalendarOccurrence, _ next: PlanningCalendarTaskSchedule) {
        guard !store.isSaving, !store.isRefreshing, mode == .calendar, let space = selectedSpace,
              case let .signedIn(account) = store.session,
              loadedScope == scope, case let .ready(board) = state,
              let original = event.task, let source = board.tasks.first(where: { $0.id == original.id }),
              source == original, source.canReschedule else { return }
        let before = PlanningCalendarTaskSchedule(source)
        let subscription = space == NativeCalendarSubscription.spaceID
        guard !subscription || next.dueOn != before.dueOn else { return }
        let scheduled = subscription ? PlanningCalendarTaskSchedule(subscriptionDay: next.dueOn) : next
        guard scheduled != before else { return }
        let requestedScope = scope
        Task {
            do {
                let task = try await store.updatePlanningSchedule(scheduled, expected: before, id: source.id,
                                                                  space: space, expectedAccountID: account.id)
                guard scope == requestedScope, loadedScope == requestedScope else { return }
                accept(task)
                scheduleUndo = .init(taskID: task.id, accountID: account.id, scope: requestedScope, before: before, after: .init(task))
            } catch is CancellationError {
                return
            } catch {
                if scope == requestedScope { operationError = error.localizedDescription }
            }
        }
    }

    private func undoSchedule(_ item: ScheduleUndo) async {
        guard !store.isSaving, !store.isRefreshing, scheduleUndo?.id == item.id, scope == item.scope,
              let space = selectedSpace else { return }
        do {
            let task = try await store.updatePlanningSchedule(item.before, expected: item.after, id: item.taskID,
                                                              space: space, expectedAccountID: item.accountID)
            guard scope == item.scope, loadedScope == item.scope else { return }
            accept(task)
            scheduleUndo = nil
        } catch is CancellationError {
            return
        } catch {
            if scope == item.scope { operationError = error.localizedDescription }
        }
    }

    private func dailyContent(_ board: PlanningBoard, width: CGFloat) -> some View {
        let day = PlanningCalendarDay(selectedDate)
        let occurrences = PlanningCalendarSchedule(tasks: board.tasks, days: [day])[day.id]
        let active = occurrences.filter { !$0.completed }
        let completed = occurrences.filter(\.completed)
        let undated = board.tasks.filter { $0.dueOn.isEmpty && !$0.archived && !$0.completed && $0.noteSource != nil }
        let inset = RollappStyle.inset(width)
        let headerInset = width >= 768 && planner != nil
            ? RollappStyle.headerTop(width) + RollappStyle.control + RollappStyle.gap : 0
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if width >= 768 {
                    NativePlanningDayRibbon(selection: $selectedDate, width: width, inset: inset)
                } else {
                    dateControls.padding(.horizontal, inset)
                }
                VStack(alignment: .leading, spacing: 16) {
                    if occurrences.isEmpty && undated.isEmpty {
                        RollappEmptyState(symbol: "calendar", title: "Свободный день",
                            message: "Добавьте задачу, и она появится здесь и в календаре.")
                    } else {
                        dailyRows(active, label: "Нужно сделать")
                        dailyRows(completed, label: "Выполнено")
                        if !undated.isEmpty {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Задачи из заметок без даты")
                                    .font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                                ForEach(undated) { taskCard($0, completed: false) }
                            }
                        }
                    }
                }
                .frame(maxWidth: 760, alignment: .leading)
                .padding(.horizontal, inset)
                .frame(maxWidth: .infinity)
            }
            .padding(.top, headerInset + 16)
            .padding(.bottom, 16)
        }
        .rollappTransparentScrollEdge(.vertical)
        .refreshable { await load() }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if width >= 768, let owner = dailyOwner, !board.columns.isEmpty {
                NativeDailyComposer(title: $dailyTitle, related: $dailyRelated, error: dailyComposerError,
                    busy: dailySubmitting || store.isSaving || store.isRefreshing, openAuxiliary: { dailyRelatedPicker = owner },
                    submit: { submitDailyTask(owner) })
                    .id(owner)
                    .frame(maxWidth: 576)
                    .padding(.horizontal, inset)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func submitDailyTask(_ owner: DailyComposerOwner) {
        let title = dailyTitle.trimmed
        guard (1...200).contains(title.utf16.count), !dailySubmitting, !store.isSaving, !store.isRefreshing,
              dailyOwner == owner, loadedScope == scope, case let .ready(board) = state,
              let column = board.columns.first(where: { !$0.isComplete }) ?? board.columns.first,
              let date = PlanningDateKey.date(owner.day) else { return }
        let schedule = PlanningCalendarSchedule(tasks: board.tasks, days: [.init(date)])
        let start = schedule.nextTaskStart(on: owner.day).map(PlanningDateKey.clock) ?? ""
        let draft = PlanningTaskDraft(title: title, description: "", expectedResult: "", actualResult: "",
            dueOn: owner.day, columnId: column.id, completed: false, startTime: start,
            durationMinutes: 30, recurrence: nil, location: "", relatedItems: dailyRelated.map(\.item))
        let requestedScope = scope
        dailySubmitting = true
        dailyComposerError = nil
        Task {
            defer { dailySubmitting = false }
            do {
                let task = try await store.savePlanningTask(draft, id: nil, space: owner.space, expectedAccountID: owner.accountID)
                guard loadedScope == requestedScope, scope == requestedScope,
                      case let .signedIn(account) = store.session, account.id == owner.accountID else { return }
                accept(task)
                if dailyOwner == owner {
                    dailyTitle = ""
                    dailyRelated = []
                }
            } catch is CancellationError {
                return
            } catch {
                if dailyOwner == owner { dailyComposerError = error.localizedDescription }
            }
        }
    }

    @ViewBuilder private func dailyRows(_ occurrences: [PlanningCalendarOccurrence], label: String) -> some View {
        if !occurrences.isEmpty {
            LazyVStack(alignment: .leading, spacing: 2) {
                ForEach(occurrences) { item in
                    if let task = item.task {
                        taskCard(task, completed: item.completed, occurrence: task.recurrence == nil ? nil : item.day.id,
                                 time: item.interval.map { PlanningDateKey.clock($0.lowerBound) })
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(label)
        }
    }

    private var dateControls: some View {
        HStack(spacing: RollappStyle.gap) {
            Button { shiftDay(-1) } label: { RollappControl(symbol: "chevron.left") }
                .accessibilityLabel("Предыдущий день")
            Button {
                pendingDay = selectedDate
                choosingDay = true
            } label: {
                let locale = Locale(identifier: "ru_RU")
                let day = selectedDate.formatted(.dateTime.day(.twoDigits).month(.twoDigits).locale(locale))
                let weekday = selectedDate.formatted(.dateTime.weekday(.abbreviated).locale(locale))
                Text(day + ", " + weekday.capitalized)
                    .font(RollappStyle.font(18))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                    .background(RollappStyle.secondary, in: Capsule())
                    .contentShape(Capsule())
            }
            .accessibilityLabel("Выбрать дату")
            .accessibilityValue(selectedDate.formatted(.dateTime.weekday(.wide).day().month(.wide).year().locale(Locale(identifier: "ru_RU"))))
            Button { shiftDay(1) } label: { RollappControl(symbol: "chevron.right") }
                .accessibilityLabel("Следующий день")
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Выбор дня")
    }

    private var dayPicker: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Выбрать дату").font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            ScrollView {
                DatePicker("Дата", selection: $pendingDay, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .labelsHidden()
                    .environment(\.locale, Locale(identifier: "ru_RU"))
                    .frame(maxWidth: 380)
                    .frame(maxWidth: .infinity)
            }
            HStack(spacing: RollappStyle.gap) {
                Button { choosingDay = false } label: { RollappControl(symbol: "chevron.left", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Назад")
                    .keyboardShortcut(.cancelAction)
                Button("Выбрать") {
                    applyDay = pendingDay
                    choosingDay = false
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            }
        }
        .padding(16)
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
    }

    private func taskCard(_ task: PlanningTask, completed: Bool, occurrence: String? = nil, time: String? = nil) -> some View {
        let readOnly = task.isShared || task.isDeviceEvent || task.hasManagedSource
        let purchase = task.isShared || task.isDeviceEvent ? nil : task.purchaseSource
        let marked = completed || purchase?.hasOutcome == true
        let context = ((purchase?.context ?? []) + [task.dailyRelatedTitles.joined(separator: ", ")])
            .filter { !$0.isEmpty }.joined(separator: " · ")
        return HStack(spacing: 10) {
            if purchase == nil {
                if readOnly {
                    RollappGlyph(symbol: "eye")
                        .foregroundStyle(RollappStyle.muted)
                } else {
                    Button {
                        setCompleted(task, completed: !completed, occurrence: occurrence)
                    } label: {
                        Image(systemName: completed ? "checkmark.square.fill" : "square")
                            .font(.system(size: 22))
                            .frame(width: 44, height: 48)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isSaving || store.isRefreshing)
                    .accessibilityLabel("Выполнено: " + task.title)
                    .accessibilityAddTraits(completed ? .isSelected : [])
                }
            }
            Button { openTask(task) } label: {
                HStack(spacing: 12) {
                    if let purchase {
                        RollappGlyph(symbol: purchase.symbol).foregroundStyle(RollappStyle.muted)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(task.title)
                            .strikethrough(marked)
                            .foregroundStyle(marked ? RollappStyle.muted : RollappStyle.foreground)
                        if !context.isEmpty {
                            Text(context).lineLimit(1).foregroundStyle(RollappStyle.muted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let time {
                        Text(time).monospacedDigit().foregroundStyle(RollappStyle.muted)
                    }
                }
                .font(RollappStyle.font(18))
                .padding(.vertical, 8)
                .frame(minHeight: 52)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(purchase?.actionName(taskTitle: task.title) ?? (readOnly ? task.title : "Редактировать задачу: " + task.title))
            .accessibilityValue([context.nonempty, time].compactMap { $0 }.joined(separator: " · "))
        }
    }

    private func shiftDay(_ amount: Int) {
        selectedDate = PlanningCalendarPeriod.day.shifted(selectedDate, by: amount)
    }

    private func setCompleted(_ task: PlanningTask, completed: Bool, occurrence: String?) {
        guard !store.isSaving, !store.isRefreshing, !task.isShared, !task.isDeviceEvent, !task.hasManagedSource,
              let selectedSpace, loadedScope == scope else { return }
        let requestedScope = scope
        Task {
            do {
                let saved = try await store.setPlanningTaskCompleted(task.id, completed: completed,
                    occurrence: occurrence, space: selectedSpace)
                guard loadedScope == requestedScope, scope == requestedScope else { return }
                accept(saved)
            } catch {
                if scope == requestedScope { operationError = error.localizedDescription }
            }
        }
    }

    private func load() async {
        guard let selectedSpace, !bookingSelected else { return }
        let requestedScope = scope
        loadedScope = requestedScope
        state = .loading
        do {
            let board = try await store.planningBoard(space: selectedSpace, calendar: mode == .calendar)
            try Task.checkCancellation()
            guard scope == requestedScope else { return }
            state = .ready(board)
            if let draft = pendingAssistantDraft, editor == nil {
                pendingAssistantDraft = nil
                editor = .init(task: nil, defaultDueOn: draft.day,
                               startMinute: draft.startTime.flatMap(PlanningDateKey.minutes),
                               duration: draft.durationMinutes, draft: draft)
            }
        } catch is CancellationError {
            return
        } catch {
            if scope == requestedScope { state = .failed(error.localizedDescription) }
        }
    }

    private func loadSpaces(_ requestedMode: PlanningMode) async {
        struct Response: Decodable { let spaces: [NativePlanningSpace] }
        spacesError = nil
        do {
            let data = try await store.nativeData(path: "/api/planning/spaces?kind=\(requestedMode.rawValue)")
            let result = try JSONDecoder().decode(Response.self, from: data)
            guard mode == requestedMode, !Task.isCancelled else { return }
            var available = result.spaces.filter { requestedMode != .kanban || $0.id != "main" }
            if requestedMode == .calendar {
                available.removeAll { $0.id == NativeBookingCalendarRoute.spaceID || $0.id == NativeCalendarSubscription.spaceID }
                available.append(.init(id: NativeCalendarSubscription.spaceID, kind: .calendar,
                                       title: NativeCalendarSubscription.title))
                available.append(.init(id: NativeBookingCalendarRoute.spaceID, kind: .calendar,
                                       title: NativeBookingCalendarRoute.title))
            }
            spaces[requestedMode] = available
            if let id = selection[requestedMode], id != initialSpace, !available.contains(where: { $0.id == id }) {
                selection[requestedMode] = nil
            }
        } catch is CancellationError {
            return
        } catch {
            if mode == requestedMode { spacesError = error.localizedDescription }
        }
    }

    private func loadDeviceEvents() async {
        guard let selectedSpace, let requestedScope = deviceEventsScope else { return }
        deviceLoadRevision += 1
        let revision = deviceLoadRevision
        do {
            let tasks = try await store.planningDeviceEvents(space: selectedSpace)
            guard !Task.isCancelled, deviceEventsScope == requestedScope, revision == deviceLoadRevision else { return }
            deviceEvents = (requestedScope, tasks, nil)
        } catch {
            guard !Task.isCancelled, deviceEventsScope == requestedScope, revision == deviceLoadRevision else { return }
            let previous = deviceEvents.flatMap { $0.scope == requestedScope ? $0.tasks : nil }
            deviceEvents = (requestedScope, previous ?? [], error.localizedDescription)
        }
    }

    private func accept(_ task: PlanningTask) {
        guard case var .ready(board) = state else { return }
        if let index = board.tasks.firstIndex(where: { $0.id == task.id }) {
            board.tasks[index] = task
        } else {
            board.tasks.insert(task, at: 0)
        }
        state = .ready(board)
    }

    private func remove(_ id: String) {
        guard case var .ready(board) = state else { return }
        board.tasks.removeAll { $0.id == id }
        state = .ready(board)
    }
}

private struct PlanningSpaceEditor: View {
    @EnvironmentObject private var store: RollappStore
    let mode: PlanningMode
    let saved: (NativePlanningSpace) -> Void
    @State private var name = ""

    private struct Response: Decodable { let space: NativePlanningSpace }

    static func title(for mode: PlanningMode) -> String {
        switch mode {
        case .todo: return "Новый To Do-лист"
        case .calendar: return "Новый календарь"
        case .kanban: return "Новая доска"
        }
    }

    var body: some View {
        RollappForm(title: Self.title(for: mode), valid: (1...100).contains(name.trimmed.count)) {
            TextField("Название", text: $name)
        } save: {
            let data = try await store.nativeJSON(path: "/api/planning/spaces", method: "POST",
                                                  object: ["title": name.trimmed, "kind": mode.rawValue])
            saved(try JSONDecoder().decode(Response.self, from: data).space)
        }
    }
}

struct NativePlanningDayRibbon: View {
    @Binding var selection: Date
    let width: CGFloat
    let inset: CGFloat
    var today = PlanningDateKey.string(Date())
    var dayHints: [String: String] = [:]
    var identifierPrefix = "native-todo"
    @FocusState private var focusedDay: String?

    private let locale = Locale(identifier: "ru_RU")
    private var selectedKey: String { PlanningDateKey.string(selection) }

    var body: some View {
        let days = (-31...31).map {
            PlanningCalendarDay(PlanningCalendarPeriod.day.shifted(selection, by: $0))
        }
        ScrollViewReader { scroll in
            RollappHorizontalRail(width: width, inset: inset) {
                ForEach(days) { day in
                    let selected = day.id == selectedKey
                    let title = day.date.formatted(.dateTime.weekday(.abbreviated).locale(locale)).capitalized
                        + ", " + day.date.formatted(.dateTime.month(.wide).locale(locale))
                    Button {
                        selection = day.date
                    } label: {
                        RollappListTileContent(title: title, count: String(day.number), selected: selected,
                                               selectedInk: RollappStyle.background)
                            .background(selected ? RollappStyle.primary : RollappStyle.secondary, in: RollappListTileContent.shape)
                            .overlay(alignment: .bottomTrailing) {
                                if day.id == today {
                                    Circle().fill(selected ? RollappStyle.background : RollappStyle.primary)
                                        .frame(width: 4, height: 4).padding(12)
                                        .accessibilityHidden(true)
                                }
                            }
                            .overlay(alignment: .trailing) {
                                if dayHints[day.id] != nil {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(selected ? RollappStyle.background : RollappStyle.primary)
                                        .padding(.trailing, 12).padding(.top, 22)
                                        .accessibilityHidden(true)
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(day.date.formatted(.dateTime.weekday(.wide).day().month(.wide).year().locale(locale)))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityHint(dayHints[day.id] ?? "")
                    .accessibilityIdentifier(identifierPrefix + "-day-" + day.id)
                    .focused($focusedDay, equals: day.id)
                    .id(day.id)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Выбрать день")
            .accessibilityIdentifier(identifierPrefix + "-day-ribbon")
            .onChange(of: selectedKey, initial: true) { _, key in
                scroll.scrollTo(key, anchor: .center)
            }
            .onChange(of: width) { _, _ in scroll.scrollTo(selectedKey, anchor: .center) }
            .onKeyPress(keys: [.leftArrow, .rightArrow, .pageUp, .pageDown, .home]) { press in
                let offsets: [KeyEquivalent: Int] = [.leftArrow: -1, .rightArrow: 1, .pageUp: -7, .pageDown: 7]
                selection = offsets[press.key].map { PlanningCalendarPeriod.day.shifted(selection, by: $0) } ??
                    PlanningDateKey.date(today) ?? Date()
                focusedDay = selectedKey
                return .handled
            }
        }
    }
}

private struct PlanningTaskEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore

    let task: PlanningTask?
    let columns: [PlanningColumn]
    let space: String
    let accountID: String
    let onSaved: (PlanningTask) -> Void
    let onDeleted: (String) -> Void

    @State private var title: String
    @State private var description: String
    @State private var expectedResult: String
    @State private var actualResult: String
    @State private var location: String
    @State private var columnID: String
    @State private var completed: Bool
    @State private var dueEnabled: Bool
    @State private var dueDate: Date
    @State private var timeEnabled: Bool
    @State private var startTime: Date
    @State private var durationMinutes: Int
    @State private var recurrence: String
    @State private var untilEnabled: Bool
    @State private var untilDate: Date
    @State private var error: String?
    @State private var confirmDelete = false
    @State private var showingSource: PlanningTask.NoteSource?
    @State private var choosingRelated = false
    @State private var related: [NativePlanningRelatedChoice]
    @State private var contactIDs: [String]
    @State private var attendeeIDs: [String]

    init(task: PlanningTask?, defaultDueOn: String?, defaultStartMinute: Int?, defaultDuration: Int?,
         columns: [PlanningColumn], space: String, accountID: String, assistantDraft: NativeAssistantTaskDraft? = nil,
         onSaved: @escaping (PlanningTask) -> Void, onDeleted: @escaping (String) -> Void) {
        self.task = task
        self.columns = columns
        self.space = space
        self.accountID = accountID
        self.onSaved = onSaved
        self.onDeleted = onDeleted
        let dueKey = task?.dueOn.nonempty ?? defaultDueOn
        let recurrence = task?.recurrence
        let initialTime = task?.startTime.nonempty ?? defaultStartMinute.map(PlanningDateKey.clock)
        _title = State(initialValue: task?.title ?? assistantDraft?.title ?? "")
        _description = State(initialValue: task?.description ?? assistantDraft?.description ?? "")
        _expectedResult = State(initialValue: task?.expectedResult ?? "")
        _actualResult = State(initialValue: task?.actualResult ?? "")
        _location = State(initialValue: task?.location ?? "")
        _columnID = State(initialValue: task?.columnId ?? columns.first(where: { !$0.isComplete })?.id ?? columns.first?.id ?? "todo")
        _completed = State(initialValue: task?.completed ?? false)
        _dueEnabled = State(initialValue: dueKey != nil)
        _dueDate = State(initialValue: dueKey.flatMap(PlanningDateKey.date) ?? Date())
        _timeEnabled = State(initialValue: initialTime != nil)
        _startTime = State(initialValue: initialTime.flatMap(PlanningDateKey.time) ?? Date())
        _durationMinutes = State(initialValue: task?.durationMinutes ?? defaultDuration ?? 60)
        _recurrence = State(initialValue: recurrence?.frequency ?? "")
        _untilEnabled = State(initialValue: recurrence?.until.nonempty != nil)
        _untilDate = State(initialValue: recurrence?.until.nonempty.flatMap(PlanningDateKey.date) ?? Date())
        _related = State(initialValue: (task?.relatedItems ?? []).map { .init(item: $0) })
        _contactIDs = State(initialValue: task?.contactIDs ?? [])
        _attendeeIDs = State(initialValue: task?.attendeeIDs ?? [])
    }

    private var missingMeetingDate: Bool { !dueEnabled && !attendeeIDs.isEmpty }

    private var extendsPastMidnight: Bool {
        guard dueEnabled, timeEnabled,
              let minutes = PlanningDateKey.minutes(PlanningDateKey.timeString(startTime)) else { return false }
        return durationMinutes > 1440 - minutes
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Задача") {
                    TextField("Название", text: $title, axis: .vertical)
                        .lineLimit(1...3)
                        .accessibilityLabel("Название задачи")
                        .accessibilityIdentifier("native-task-title")
                    TextField("Описание", text: $description, axis: .vertical).lineLimit(3...8)
                    TextField("Место", text: $location, axis: .vertical).lineLimit(1...3)
                    Picker("Список", selection: $columnID) {
                        ForEach(columns) { Text($0.title).tag($0.id) }
                    }
                    Toggle("Выполнено", isOn: $completed)
                }
                Section("Расписание") {
                    Toggle("Указать дату", isOn: $dueEnabled)
                    if missingMeetingDate {
                        Text("Укажите дату встречи с участниками")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            .accessibilityIdentifier("native-task-invite-needs-date")
                    }
                    if dueEnabled {
                        DatePicker("Дата", selection: $dueDate, displayedComponents: .date)
                        Toggle("Указать время", isOn: $timeEnabled)
                        if timeEnabled {
                            DatePicker("Начало", selection: $startTime, displayedComponents: .hourAndMinute)
                            Stepper("Длительность: \(durationMinutes) мин", value: $durationMinutes,
                                    in: 15...1440, step: 15)
                            if extendsPastMidnight {
                                Text("Задача должна заканчиваться в пределах выбранного дня")
                                    .foregroundStyle(RollappStyle.muted)
                            }
                        }
                        Picker("Повтор", selection: $recurrence) {
                            Text("Не повторять").tag("")
                            Text("Каждый день").tag("daily")
                            Text("По будням").tag("weekdays")
                            Text("Каждую неделю").tag("weekly")
                            Text("Каждый месяц").tag("monthly")
                            Text("Каждый год").tag("yearly")
                        }
                        if !recurrence.isEmpty {
                            Toggle("Ограничить повтор", isOn: $untilEnabled)
                            if untilEnabled {
                                DatePicker("Повторять до", selection: $untilDate,
                                           in: PlanningDateKey.calendar.startOfDay(for: dueDate)...,
                                           displayedComponents: .date)
                            }
                        }
                    }
                }
                Section("Результат") {
                    TextField("Ожидаемый результат", text: $expectedResult, axis: .vertical).lineLimit(2...6)
                    TextField("Фактический результат", text: $actualResult, axis: .vertical).lineLimit(2...6)
                }
                Section("Связанные объекты") {
                    Button(related.isEmpty ? "Добавить связь" : "Выбрано: \(related.count)", systemImage: "link") {
                        choosingRelated = true
                    }
                    .accessibilityIdentifier("native-task-related")
                    if !related.isEmpty {
                        NativePlanningRelatedPreviews(choices: $related, label: "Выбранные объекты", busy: store.isSaving)
                    }
                }
                NativePlanningPeoplePicker(kind: .contact, accountID: accountID, selection: $contactIDs,
                    summaries: task?.contacts ?? [], busy: store.isSaving)
                NativePlanningPeoplePicker(kind: .attendee, accountID: accountID, selection: $attendeeIDs,
                    summaries: task?.attendees ?? [], busy: store.isSaving)
                if let note = task?.noteSource {
                    Section("Исходная заметка") {
                        Button(note.title, systemImage: "doc.text") { showingSource = note }
                    }
                }
                if let task {
                    Section {
                        Button("Удалить задачу", role: .destructive) { confirmDelete = true }
                            .disabled(store.isSaving)
                    }
                    .accessibilityLabel("Удалить задачу \(task.title)")
                }
            }
            .navigationTitle(task == nil ? "Новая задача" : "Задача")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }.disabled(store.isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить", action: save)
                        .disabled(title.trimmed.isEmpty || columnID.isEmpty || extendsPastMidnight || missingMeetingDate || store.isSaving)
                }
            }
        }
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(store.isSaving)
        .fullScreenCover(isPresented: $choosingRelated) {
            NativePlanningRelatedPicker(accountID: accountID, selected: related) { related = $0 }
        }
        .fullScreenCover(item: $showingSource) { note in
            if case let .signedIn(account) = store.session {
                NativePlanningNotesScreen(accountID: account.id, initialNoteID: note.id)
            }
        }
        .rollappError($error)
        .alert("Удалить задачу?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive, action: delete)
        } message: {
            Text(task?.title ?? "")
        }
    }

    private func save() {
        guard !missingMeetingDate, !store.isSaving else { return }
        let recurrenceValue = dueEnabled && !recurrence.isEmpty
            ? PlanningRecurrence(frequency: recurrence,
                                 until: untilEnabled ? PlanningDateKey.string(untilDate) : "") : nil
        let items = related.map(\.item)
        let draft = PlanningTaskDraft(
            title: title.trimmed, description: description.trimmed,
            expectedResult: expectedResult.trimmed, actualResult: actualResult.trimmed,
            dueOn: dueEnabled ? PlanningDateKey.string(dueDate) : "", columnId: columnID,
            completed: completed, startTime: dueEnabled && timeEnabled ? PlanningDateKey.timeString(startTime) : "",
            durationMinutes: durationMinutes, recurrence: recurrenceValue, location: location.trimmed,
            relatedItems: items == (task?.relatedItems ?? []) ? nil : items,
            contactIDs: contactIDs == (task?.contactIDs ?? []) ? nil : contactIDs,
            attendeeIDs: attendeeIDs == (task?.attendeeIDs ?? []) ? nil : attendeeIDs
        )
        Task {
            do {
                let saved = try await store.savePlanningTask(draft, id: task?.id, space: space, expectedAccountID: accountID)
                onSaved(saved)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func delete() {
        guard let task else { return }
        Task {
            do {
                try await store.deletePlanningTask(task.id, space: space)
                onDeleted(task.id)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}
