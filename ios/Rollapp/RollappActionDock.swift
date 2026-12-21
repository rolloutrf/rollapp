import SwiftUI
import UIKit

enum RollappPlanningSection: String, CaseIterable, Identifiable {
    case canvas, notes, kanban, calendar, todo

    var id: String { rawValue }

    var title: String {
        switch self {
        case .canvas: "Холст"
        case .notes: "Заметки"
        case .kanban: PlanningTasksScreen.kanbanPage.title
        case .calendar: PlanningTasksScreen.calendarPage.title
        case .todo: PlanningTasksScreen.todoPage.title
        }
    }
}

struct RollappPlanningNavigation {
    let section: RollappPlanningSection
    let select: (RollappPlanningSection) -> Void
}

struct RollappNotificationBadge {
    let unread: Binding<Bool>
    let presenting: Binding<Bool>
}

enum RollappSphereDestination: Hashable, Identifiable {
    case wishlist, clients
    case sphere(NativeSphere)

    var id: Self { self }

    var title: String {
        switch self {
        case .wishlist: "Вишлист"
        case .clients: "Клиенты"
        case let .sphere(sphere): sphere.rawValue
        }
    }

    var symbol: String {
        switch self {
        case .wishlist: "gift"
        case .clients: "building.2"
        case let .sphere(sphere): sphere.symbol
        }
    }

    static func available(to account: RollappAccount) -> [Self] {
        if account.accountType == "business" { return [.wishlist, .clients] }
        let ordered: [Self] = [.sphere(.identity), .sphere(.health), .wishlist, .sphere(.education), .sphere(.career)]
        return ordered.filter {
            if case let .sphere(sphere) = $0 { return account.canOpenSphere(sphere.id) }
            return true
        }
    }
}

enum RollappShellAction {
    case home
    case sphere(RollappSphereDestination)
    case assistant(NativeAssistantDestination)
}

private struct RollappNotificationBadgeKey: EnvironmentKey {
    static let defaultValue: RollappNotificationBadge? = nil
}

private struct RollappShellNavigationKey: EnvironmentKey {
    static let defaultValue: ((RollappShellAction) -> Void)? = nil
}

extension EnvironmentValues {
    var rollappNotificationBadge: RollappNotificationBadge? {
        get { self[RollappNotificationBadgeKey.self] }
        set { self[RollappNotificationBadgeKey.self] = newValue }
    }

    var rollappShellNavigation: ((RollappShellAction) -> Void)? {
        get { self[RollappShellNavigationKey.self] }
        set { self[RollappShellNavigationKey.self] = newValue }
    }
}

struct RollappHomeButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image("RollappMark").renderingMode(.template).resizable().scaledToFit().foregroundStyle(RollappStyle.foreground)
                .frame(width: 34, height: 34)
                .frame(width: RollappStyle.control, height: RollappStyle.control)
                .contentShape(Rectangle())
                .accessibilityHidden(true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Rollapp — в приложение")
    }
}

struct RollappAppHeader<Leading: View, Scope: View, Trailing: View>: View {
    let width: CGFloat
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let scope: () -> Scope
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        ZStack {
            scope().frame(maxWidth: min(380, width * 0.42))
            HStack(spacing: RollappStyle.gap) {
                leading()
                Spacer(minLength: 0)
                trailing()
            }
        }
        .frame(height: RollappStyle.control)
        .padding(.horizontal, RollappStyle.chromeInset(width))
        .padding(.top, RollappStyle.headerTop(width))
        .buttonStyle(.plain)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Панель приложения")
    }
}

struct RollappPlanningHeader<Scope: View>: View {
    @Environment(\.rollappShellNavigation) private var navigate
    @State private var copied: UUID?
    let account: RollappAccount
    let width: CGFloat
    let destination: URL
    var beforeLeaving: (@escaping () -> Void) -> Void = { $0() }
    @ViewBuilder let scope: () -> Scope

    var body: some View {
        RollappAppHeader(width: width) {
            if let navigate {
                RollappHomeButton { beforeLeaving { navigate(.home) } }
                RollappSphereSwitcher(account: account) { sphere in
                    beforeLeaving { navigate(.sphere(sphere)) }
                }
            }
        } scope: {
            scope()
        } trailing: {
            Button {
                UIPasteboard.general.url = destination
                copied = UUID()
                UIAccessibility.post(notification: .announcement, argument: "Ссылка скопирована")
            } label: {
                RollappControl(symbol: copied == nil ? "square.and.arrow.up" : "checkmark")
            }
            .accessibilityLabel("Поделиться")
            .accessibilityValue(copied == nil ? "" : "Ссылка скопирована")
        }
        .task(id: copied) {
            guard let current = copied else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled && copied == current { copied = nil }
        }
    }
}

struct RollappSphereSwitcher: View {
    let account: RollappAccount
    var active: RollappSphereDestination?
    let select: (RollappSphereDestination) -> Void

    var body: some View {
        Menu {
            ForEach(RollappSphereDestination.available(to: account)) { destination in
                Button {
                    select(destination)
                } label: {
                    Label(destination.title, systemImage: active == destination ? "checkmark" : destination.symbol)
                }
                .accessibilityAddTraits(active == destination ? .isSelected : [])
            }
        } label: {
            RollappControl(symbol: "square.grid.2x2")
        }
        .buttonStyle(.plain)
        .menuOrder(.fixed)
        .accessibilityLabel("Открыть переключатель сфер")
    }
}

enum RollappDockMetrics {
    static let bottom: CGFloat = 16
    static let rowInset = RollappStyle.control + bottom + RollappStyle.gap
    static let step = RollappStyle.control + RollappStyle.gap

    static func clearance(for account: RollappAccount, hasAdd: Bool = false, hasGraph: Bool = false) -> CGFloat {
        let slots = 3 + (hasGraph ? 1 : 0) + (account.canOpenPlanning ? 1 : 0) + (account.notificationsEnabled == true ? 1 : 0) + (hasAdd ? 1 : 0)
        return bottom + CGFloat(slots) * step
    }
}

struct RollappPlanningScopeLabel: View {
    let title: String
    let symbol: String
    var expands = false

    var body: some View {
        HStack(spacing: RollappStyle.gap) {
            RollappGlyph(symbol: symbol).accessibilityHidden(true)
            Text(title).font(RollappStyle.font(18)).lineLimit(1)
            Spacer(minLength: 0)
            if expands { RollappGlyph(symbol: "chevron.down").accessibilityHidden(true) }
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
        .background(RollappStyle.card, in: Capsule())
        .overlay(Capsule().strokeBorder(RollappStyle.border))
    }
}

struct RollappScopeControlLabel<Leading: View>: View {
    let title: String
    @ViewBuilder let leading: () -> Leading

    var body: some View {
        HStack(spacing: RollappStyle.gap) {
            leading().accessibilityHidden(true)
            Text(title).font(RollappStyle.font(18, weight: 500)).lineLimit(1)
            Spacer(minLength: 0)
            RollappGlyph(symbol: "chevron.down").accessibilityHidden(true)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.card, in: Capsule())
        .overlay(Capsule().strokeBorder(RollappStyle.border))
    }
}

struct RollappBusinessCategoryLabel: View {
    let account: RollappAccount

    var body: some View {
        if let category = NativeBusinessClients.category(account) {
            let sellerSpace = account.businessCategory == "seller"
                ? account.sellerSpace.flatMap(WishSpace.init(rawValue:))
                : nil
            HStack(spacing: RollappStyle.gap) {
                RollappGlyph(symbol: sellerSpace?.symbol ?? category.symbol)
                    .accessibilityHidden(true)
                Text(sellerSpace?.title ?? category.label)
                    .font(RollappStyle.font(18, weight: 500))
                    .lineLimit(2)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: RollappStyle.control)
            .foregroundStyle(RollappStyle.card)
            .background(RollappStyle.primary, in: Capsule())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Категория бизнеса")
            .accessibilityValue(sellerSpace?.title ?? category.label)
            .accessibilityIdentifier("native-business-category")
        }
    }
}

/// Keep the action on the bottom right and leave the navigation row free when wrapping.
private struct DockColumns: Layout {
    private func rows(_ proposal: ProposedViewSize, count: Int) -> Int {
        let available = proposal.height ?? .infinity
        guard available.isFinite else { return max(1, count) }
        return max(2, min(count, Int((available + RollappStyle.gap) / RollappDockMetrics.step)))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let height = rows(proposal, count: subviews.count)
        let columns = 1 + max(0, subviews.count - 2) / max(1, height - 1)
        return CGSize(width: CGFloat(columns) * RollappDockMetrics.step - RollappStyle.gap,
                      height: CGFloat(height) * RollappDockMetrics.step - RollappStyle.gap)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let height = rows(proposal, count: subviews.count)
        let size = ProposedViewSize(width: RollappStyle.control, height: RollappStyle.control)
        for (index, view) in subviews.reversed().enumerated() {
            let column = index == 0 ? 0 : (index - 1) / (height - 1)
            let row = index == 0 ? 0 : 1 + (index - 1) % (height - 1)
            view.place(at: CGPoint(x: bounds.maxX - CGFloat(column) * RollappDockMetrics.step,
                                   y: bounds.maxY - CGFloat(row) * RollappDockMetrics.step),
                       anchor: .bottomTrailing, proposal: size)
        }
    }
}

struct RollappActionDock<Navigation: View, Add: View>: View {
    @Environment(\.nativeAssistantHost) private var assistant
    @Environment(\.rollappNotificationBadge) private var notifications
    @Environment(\.rollappShellNavigation) private var navigate
    @State private var showingNotifications = false
    @State private var showingGraph = false
    @State private var showingReality = false
    @State private var afterNotifications: RollappShellAction?
    let account: RollappAccount
    let width: CGFloat
    var planner: RollappPlanningNavigation?
    var hasAdd = false
    var hasGraph = false
    var noteID: String?
    var reopenAssistant: UUID?
    var beforeOpening: () -> Void = {}
    var onAssistantDestination: ((NativeAssistantDestination) -> Void)?
    var openPlanning: ((RollappPlanningSection) -> Void)?
    @ViewBuilder let navigation: () -> Navigation
    @ViewBuilder let add: () -> Add

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            HStack(spacing: RollappStyle.gap) {
                navigation()
                Color.clear.frame(width: RollappStyle.control, height: RollappStyle.control)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            DockColumns {
                Button { beforeOpening(); showingReality = true } label: { RollappControl(symbol: "atom") }
                    .accessibilityLabel("Природа реальности")
                if hasGraph {
                    Button { beforeOpening(); showingGraph = true } label: { RollappControl(symbol: "network") }
                        .accessibilityLabel("Открыть граф желаний")
                }
                services
                if hasAdd { add() }
            }
        }
        .padding(.horizontal, RollappStyle.chromeInset(width))
        .padding(.bottom, RollappDockMetrics.bottom)
        .buttonStyle(.plain)
        .fullScreenCover(isPresented: $showingReality) { NativeReality() }
        .fullScreenCover(isPresented: $showingGraph) { NativeWishGraph(account: account) }
        .sheet(isPresented: $showingNotifications, onDismiss: finishNotifications) {
            if let notifications {
                NativeNotificationsScreen(account: account, hasUnread: notifications.unread) { action in
                    afterNotifications = action
                    showingNotifications = false
                }
            }
        }
    }

    @ViewBuilder private var services: some View {
        if account.notificationsEnabled == true, let notifications {
            Button {
                beforeOpening()
                notifications.presenting.wrappedValue = true
                showingNotifications = true
            } label: {
                RollappControl(symbol: "bell")
                    .overlay(alignment: .topTrailing) {
                        if notifications.unread.wrappedValue {
                            Circle().fill(RollappStyle.primary).frame(width: 8, height: 8).padding(5)
                        }
                    }
            }
            .disabled(notifications.presenting.wrappedValue && !showingNotifications)
            .accessibilityLabel(notifications.unread.wrappedValue ? "Оповещения, есть непрочитанные" : "Оповещения")
        }
        if let assistant, assistant.account.id == account.id {
            NativeAssistantButton(account: account, workspace: assistant.workspace, noteID: noteID,
                                  reopen: reopenAssistant, beforeOpening: beforeOpening,
                                  navigate: onAssistantDestination ?? assistant.navigate)
        }
        NativeMessengerButton(beforeOpening: beforeOpening)
        if account.canOpenPlanning, let select = openPlanning ?? planner?.select {
            Menu {
                ForEach(RollappPlanningSection.allCases.filter { account.canOpenPlanningSection($0.id) }) { section in
                    Button {
                        beforeOpening()
                        if section != planner?.section { select(section) }
                    } label: {
                        if section == planner?.section {
                            Label(section.title, systemImage: "checkmark")
                        } else {
                            Text(section.title)
                        }
                    }
                    .accessibilityAddTraits(section == planner?.section ? .isSelected : [])
                }
            } label: {
                RollappControl(symbol: "rectangle.split.3x1")
            }
            .menuOrder(.fixed)
            .accessibilityLabel("Открыть планирование")
        }
    }

    private func finishNotifications() {
        notifications?.presenting.wrappedValue = false
        if let afterNotifications {
            self.afterNotifications = nil
            navigate?(afterNotifications)
        }
    }
}

struct NativePlanningFlow: View {
    enum Destination: Identifiable {
        case canvas(id: String? = nil)
        case notes(note: String? = nil, group: String? = nil, draft: NativeAssistantNoteDraft? = nil)
        case tasks(RollappPlanningSection, day: String? = nil, period: PlanningCalendarPeriod? = nil,
                   space: String? = nil, draft: NativeAssistantTaskDraft? = nil)

        init(_ section: RollappPlanningSection) {
            switch section {
            case .canvas: self = .canvas()
            case .notes: self = .notes()
            case .kanban, .calendar, .todo: self = .tasks(section)
            }
        }

        var section: RollappPlanningSection {
            switch self {
            case .canvas: .canvas
            case .notes: .notes
            case let .tasks(section, _, _, _, _): section
            }
        }

        var id: RollappPlanningSection { section }

        var url: URL {
            let variants: [URLQueryItem]
            switch self {
            case let .canvas(id):
                variants = [URLQueryItem(name: "canvas", value: id)]
            case let .notes(note, group, _):
                variants = [URLQueryItem(name: "note", value: note), URLQueryItem(name: "noteGroup", value: group)]
            case let .tasks(_, day, period, space, _):
                variants = [URLQueryItem(name: "date", value: day), URLQueryItem(name: "view", value: period?.rawValue),
                            URLQueryItem(name: "space", value: space)]
            }
            let base = RollappURL.page("app/planning")
            let query = [URLQueryItem(name: "tab", value: section.id)] + variants.filter { $0.value != nil }
            return RollappURL.addingQuery(query, to: base) ?? base
        }
    }

    @Environment(\.dismiss) private var dismiss
    @Environment(\.nativeAssistantHost) private var assistant
    @EnvironmentObject private var store: RollappStore
    @State private var destination: Destination
    let onAssistantAction: ((NativeAssistantDestination) -> Void)?

    init(_ initial: Destination, onAssistantAction: ((NativeAssistantDestination) -> Void)? = nil) {
        _destination = State(initialValue: initial)
        self.onAssistantAction = onAssistantAction
    }

    var body: some View {
        Group {
            if case let .signedIn(account) = store.session, account.canOpenPlanningSection(destination.section.id) {
                screen(account)
                    .id(destination.section)
            } else {
                ContentUnavailableView {
                    Label("Раздел планирования выключен", systemImage: "lock")
                } actions: {
                    Button("Закрыть") { dismiss() }.buttonStyle(RollappPageActionStyle())
                }
            }
        }
        .environment(\.nativeAssistantHost, assistantEntry)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RollappStyle.background.ignoresSafeArea())
    }

    private var assistantEntry: NativeNoteAssistantEntry? {
        guard let assistant, let onAssistantAction else { return assistant }
        return .init(account: assistant.account, workspace: assistant.workspace, navigate: onAssistantAction)
    }

    @ViewBuilder private func screen(_ account: RollappAccount) -> some View {
        let planner = RollappPlanningNavigation(section: destination.section) { section in
            guard account.canOpenPlanningSection(section.id), section != destination.section else { return }
            destination = Destination(section)
        }
        switch destination {
        case let .canvas(id):
            NativePlanningCanvasLibrary(accountID: account.id, initialID: id, planner: planner)
                .id(account.id)
        case let .notes(note, group, draft):
            NativePlanningNotesScreen(accountID: account.id, initialNoteID: note, initialGroupID: group,
                                      initialAssistantDraft: draft, assistant: assistantEntry, planner: planner)
        case let .tasks(section, day, period, space, draft):
            let page = section == .calendar ? PlanningTasksScreen.calendarPage :
                section == .todo ? PlanningTasksScreen.todoPage : PlanningTasksScreen.kanbanPage
            PlanningTasksScreen(page: page, initialDay: day, initialPeriod: period, initialSpace: space,
                                assistantDraft: draft, planner: planner)
        }
    }
}
