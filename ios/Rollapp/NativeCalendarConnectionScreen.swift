import EventKit
import SwiftUI

struct NativeCalendarConnectionScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var store: RollappStore
    @EnvironmentObject private var sync: NativeCalendarSync

    let target: NativeCalendarSyncTarget
    let spaceTitle: String

    @State private var status: NativeCalendarDeviceStatus?
    @State private var choice = NativeCalendarSyncSettings()
    @State private var loading = true
    @State private var error: String?
    @State private var notice: String?
    @State private var confirmingDisconnect = false

    private var anotherDeviceConnected: Bool {
        guard let owner = status?.deviceId else { return false }
        return owner != sync.deviceID
    }

    private var canSynchronize: Bool {
        !loading && !sync.busy && status != nil && sync.deviceID != nil && !anotherDeviceConnected &&
            sync.access == .fullAccess && !choice.selected.isEmpty &&
            choice.selected.isSubset(of: Set(sync.calendars.map(\.id)))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    connectionSummary
                    if status != nil, !anotherDeviceConnected { calendarSelection }
                    if let error = error ?? sync.automaticErrors[target] {
                        Text(error)
                            .foregroundStyle(RollappStyle.muted)
                            .accessibilityIdentifier("calendar-connection-error")
                    }
                    if let notice { Text(notice).accessibilityAddTraits(.updatesFrequently) }
                    if status == nil && !loading {
                        Button("Повторить") { Task { await load() } }
                            .buttonStyle(RollappPageActionStyle())
                    }
                }
                .font(RollappStyle.font(18))
                .frame(maxWidth: 592, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Календарь устройства")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") { dismiss() }.disabled(sync.busy)
                }
            }
            .safeAreaInset(edge: .bottom) { footer }
        }
        .interactiveDismissDisabled(sync.busy)
        .task {
            sync.beginEditing(target)
            choice = sync.settings(for: target)
            await load()
        }
        .onDisappear { sync.endEditing(target) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { sync.refreshCalendars() }
        }
        .onReceive(sync.changes) { _ in sync.refreshCalendars() }
        .alert("Отключить устройство?", isPresented: $confirmingDisconnect) {
            Button("Отмена", role: .cancel) {}
            let deviceID = status?.deviceId
            Button("Отключить", role: .destructive) { Task { await disconnect(expectedDeviceID: deviceID) } }
        } message: {
            Text("Импортированные встречи будут скрыты в календаре Rollapp. События Apple Calendar сохранятся на устройстве.")
        }
    }

    private var connectionSummary: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("События Apple Calendar в Rollapp").font(RollappStyle.font(20, weight: 650))
                .accessibilityAddTraits(.isHeader)
            Text(status?.title ?? spaceTitle)
                .font(RollappStyle.font(18, weight: 600))
            if loading {
                ProgressView("Проверяем подключение…")
            } else if let status {
                if status.connected {
                    Text(status.deviceName ?? "Ожидаем первое обновление").foregroundStyle(RollappStyle.muted)
                    if let value = status.lastSyncedAt {
                        let date = (try? Date(value, strategy: .iso8601))
                            ?? (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
                        if let date {
                            Text("Последнее обновление · \(date.formatted(.dateTime.day().month().hour().minute().locale(Locale(identifier: "ru_RU"))))")
                                .foregroundStyle(RollappStyle.muted)
                        }
                    }
                    if let count = status.eventCount {
                        Text("Событий · \(count)").foregroundStyle(RollappStyle.muted)
                    }
                    if anotherDeviceConnected {
                        Text("Этот календарь Rollapp уже синхронизируется с другого устройства.")
                            .foregroundStyle(RollappStyle.muted)
                    }
                } else {
                    Text("Устройство не подключено").foregroundStyle(RollappStyle.muted)
                }
            }
        }
    }

    @ViewBuilder private var calendarSelection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Календари устройства").font(RollappStyle.font(20, weight: 650))
                .accessibilityAddTraits(.isHeader)
            switch sync.access {
            case .fullAccess:
                Text("Выберите календари для синхронизации. Rollapp получит названия, описания, места и время событий за последние 30 дней и на 365 дней вперёд.")
                    .foregroundStyle(RollappStyle.muted)
                if sync.calendars.isEmpty {
                    Text("На устройстве пока нет доступных календарей.").foregroundStyle(RollappStyle.muted)
                }
                ForEach(sync.calendars) { calendar in
                    Toggle(isOn: Binding(get: { choice.selected.contains(calendar.id) }, set: { selected in
                        if selected { choice.selected.insert(calendar.id) }
                        else { choice.selected.remove(calendar.id) }
                    })) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(calendar.title)
                            Text(calendar.source).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                    }
                    .frame(minHeight: RollappStyle.control)
                    .disabled(sync.busy)
                    .accessibilityIdentifier("calendar-choice-" + calendar.id)
                }
                if !choice.selected.isSubset(of: Set(sync.calendars.map(\.id))) {
                    Button("Убрать недоступные из выбора") {
                        choice.selected.formIntersection(Set(sync.calendars.map(\.id)))
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(sync.busy)
                }
                if !sync.calendars.isEmpty {
                    Toggle("Обновлять автоматически, пока Rollapp открыт", isOn: $choice.automatic)
                        .frame(minHeight: RollappStyle.control)
                        .disabled(sync.busy)
                        .accessibilityIdentifier("calendar-auto-sync")
                }
            case .denied, .restricted:
                Text("Для подключения разрешите Rollapp доступ к календарям в настройках конфиденциальности iOS.")
                    .foregroundStyle(RollappStyle.muted)
            default:
                Text("Для чтения событий Apple использует разрешение «Полный доступ». Rollapp читает выбранные календари.")
                    .foregroundStyle(RollappStyle.muted)
                Button("Разрешить чтение календарей") { Task { await authorize() } }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(sync.busy)
                    .accessibilityIdentifier("calendar-request-access")
            }
        }
    }

    @ViewBuilder private var footer: some View {
        if status != nil {
            HStack(spacing: RollappStyle.gap) {
                if sync.busy { ProgressView().frame(width: 28) }
                if !anotherDeviceConnected {
                    Button("Синхронизировать") { Task { await submit() } }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .disabled(!canSynchronize)
                        .accessibilityIdentifier("calendar-sync-submit")
                } else {
                    Spacer(minLength: 0)
                }
                if status?.connected == true {
                    Button {
                        confirmingDisconnect = true
                    } label: {
                        RollappControl(symbol: "power")
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Отключить устройство")
                    .disabled(sync.busy || loading)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(maxWidth: 624)
        }
    }

    private func load() async {
        loading = true
        error = nil
        defer { loading = false }
        do {
            try sync.loadDeviceID()
            status = try await store.calendarDeviceStatus(target)
            sync.refreshCalendars()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func authorize() async {
        error = nil
        do { try await sync.requestAccess() }
        catch { self.error = error.localizedDescription }
    }

    private func submit() async {
        guard canSynchronize else { return }
        error = nil
        notice = nil
        do {
            try await sync.synchronize(target, settings: choice, store: store)
            notice = "События обновлены"
            await load()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
            // Refresh the binding after an ambiguous or concurrent server response.
            if let latest = try? await store.calendarDeviceStatus(target) { status = latest }
        }
    }

    private func disconnect(expectedDeviceID: UUID?) async {
        error = nil
        notice = nil
        do {
            status = try await sync.disconnect(target, expectedDeviceID: expectedDeviceID, store: store)
            choice = .init()
            notice = "Устройство отключено"
            await load()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
            if let latest = try? await store.calendarDeviceStatus(target) { status = latest }
        }
    }
}
