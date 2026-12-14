import SwiftUI
import UIKit

enum NativeCollectionAddAction: Equatable {
    case record, list
}

private struct RollappCollectionAddActionKey: EnvironmentKey {
    static let defaultValue: Binding<NativeCollectionAddAction?>? = nil
}

extension EnvironmentValues {
    var rollappCollectionAddAction: Binding<NativeCollectionAddAction?>? {
        get { self[RollappCollectionAddActionKey.self] }
        set { self[RollappCollectionAddActionKey.self] = newValue }
    }
}

struct RollappCollectionAddAvailableKey: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

enum NativeRecordCollectionSection: String {
    case courses, conferences, coaching, workouts, medications

    var hasLogo: Bool { self == .courses || self == .conferences }
    var health: Bool { self == .workouts || self == .medications }
    var idPrefix: String { health ? "health" : "education" }
    var makesCardGroups: Bool { !health }
    var canReorderRecords: Bool { self != .medications }
    var membershipKey: String { self == .medications ? "groupId" : "listId" }
    var containerPath: String { self == .medications ? "/api/health/medication-groups" : "/api/education/lists" }
    var containerArrayKey: String { self == .medications ? "groups" : "lists" }
    var moveSuffix: String { self == .medications ? "/group" : "/list" }
    var unlistedTitle: String { self == .medications ? "Без группы" : "Не отсортированные" }
    var newContainerTitle: String { self == .medications ? "Новая группа" : "Новый список" }
    var settingsTitle: String { self == .medications ? "Настройки группы" : "Настройки списка" }

    var emptyState: (title: String, message: String) {
        switch self {
        case .courses: ("Курсов пока нет", "Добавьте курс, который планируете пройти или уже проходите.")
        case .conferences: ("Конференций пока нет", "Добавьте конференцию, которую планируете посетить.")
        case .coaching: ("Коучинг-сессий пока нет", "Добавьте встречу, чтобы сохранить её дату и детали.")
        case .workouts: ("Тренировок пока нет", "Добавьте тренировку, чтобы запланировать занятие или сохранить результат.")
        case .medications: ("Препаратов пока нет", "Добавьте текущее назначение или запланированный курс.")
        }
    }

    func membershipValue(_ id: String) -> Any {
        if self == .medications && id.isEmpty { return NSNull() }
        return id
    }

    var listItemsLabel: String {
        switch self {
        case .courses: "курсы"
        case .conferences: "конференции"
        case .coaching: "коучинг-сессии"
        case .workouts: "тренировки"
        case .medications: "препараты"
        }
    }

    init?(endpoint: String) {
        switch endpoint {
        case "/api/education/courses": self = .courses
        case "/api/education/conferences": self = .conferences
        case "/api/education/coaching-sessions": self = .coaching
        case "/api/health/workouts": self = .workouts
        case "/api/health/medications": self = .medications
        default: return nil
        }
    }

    var addTitle: String {
        switch self {
        case .courses: "Добавить курс"
        case .conferences: "Добавить конференцию"
        case .coaching: "Добавить коучинг-сессию"
        case .workouts: "Добавить тренировку"
        case .medications: "Добавить препарат"
        }
    }

    var editTitle: String {
        switch self {
        case .courses: "Редактировать курс"
        case .conferences: "Редактировать конференцию"
        case .coaching: "Редактировать коучинг-сессию"
        case .workouts: "Редактировать тренировку"
        case .medications: "Редактировать препарат"
        }
    }

    var closeEditorLabel: String {
        switch self {
        case .courses: "Закрыть форму курса"
        case .conferences: "Закрыть форму конференции"
        case .coaching: "Закрыть форму коучинг-сессии"
        case .workouts: "Закрыть форму тренировки"
        case .medications: "Закрыть форму препарата"
        }
    }

    func formDescription(editing: Bool) -> String {
        switch (self, editing) {
        case (.courses, true): "Измените сведения о курсе, логотип, статус и материалы."
        case (.courses, false): "Сохраните программу обучения, логотип, статус и ссылку на материалы."
        case (.conferences, true): "Измените сведения о событии, формате участия и материалах."
        case (.conferences, false): "Сохраните событие, формат участия и ссылку на материалы."
        case (.coaching, true): "Измените сведения о встрече, договорённостях и следующих шагах."
        case (.coaching, false): "Сохраните встречу, её цель и ключевые договорённости."
        case (.workouts, _): "Зафиксируйте тренировку или запланируйте следующую. Название можно не указывать."
        case (.medications, _): "Сохраните назначение, схему и период приёма. Медицинские решения согласуйте со специалистом."
        }
    }

    func formPlaceholder(_ field: String) -> String {
        switch (self, field) {
        case (.courses, "title"): "Например, Product Strategy"
        case (.courses, "provider"): "Coursera, Bang Bang Education"
        case (.courses, "description"): "Зачем проходите курс, материалы и результат"
        case (.conferences, "title"): "Например, Fintech Design Conf"
        case (.conferences, "location"): "Москва или онлайн-платформа"
        case (.conferences, "description"): "Тема выступления, полезные контакты и выводы"
        case (.coaching, "title"): "Например, Карьерная стратегия"
        case (.coaching, "coach"): "Имя коуча"
        case (.coaching, "location"): "Zoom, офис или адрес"
        case (.coaching, "durationMinutes"): "60"
        case (.coaching, "description"): "Выводы, следующие действия и вопросы к новой сессии"
        case (.workouts, "title"): "Можно оставить пустым"
        case (.medications, "name"): "Например, Витамин D3"
        case (.medications, "dosage"): "Например, 1 таблетка"
        case (.medications, "purpose"): "Цель или диагноз"
        case (.medications, "prescriber"): "Врач или клиника"
        case (.medications, "instructions"): "Например, после еды, запивая водой"
        case (.medications, "notes"): "Самочувствие, результаты и вопросы к врачу"
        case (_, "url"): "https://…"
        default: ""
        }
    }

    var orderingField: String {
        switch self {
        case .courses: "courseIds"
        case .conferences: "conferenceIds"
        case .coaching: "sessionIds"
        case .workouts: "workoutIds"
        case .medications: "medicationIds"
        }
    }

    var groupMemberPath: String { self == .courses ? "courses" : "items" }
    var groupMemberField: String { self == .courses ? "courseId" : "itemId" }
    var groupMembersField: String { self == .courses ? "courseIds" : "itemIds" }

    func countLabel(_ count: Int) -> String {
        let nouns: (one: String, few: String, many: String) = switch self {
        case .courses: ("курс", "курса", "курсов")
        case .conferences: ("конференция", "конференции", "конференций")
        case .coaching: ("сессия", "сессии", "сессий")
        case .workouts: ("тренировка", "тренировки", "тренировок")
        case .medications: ("препарат", "препарата", "препаратов")
        }
        let noun: String
        if (11...14).contains(count % 100) { noun = nouns.many }
        else if count % 10 == 1 { noun = nouns.one }
        else if (2...4).contains(count % 10) { noun = nouns.few }
        else { noun = nouns.many }
        return "\(count) \(noun)"
    }

    static func pathComponent(_ value: String) throws -> String {
        guard value.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        return value
    }
}

struct NativeCollectionContainer: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
}

private struct NativeEducationGroup: Decodable, Identifiable {
    let id: String
    let title: String
    let listId: String?
    let courseIds: [String]?
    let itemIds: [String]?

    var memberIDs: [String] { courseIds ?? itemIds ?? [] }
    var listKey: String { listId ?? "" }
}

struct NativeCollectionRecord: Identifiable {
    let id: String
    let values: [String: Any]
    let section: NativeRecordCollectionSection

    var title: String { string(section == .medications ? "name" : "title") ?? "Без названия" }
    var listKey: String { string(section.membershipKey) ?? "" }
    var editor: NativeEditableRecord { .init(recordID: id, values: values) }

    var badgeSymbol: String {
        switch (section, string("status")) {
        case (_, "completed"), (.conferences, "attended"): "checkmark.circle"
        case (.courses, "in_progress"): "play.circle"
        case (.conferences, "registered"): "ticket"
        case (.coaching, "cancelled"): "nosign"
        case (.workouts, "skipped"): "minus.circle"
        case (.medications, "planned"): "calendar"
        case (.medications, "paused"): "pause.circle"
        default: "clock"
        }
    }

    func string(_ key: String) -> String? {
        if let value = values[key] as? String { return value.nonempty }
        return (values[key] as? NSNumber)?.stringValue
    }

    func label(_ key: String, configuration: NativeCollectionConfiguration) -> String? {
        guard let value = string(key) else { return nil }
        if let field = configuration.fields.first(where: { $0.key == key }), case let .choice(options) = field.kind {
            return options.first(where: { $0.0 == value })?.1 ?? value
        }
        return value
    }
}

private struct NativeCollectionBoard {
    let records: [NativeCollectionRecord]
    let lists: [NativeCollectionContainer]
    let groups: [NativeEducationGroup]

    init(_ data: Data, collection: String, section: NativeRecordCollectionSection) throws {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = object[collection] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
        let decodedRecords: [NativeCollectionRecord] = try rows.map { row in
            guard let id = row["id"] as? String else { throw RollappAPIError.invalidResponse }
            return .init(id: try NativeRecordCollectionSection.pathComponent(id), values: row, section: section)
        }
        records = section.initialRecordOrder(decodedRecords)
        let decoder = JSONDecoder()
        lists = try decoder.decode([NativeCollectionContainer].self,
            from: JSONSerialization.data(withJSONObject: object[section.containerArrayKey] ?? []))
        if section.makesCardGroups {
            groups = try decoder.decode([NativeEducationGroup].self,
                from: JSONSerialization.data(withJSONObject: object["groups"] ?? []))
        } else {
            groups = []
        }
    }

    var showUnlisted: Bool { lists.isEmpty || records.contains { $0.listKey.isEmpty } }

    func records(in list: String) -> [NativeCollectionRecord] {
        records.filter { $0.listKey == list }
    }

    func members(of group: NativeEducationGroup) -> [NativeCollectionRecord] {
        group.memberIDs.compactMap { id in
            records.first { $0.id == id && $0.listKey == group.listKey }
        }
    }
}

struct NativeRecordCollectionScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappCollectionAddAction) private var addAction
    @Environment(\.scenePhase) private var scenePhase
    let page: NativeModulePage
    let section: NativeRecordCollectionSection
    let configuration: NativeCollectionConfiguration

    @State private var board: NativeCollectionBoard?
    @State private var loadedSubject: [String]?
    @State private var request = UUID()
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var selectedList = ""
    @State private var listOrder: [String] = []
    @State private var operation = false
    @State private var recordRoute: NativeEditableRecord?
    @State private var groupRecordRoute: NativeEditableRecord?
    @State private var listRoute: ListRoute?
    @State private var groupListRoute: ListRoute?
    @State private var groupRoute: NativeEducationGroup?
    @State private var renameGroupID: String?
    @State private var dissolveGroup: NativeEducationGroup?
    @State private var workoutToDelete: NativeCollectionRecord?
    @State private var restoreSettings: String?
    @State private var restoreGroup: String?
    @StateObject private var drag = NativeCollectionDrag()
    @AccessibilityFocusState private var focusedSettings: String?
    @AccessibilityFocusState private var focusedGroup: String?
    @AccessibilityFocusState private var groupCloseFocused: Bool

    private struct ListRoute: Identifiable {
        let id = UUID()
        var list: NativeCollectionContainer? = nil
        var moveRecordID: String? = nil
    }

    private struct ContainerResult: Decodable {
        let list: NativeCollectionContainer?
        let group: NativeCollectionContainer?
    }

    private var accountID: String? {
        if case let .signedIn(account) = store.session { return account.id }
        return nil
    }
    private var subject: [String]? { accountID.map { [$0] + (grant?.id ?? []) } }
    private var currentBoard: NativeCollectionBoard? { loadedSubject == subject ? board : nil }
    private var readOnly: Bool { grant != nil }
    private var busy: Bool { operation || store.isSaving || store.isRefreshing }
    private var listOrderKey: String? {
        guard !readOnly, let accountID else { return nil }
        return "rollapp.native.\(section.idPrefix).lists.\(accountID).\(section.rawValue)"
    }

    var body: some View {
        presentations
            .task(id: subject) {
                listOrder = listOrderKey.flatMap { UserDefaults.standard.stringArray(forKey: $0) } ?? []
                await load()
            }
            .onChange(of: selectedList) {
                drag.cancel()
                if groupRoute == nil { renameGroupID = nil }
            }
            .onChange(of: request) { drag.cancel() }
            .onChange(of: busy) { if busy { drag.cancel() } }
            .onChange(of: scenePhase) { if scenePhase != .active { drag.cancel() } }
            .preference(key: RollappCollectionAddAvailableKey.self,
                        value: scope != nil && !readOnly && currentBoard != nil && !busy)
            .onChange(of: addAction?.wrappedValue) { _, action in
                guard let action else { return }
                addAction?.wrappedValue = nil
                guard currentBoard != nil, !readOnly, !busy else { return }
                switch action {
                case .record: addRecord()
                case .list: listRoute = .init()
                }
            }
            .onDisappear { drag.cancel() }
    }

    private var sectionContent: some View {
        GeometryReader { geometry in
            let width = scope?.width ?? geometry.size.width
            RollappScopeScroll {
                VStack(spacing: 24) {
                    if let board = currentBoard {
                        if !board.lists.isEmpty || !board.records.isEmpty { rail(board, width: width) }
                        collection(board, width: width)
                    } else if let loadError, loadedSubject == subject {
                        ContentUnavailableView {
                            Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text(loadError)
                        } actions: {
                            Button("Повторить") { Task { await load() } }
                        }
                    } else {
                        ProgressView("Загружаем данные…").padding(.vertical, 24)
                    }
                }
            }
            .refreshable { if !busy { await load() } }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            if scope == nil && !readOnly && currentBoard != nil {
                ToolbarItem(placement: .primaryAction) { addMenu }
            }
        }
    }

    private var presentations: some View {
        sectionContent
            .fullScreenCover(item: $recordRoute) { route in recordForm(route) { recordRoute = nil } }
            .fullScreenCover(item: $listRoute, onDismiss: restoreListFocus) { listForm($0) }
            .fullScreenCover(item: $groupRoute, onDismiss: restoreGroupFocus) { groupPresentation($0) }
            .confirmationDialog("Расформировать группу?", isPresented: disbandPrompt(inGroup: false),
                                titleVisibility: .visible, presenting: dissolveGroup) { group in
                disbandActions(group)
            }
            .alert("Удалить тренировку?", isPresented: Binding(get: { workoutToDelete != nil }, set: {
                if !$0 { workoutToDelete = nil }
            }), presenting: workoutToDelete) { record in
                Button("Удалить", role: .destructive) {
                    perform {
                        let id = try NativeRecordCollectionSection.pathComponent(record.id)
                        try await update(method: "DELETE", path: page.endpoint + "/" + id)
                    }
                }
                Button("Отмена", role: .cancel) {}
            } message: { record in
                Text(record.title)
            }
            .rollappError(Binding(get: { groupRoute == nil ? actionError : nil }, set: { actionError = $0 }))
    }

    private func groupPresentation(_ route: NativeEducationGroup) -> some View {
        groupPanel(route)
            .fullScreenCover(item: $groupRecordRoute, onDismiss: focusGroupClose) { record in
                recordForm(record) { groupRecordRoute = nil }
            }
            .fullScreenCover(item: $groupListRoute, onDismiss: focusGroupClose) { listForm($0) }
            .confirmationDialog("Расформировать группу?", isPresented: disbandPrompt(inGroup: true),
                                titleVisibility: .visible, presenting: dissolveGroup) { group in
                disbandActions(group)
            }
            .rollappError($actionError)
    }

    private func listForm(_ route: ListRoute) -> some View {
        NativeCollectionContainerForm(name: route.list?.title, description: route.list?.description ?? "",
            newListDescription: "Соберите связанные \(section.listItemsLabel) в отдельный список.", busy: busy,
            medicationGroup: section == .medications, identifierPrefix: section.idPrefix,
            delete: route.list.map { list in { try await deleteList(list) } }) { name, description in
                try await saveList(route, name: name, description: description)
            }
    }

    private func disbandPrompt(inGroup: Bool) -> Binding<Bool> {
        .init(get: { dissolveGroup != nil && (groupRoute != nil) == inGroup }, set: { value in
            if !value && (groupRoute != nil) == inGroup { dissolveGroup = nil }
        })
    }

    private func disbandActions(_ group: NativeEducationGroup) -> some View {
        Button("Расформировать", role: .destructive) {
            perform { try await update(method: "DELETE", path: groupPath(group.id)) }
        }
    }

    private var addMenu: some View {
        Menu {
            Button(section.addTitle, action: addRecord)
            Button(section.newContainerTitle) { listRoute = .init() }
        } label: {
            RollappControl(symbol: "plus", prominent: true, glass: true)
        }
        .disabled(busy)
        .accessibilityLabel("Добавить")
    }

    private func addRecord() {
        var values = [section.membershipKey: section.membershipValue(selectedList)]
        if section == .medications { values["startOn"] = PlanningDateKey.string(Date()) }
        recordRoute = .init(recordID: nil, values: values)
    }

    private func rail(_ board: NativeCollectionBoard, width: CGFloat) -> some View {
        let lists = orderedLists(board)
        return ScrollViewReader { proxy in
            RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
                if board.showUnlisted {
                    listTile(id: "", title: section.unlistedTitle, count: board.records(in: "").count)
                }
                ForEach(lists) { list in
                    listTile(id: list.id, title: list.title, count: board.records(in: list.id).count, list: list, order: lists.map(\.id))
                }
            }
            .onChange(of: selectedList, initial: true) { _, id in proxy.scrollTo(id, anchor: .center) }
        }
    }

    private func listTile(id: String, title: String, count: Int, list: NativeCollectionContainer? = nil,
                          order: [String] = []) -> some View {
        let selected = selectedList == id
        let move = list != nil && !readOnly && !busy ? listTileMove(id, in: order) : nil
        return Button { selectedList = id } label: {
            RollappListTileContent(title: title, count: count.formatted(), selected: selected,
                trailingTitleInset: list != nil && !readOnly ? 14 : 0, selectedInk: RollappStyle.card)
                .background(selected ? RollappStyle.primary : RollappStyle.secondary, in: RollappListTileContent.shape)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(count.formatted())
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(section.idPrefix + "-list-" + (id.isEmpty ? "unlisted" : id))
        .modifier(RollappListTileReordering(move: move, id: id))
        .overlay(alignment: .topTrailing) {
            if let list, !readOnly {
                Button {
                    restoreSettings = list.id
                    listRoute = .init(list: list)
                } label: {
                    RollappListTileSettingsGlyph()
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .foregroundStyle(selected ? RollappStyle.card : RollappStyle.foreground)
                .accessibilityLabel("\(section.settingsTitle) «\(list.title)»")
                .accessibilityFocused($focusedSettings, equals: list.id)
                .contextMenu {
                    Button("Сдвинуть влево", systemImage: "arrow.left") { reorderList(list.id, by: -1, order: order) }
                        .disabled(order.first == list.id)
                    Button("Сдвинуть вправо", systemImage: "arrow.right") { reorderList(list.id, by: 1, order: order) }
                        .disabled(order.last == list.id)
                }
            }
        }
        .id(id)
    }

    private func listTileMove(_ id: String, in order: [String]) -> RollappListTileMove? {
        guard order.count > 1, let index = order.firstIndex(of: id), let key = listOrderKey else { return nil }
        return .init(drag: drag, left: index > 0 ? { reorderList(id, by: -1, order: order) } : nil,
                     right: index + 1 < order.count ? { reorderList(id, by: 1, order: order) } : nil) { source, placement in
            if let next = NativeCollectionDrag.reordered(order, source: source, target: id, placement: placement) {
                saveListOrder(next, key: key)
            }
        }
    }

    private func restoreListFocus() {
        guard let restoreSettings else { return }
        self.restoreSettings = nil
        if currentBoard?.lists.contains(where: { $0.id == restoreSettings }) == true {
            focusedSettings = restoreSettings
        }
    }

    private func focusGroupClose() {
        if groupRoute != nil { groupCloseFocused = true }
    }

    private func restoreGroupFocus() {
        guard let restoreGroup else { return }
        self.restoreGroup = nil
        renameGroupID = nil
        groupCloseFocused = false
        if currentBoard?.groups.contains(where: { $0.id == restoreGroup && $0.listKey == selectedList }) == true {
            focusedGroup = restoreGroup
        }
    }

    private func orderedLists(_ board: NativeCollectionBoard) -> [NativeCollectionContainer] {
        let pinned = listOrder.compactMap { id in board.lists.first { $0.id == id } }
        return pinned + board.lists.filter { !listOrder.contains($0.id) }
    }

    private func reorderList(_ id: String, by delta: Int, order: [String]) {
        guard let key = listOrderKey, let index = order.firstIndex(of: id), order.indices.contains(index + delta) else { return }
        var next = order
        next.swapAt(index, index + delta)
        saveListOrder(next, key: key)
    }

    private func saveListOrder(_ next: [String], key: String) {
        listOrder = next
        UserDefaults.standard.set(next, forKey: key)
    }

    private func collection(_ board: NativeCollectionBoard, width: CGFloat) -> some View {
        let records = board.records(in: selectedList)
        return Group {
            if records.isEmpty {
                let empty = section.emptyState
                let emptyContainer = section == .medications ? "В этой группе пока пусто" : "В этом списке пока пусто"
                let shared = section == .medications ? "Владелец пока не добавил сюда препараты." : "Владелец пока не добавил сюда записи."
                RollappEmptyState(symbol: page.symbol, title: board.records.isEmpty ? empty.title : emptyContainer,
                                  message: readOnly ? shared : empty.message)
            } else if section.health {
                healthCollection(board, records: records, width: width)
            } else {
                groupedCollection(board, records: records, width: width)
            }
        }
        .frame(maxWidth: RollappStyle.collectionWidth)
        .padding(.horizontal, RollappStyle.inset(width))
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity)
    }

    private func groupedCollection(_ board: NativeCollectionBoard, records: [NativeCollectionRecord], width: CGFloat) -> some View {
        let groups = board.groups.filter { $0.listKey == selectedList && !board.members(of: $0).isEmpty }
        let groupedIDs = Set(groups.flatMap(\.memberIDs))
        let columns = section == .courses ? RollappStyle.contactSnippetColumns(width) : RollappStyle.wishColumns(width)
        return LazyVGrid(columns: columns, alignment: .center, spacing: 24) {
            ForEach(groups) { group in groupTile(group, members: board.members(of: group), lists: board.lists) }
            ForEach(records.filter { !groupedIDs.contains($0.id) }) { record in
                recordCard(record, board: board, group: nil, width: width)
            }
        }
    }

    private func healthCollection(_ board: NativeCollectionBoard, records: [NativeCollectionRecord], width: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            ForEach(section.healthSections(records)) { part in
                VStack(alignment: .leading, spacing: 16) {
                    if part.showTitle {
                        Text(part.title).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                    }
                    LazyVGrid(columns: RollappStyle.wishColumns(width), alignment: .center, spacing: 24) {
                        ForEach(part.records) { recordCard($0, board: board, group: nil, width: width) }
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel(part.title)
            }
        }
    }

    private func recordCard(_ record: NativeCollectionRecord, board: NativeCollectionBoard,
                            group: NativeEducationGroup?, width: CGFloat) -> some View {
        let canDrag = !readOnly && group == nil && section.canReorderRecords
        let identifier = section.idPrefix + "-record-" + record.id
        let status = label(record, key: "status")
        return Group {
            if section == .courses {
                courseSnippet(record, status: status, identifier: identifier, width: width, canDrag: canDrag) {
                    openRecord(record, group: group)
                }
                .overlay(alignment: .topTrailing) {
                    if !readOnly { recordMenu(record, board: board, group: group).padding(8) }
                }
            } else {
                VStack(spacing: RollappStyle.gap) {
                    RollappSnippet(title: record.title, price: nil, cover: nil, space: nil, width: width,
                                   coverBadge: status, artwork: AnyView(recordArtwork(record)),
                                   badgeSymbol: record.badgeSymbol, details: AnyView(recordDetails(record)),
                                   recordIdentifier: identifier,
                                   open: { openRecord(record, group: group) }) {
                        if !readOnly { recordMenu(record, board: board, group: group).padding(width <= 820 ? 6 : 10) }
                    }
                    if let address = RollappURL.link(record.string("url"), allowHTTP: true) {
                        copyResource(address)
                    }
                }
            }
        }
        .overlay(alignment: .topLeading) {
            if canDrag {
                RollappControl(symbol: "line.3.horizontal")
                    .accessibilityLabel("Перетащить «\(record.title)»")
                    .accessibilityIdentifier(section.idPrefix + "-drag-" + record.id)
                    .modifier(NativeCollectionDragSource(drag: drag,
                        item: .init(id: record.id, kind: .record), enabled: !busy))
                    .padding(4)
            }
        }
        .modifier(NativeCollectionDropTarget(drag: drag, item: .init(id: record.id, kind: .record),
            enabled: canDrag && !busy,
            groupsRecords: section.makesCardGroups) { source, placement in
                dropRecord(source, on: record, placement: placement)
            })
    }

    private func courseSnippet(_ record: NativeCollectionRecord, status: String?, identifier: String,
                               width: CGFloat, canDrag: Bool, open: @escaping () -> Void) -> some View {
        return RollappContactSnippet(title: record.title,
            description: record.string("description") ?? "Описание курса пока не добавлено",
            width: width, accent: nil, status: status, badgeSymbol: record.badgeSymbol,
            reservesDragRow: canDrag, recordIdentifier: identifier, open: open) { size in
            logo(record, size: size)
        } details: {
            VStack(spacing: 4) {
                if let provider = record.string("provider") { fact(provider) }
                fact(courseSchedule(record), symbol: "calendar")
            }
        } footer: {
            copyResource(RollappURL.link(record.string("url"), allowHTTP: true))
        }
    }

    private func copyResource(_ address: URL?) -> some View {
        Button(address == nil ? "Ссылка не добавлена" : "Скопировать ссылку") {
            if let address { UIPasteboard.general.string = address.absoluteString }
        }
        .buttonStyle(RollappPageActionStyle(stretches: true))
        .disabled(address == nil)
    }

    @ViewBuilder private func recordArtwork(_ record: NativeCollectionRecord, iconSize: CGFloat = 36) -> some View {
        if section.hasLogo {
            NativeEducationLogo(sources: logoSources(record), symbol: section == .courses ? "graduationcap" : "ticket",
                                iconSize: iconSize)
        } else if section == .medications {
            NativeRemoteImage(url: RollappURL.link(record.string("imageUrl")), contentMode: .fit) {
                RollappGlyph(symbol: "pills", size: iconSize).foregroundStyle(RollappStyle.muted)
            }
        } else {
            RollappGlyph(symbol: section == .workouts ? record.workoutSymbol : "video", size: iconSize)
                .foregroundStyle(RollappStyle.muted)
        }
    }

    @ViewBuilder private func recordDetails(_ record: NativeCollectionRecord) -> some View {
        if section.health {
            NativeHealthCardDetails(record: record, configuration: configuration)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                if let context = record.string(section == .conferences ? "location" : "coach") { fact(context) }
                if let description = record.string("description") { fact(description).lineLimit(3) }
                if section == .conferences {
                    fact(conferenceSchedule(record), symbol: "calendar")
                    fact([label(record, key: "role"), label(record, key: "format")].compactMap { $0 }
                        .joined(separator: " · "), symbol: "person.2")
                } else {
                    let duration = record.string("durationMinutes").map { "\($0) мин" }
                    let schedule = [dateLabel(record.string("sessionOn")), record.string("sessionTime"), duration]
                        .compactMap { $0 }.joined(separator: " · ")
                    fact(schedule.isEmpty ? "Дата и время не указаны" : schedule, symbol: "calendar")
                    fact([label(record, key: "format"), record.string("location")].compactMap { $0 }
                        .joined(separator: " · "), symbol: record.string("format") == "online" ? "video" : "mappin")
                }
            }
        }
    }

    private func label(_ record: NativeCollectionRecord, key: String) -> String? {
        record.label(key, configuration: configuration)
    }

    @ViewBuilder private func fact(_ text: String, symbol: String? = nil) -> some View {
        if !text.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: RollappStyle.gap) {
                if let symbol { Image(systemName: symbol).accessibilityHidden(true) }
                Text(text)
            }
            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private func dateLabel(_ value: String?) -> String? {
        guard let value, let date = PlanningDateKey.date(value) else { return nil }
        return date.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "ru_RU")))
            .replacingOccurrences(of: #"\s+г\.$"#, with: "", options: .regularExpression)
    }

    private func courseSchedule(_ record: NativeCollectionRecord) -> String {
        let status = record.string("status") ?? "planned"
        if status == "completed" {
            return dateLabel(record.string("completedOn")).map { "Завершён \($0)" } ?? "Курс завершён"
        }
        if let start = dateLabel(record.string("startedOn")) {
            return status == "planned" ? "Старт \(start)" : "Начат \(start)"
        }
        return status == "planned" ? "Дата начала не указана" : "Идёт сейчас"
    }

    private func conferenceSchedule(_ record: NativeCollectionRecord) -> String {
        let start = dateLabel(record.string("startsOn"))
        let end = dateLabel(record.string("endsOn"))
        guard let start else { return end.map { "До \($0)" } ?? "Дата не указана" }
        guard let end, end != start else { return start }
        return "\(start) — \(end)"
    }

    private func logoSources(_ record: NativeCollectionRecord) -> NativeEducationLogoSources {
        .init(section: section, logo: record.string("logoUrl"), resource: record.string("url"),
              provider: record.string("provider"), title: record.title)
    }

    private func logo(_ record: NativeCollectionRecord, size: CGFloat) -> some View {
        NativeEducationLogo(sources: logoSources(record), symbol: "graduationcap", iconSize: 24)
            .padding(5)
            .frame(width: size, height: size)
            .background {
                Circle().fill(RollappStyle.secondary)
                    .overlay(Circle().strokeBorder(RollappStyle.foreground.opacity(0.14)))
            }
            .clipShape(Circle())
            .accessibilityHidden(true)
    }

    private func groupTile(_ group: NativeEducationGroup, members: [NativeCollectionRecord],
                           lists: [NativeCollectionContainer]) -> some View {
        Group {
            if renameGroupID == group.id {
                groupTileContent(group, members: members)
            } else {
                Button {
                    restoreGroup = group.id
                    groupRoute = group
                } label: { groupTileContent(group, members: members) }
                .buttonStyle(.plain)
                .accessibilityLabel("Открыть группу «\(group.title)»")
                .accessibilityValue(section.countLabel(members.count))
                .accessibilityIdentifier("education-group-" + group.id)
                .accessibilityFocused($focusedGroup, equals: group.id)
            }
        }
        .overlay(alignment: .topTrailing) {
            if !readOnly && renameGroupID != group.id { groupMenu(group, lists: lists).padding(8) }
        }
        .modifier(NativeCollectionDropTarget(drag: drag, item: .init(id: group.id, kind: .group),
            enabled: !readOnly && !busy && renameGroupID == nil) { source, _ in addToGroup(source, group: group) })
    }

    private func groupTileContent(_ group: NativeEducationGroup, members: [NativeCollectionRecord]) -> some View {
        let shape = RoundedRectangle(cornerRadius: 12)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 16) {
                ForEach(members.prefix(4)) { record in
                    recordArtwork(record, iconSize: 28).frame(width: 56, height: 56)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 80, alignment: .leading)
            .clipped()
            .padding(.trailing, RollappStyle.control)
            .accessibilityHidden(true)
            groupTitle(group, tile: true)
            Text(section.countLabel(members.count)).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .frame(minHeight: 176, alignment: .topLeading)
        .background(RollappStyle.card, in: shape)
        .overlay(shape.strokeBorder(RollappStyle.foreground.opacity(0.1)))
        .contentShape(Rectangle())
    }

    private func groupMenu(_ group: NativeEducationGroup, lists: [NativeCollectionContainer]) -> some View {
        Menu {
            Button("Переименовать", systemImage: "pencil") { renameGroupID = group.id }
            Menu("Переместить в список") {
                moveOptions(lists, selected: group.listKey) { destination in
                    perform {
                        try await update(method: "PATCH", path: groupPath(group.id) + "/list", payload: ["listId": destination])
                        if groupRoute?.id == group.id { groupRoute = nil }
                    }
                }
            }
            Button("Расформировать группу", systemImage: "rectangle.3.group", role: .destructive) {
                dissolveGroup = group
            }
        } label: {
            RollappControl(symbol: "ellipsis", glass: true)
        }
        .disabled(busy)
        .accessibilityLabel("Действия с группой «\(group.title)»")
    }

    @ViewBuilder private func groupTitle(_ group: NativeEducationGroup, tile: Bool = false) -> some View {
        if !readOnly && renameGroupID == group.id {
            RollappGroupNameField(title: group.title, busy: busy, identifier: "education-group-name",
                                  done: { renameGroupID = nil }) { title in
                try await update(method: "PATCH", path: groupPath(group.id), payload: ["title": title])
            }
        } else {
            Text(group.title).font(RollappStyle.font(tile ? 16 : 18, weight: tile ? 500 : 600)).lineLimit(1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("education-group-title")
        }
    }

    private func groupPanel(_ route: NativeEducationGroup) -> some View {
        GeometryReader { geometry in
            let inset = RollappStyle.chromeInset(geometry.size.width)
            if let board = currentBoard, let group = board.groups.first(where: { $0.id == route.id }) {
                let members = board.members(of: group)
                ScrollView {
                    LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                        Section {
                            let width = geometry.size.width
                            let columns = section == .courses ? RollappStyle.contactSnippetColumns(width) : RollappStyle.wishColumns(width)
                            LazyVGrid(columns: columns, spacing: 24) {
                                ForEach(members) { record in
                                    recordCard(record, board: board, group: group, width: width)
                                }
                            }
                            .frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(.horizontal, inset)
                            .padding(.bottom, 24)
                            .frame(maxWidth: .infinity)
                        } header: {
                            groupHeader(group, count: members.count, lists: board.lists)
                                .frame(maxWidth: RollappStyle.collectionWidth)
                                .padding(.horizontal, inset)
                                .padding(.vertical, geometry.size.width <= 640 ? 12 : 24)
                                .frame(maxWidth: .infinity)
                        }
                    }
                }
                .rollappTransparentScrollEdge()
                .scrollDismissesKeyboard(.interactively)
                .accessibilityIdentifier("education-group-scroll")
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
    }

    private func groupHeader(_ group: NativeEducationGroup, count: Int, lists: [NativeCollectionContainer]) -> some View {
        HStack(spacing: RollappStyle.gap) {
            RollappGlyph(symbol: "square.3.layers.3d")
                .frame(width: 44, height: 44)
                .foregroundStyle(RollappStyle.muted)
                .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                groupTitle(group)
                Text(section.countLabel(count)).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !readOnly && renameGroupID != group.id { groupMenu(group, lists: lists) }
            Button { groupRoute = nil } label: { RollappControl(symbol: "xmark", glass: true) }
                .buttonStyle(.plain)
                .accessibilityLabel("Закрыть группу")
                .accessibilityIdentifier("education-group-close")
                .accessibilityFocused($groupCloseFocused)
                .keyboardShortcut(.cancelAction)
                .disabled(busy || renameGroupID == group.id)
        }
    }

    private func openRecord(_ record: NativeCollectionRecord, group: NativeEducationGroup?) {
        if group == nil { recordRoute = record.editor } else { groupRecordRoute = record.editor }
    }

    private func recordForm(_ route: NativeEditableRecord, dismiss: @escaping () -> Void) -> some View {
        NativeRecordForm(page: page, configuration: configuration, route: route, containers: currentBoard?.lists ?? [],
                         expectedAccountID: accountID) { _ in
            dismiss()
            Task { await load() }
        }
    }

    private func recordMenu(_ record: NativeCollectionRecord, board: NativeCollectionBoard,
                            group: NativeEducationGroup?) -> some View {
        let peers = board.records(in: record.listKey)
        let groupMembers = Set(board.groups.flatMap(\.memberIDs))
        let candidates = peers.filter { $0.id != record.id && !groupMembers.contains($0.id) }
        let groups = board.groups.filter { $0.listKey == record.listKey && !$0.memberIDs.isEmpty }
        return Menu {
            Button("Редактировать", systemImage: "pencil") { openRecord(record, group: group) }
            if section.makesCardGroups, group == nil, !candidates.isEmpty || !groups.isEmpty {
                Menu("Группы") {
                    if !candidates.isEmpty {
                        Menu("Создать группу с…") {
                            ForEach(candidates) { candidate in
                                Button(candidate.title) {
                                    createGroup(first: candidate.id, second: record.id, list: record.listKey)
                                }
                            }
                        }
                    }
                    if !groups.isEmpty {
                        Menu("Добавить в группу") {
                            ForEach(groups) { target in
                                Button(target.title) {
                                    addToGroup(record.id, group: target)
                                }
                            }
                        }
                    }
                }
            }
            Menu(section == .medications ? "Переместить в группу" : "Переместить в список") {
                moveOptions(board.lists, selected: record.listKey) { destination in
                    perform { try await moveRecord(record.id, to: destination) }
                }
                Button(section.newContainerTitle) {
                    let route = ListRoute(moveRecordID: record.id)
                    if group == nil { listRoute = route } else { groupListRoute = route }
                }
            }
            if let group {
                Button("Убрать из группы", role: .destructive) {
                    perform {
                        let id = try NativeRecordCollectionSection.pathComponent(record.id)
                        try await update(method: "DELETE", path: groupPath(group.id) + "/" + section.groupMemberPath + "/" + id)
                    }
                }
            } else if section.canReorderRecords, let index = peers.firstIndex(where: { $0.id == record.id }), peers.count > 1 {
                Button("Раньше", systemImage: "arrow.left") { reorderRecord(record, index: index, offset: -1, peers: peers) }
                    .disabled(index == 0)
                Button("Позже", systemImage: "arrow.right") { reorderRecord(record, index: index, offset: 1, peers: peers) }
                    .disabled(index == peers.count - 1)
            }
            if section == .workouts {
                Button("Удалить тренировку", systemImage: "trash", role: .destructive) { workoutToDelete = record }
            }
        } label: {
            RollappControl(symbol: "ellipsis")
        }
        .disabled(busy)
        .accessibilityLabel("Действия: \(record.title)")
    }

    @ViewBuilder private func moveOptions(_ lists: [NativeCollectionContainer], selected: String,
                                          move: @escaping (String) -> Void) -> some View {
        Button(section.unlistedTitle) { move("") }.disabled(selected.isEmpty)
        ForEach(lists) { list in
            Button(list.title) { move(list.id) }.disabled(selected == list.id)
        }
    }

    private func reorderRecord(_ record: NativeCollectionRecord, index: Int, offset: Int, peers: [NativeCollectionRecord]) {
        guard peers.indices.contains(index + offset) else { return }
        var ids = peers.map(\.id)
        ids.swapAt(index, index + offset)
        saveRecordOrder(ids, list: record.listKey)
    }

    private func dropRecord(_ source: String, on record: NativeCollectionRecord, placement: NativeCollectionDrag.Placement) {
        guard selectedList == record.listKey, let board = currentBoard,
              board.records(in: selectedList).contains(where: { $0.id == source }),
              !board.groups.contains(where: { $0.memberIDs.contains(source) }) else { return }
        if placement == .group {
            createGroup(first: record.id, second: source, list: selectedList)
        } else if let next = NativeCollectionDrag.reordered(board.records(in: selectedList).map(\.id), source: source,
                                       target: record.id, placement: placement) {
            saveRecordOrder(next, list: selectedList)
        }
    }

    private func createGroup(first: String, second: String, list: String) {
        perform {
            try await update(method: "POST", path: page.endpoint + "/groups",
                             payload: [section.groupMembersField: [first, second], "listId": list])
        }
    }

    private func addToGroup(_ source: String, group: NativeEducationGroup) {
        perform {
            try await update(method: "POST", path: groupPath(group.id) + "/" + section.groupMemberPath,
                             payload: [section.groupMemberField: source])
        }
    }

    private func saveRecordOrder(_ ids: [String], list: String) {
        perform {
            try await update(method: "PATCH", path: page.endpoint + "/reorder",
                             payload: [section.orderingField: ids, "listId": list])
        }
    }

    private func groupPath(_ id: String) throws -> String {
        try page.endpoint + "/groups/" + NativeRecordCollectionSection.pathComponent(id)
    }

    private func moveRecord(_ id: String, to list: String) async throws {
        let id = try NativeRecordCollectionSection.pathComponent(id)
        try await update(method: "PATCH", path: page.endpoint + "/" + id + section.moveSuffix,
                         payload: [section.membershipKey: section.membershipValue(list)])
    }

    private func deleteList(_ list: NativeCollectionContainer) async throws {
        let id = try NativeRecordCollectionSection.pathComponent(list.id)
        try await update(method: "DELETE", path: section.containerPath + "/" + id)
    }

    private func saveList(_ route: ListRoute, name: String, description: String) async throws {
        guard let owner = accountID, !busy, !readOnly else { throw CancellationError() }
        operation = true
        defer { operation = false }
        var payload = ["title": name]
        let base = section.containerPath
        if section != .medications { payload["description"] = description }
        let path: String
        if let list = route.list {
            path = base + "/" + (try NativeRecordCollectionSection.pathComponent(list.id))
        } else {
            path = base
            if section != .medications { payload["section"] = section.rawValue }
        }
        let data = try await store.nativeJSON(path: path, method: route.list == nil ? "POST" : "PATCH",
                                              object: payload, expectedAccountID: owner)
        let result = try JSONDecoder().decode(ContainerResult.self, from: data)
        guard let list = section == .medications ? result.group : result.list else { throw RollappAPIError.invalidResponse }
        guard accountID == owner else { return }
        if let mover = route.moveRecordID {
            do {
                let id = try NativeRecordCollectionSection.pathComponent(mover)
                _ = try await store.nativeJSON(path: page.endpoint + "/" + id + section.moveSuffix, method: "PATCH",
                    object: [section.membershipKey: section.membershipValue(list.id)], expectedAccountID: owner)
            } catch {
                actionError = error.localizedDescription
            }
        }
        await load(preferred: route.list == nil ? list.id : nil)
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        Task {
            do { try await action() }
            catch is CancellationError { return }
            catch { actionError = error.localizedDescription }
        }
    }

    private func update(method: String, path: String, payload: [String: Any]? = nil) async throws {
        guard let owner = accountID, !busy, !readOnly else { throw CancellationError() }
        operation = true
        defer { operation = false }
        _ = try await store.nativeJSON(path: path, method: method, object: payload, expectedAccountID: owner)
        guard accountID == owner else { return }
        await load()
    }

    private func load(preferred: String? = nil) async {
        guard let owner = accountID, let subject else { return }
        let token = UUID()
        request = token
        do {
            let path = try grant?.scopedPath(page.endpoint) ?? page.endpoint
            let data = try await store.nativeData(path: path, expectedAccountID: owner)
            let result = try NativeCollectionBoard(data, collection: configuration.collection, section: section)
            guard !Task.isCancelled, request == token, self.subject == subject else { return }
            loadedSubject = subject
            board = result
            loadError = nil
            let selection = preferred ?? selectedList
            let lists = section.health ? result.lists : orderedLists(result)
            let visible = (result.showUnlisted ? [""] : []) + lists.map(\.id)
            if visible.contains(selection) {
                selectedList = selection
            } else if section == .medications, !result.showUnlisted,
                      let populated = result.lists.first(where: { !result.records(in: $0.id).isEmpty }) {
                selectedList = populated.id
            } else {
                selectedList = visible.first ?? ""
            }
            if let groupRoute, !result.groups.contains(where: { $0.id == groupRoute.id }) {
                self.groupRoute = nil
            }
        } catch is CancellationError {
            return
        } catch {
            guard request == token, self.subject == subject else { return }
            groupRoute = nil
            board = nil
            loadedSubject = subject
            loadError = error.localizedDescription
        }
    }
}

private struct NativeCollectionContainerForm: View {
    @Environment(\.dismiss) private var dismiss
    let originalName: String?
    let newListDescription: String
    let busy: Bool
    let medicationGroup: Bool
    let identifierPrefix: String
    let delete: (() async throws -> Void)?
    let save: (String, String) async throws -> Void

    @State private var name: String
    @State private var description: String
    @State private var confirmRemoval = false
    @State private var error: String?

    init(name: String?, description: String, newListDescription: String, busy: Bool,
         medicationGroup: Bool, identifierPrefix: String,
         delete: (() async throws -> Void)?, save: @escaping (String, String) async throws -> Void) {
        originalName = name
        self.newListDescription = newListDescription
        self.busy = busy
        self.medicationGroup = medicationGroup
        self.identifierPrefix = identifierPrefix
        self.delete = delete
        self.save = save
        _name = State(initialValue: name ?? "")
        _description = State(initialValue: description)
    }

    private var title: String {
        if medicationGroup { return originalName == nil ? "Новая группа" : "Настройки группы" }
        return originalName == nil ? "Создать список" : "Изменить список"
    }

    private var subtitle: String {
        if medicationGroup { return "Объедините препараты по курсу, назначению или удобному для вас признаку." }
        return originalName == nil ? newListDescription : "Измените название и описание списка."
    }

    private var createLabel: String { medicationGroup ? "Создать группу" : "Создать список" }
    private var nameLabel: String { medicationGroup ? "Название группы" : "Название" }
    private var deleteLabel: String { medicationGroup ? "Удалить группу" : "Удалить список" }

    var body: some View {
        NativeCollectionFormSurface(title: title, subtitle: subtitle, busy: busy,
            closeLabel: medicationGroup ? "Закрыть настройки группы" : "Закрыть настройки списка",
            close: { dismiss() }, identifierPrefix: identifierPrefix) {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text(nameLabel).font(RollappStyle.font(16, weight: 600))
                TextField(nameLabel, text: $name)
                    .rollappPurchaseInput().accessibilityIdentifier(identifierPrefix + "-name")
                    .disabled(busy)
            }
            if !medicationGroup {
                VStack(alignment: .leading, spacing: RollappStyle.gap) {
                    Text("Описание").font(RollappStyle.font(16, weight: 600))
                    TextField("Коротко опишите назначение списка", text: $description, axis: .vertical)
                        .rollappPurchaseInput().lineLimit(3...6).disabled(busy)
                }
            }
            if let error { Text(error).foregroundStyle(.red).font(RollappStyle.font(13)) }
        } actions: { wide in
            Button(originalName == nil ? createLabel : (wide ? "Сохранить изменения" : "Сохранить")) {
                Task { await commit { try await save(name.trimmed, description.trimmed) } }
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .accessibilityIdentifier(identifierPrefix + "-form-save")
            .disabled(busy || name.trimmed.isEmpty || name.trimmed.utf16.count > (medicationGroup ? 60 : 80) || description.trimmed.utf16.count > 300)
            if delete != nil {
                Button(role: .destructive) { confirmRemoval = true } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(deleteLabel)
                .accessibilityIdentifier(identifierPrefix + "-list-delete")
                .disabled(busy)
            } else if wide {
                Button("Отмена") { dismiss() }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(busy)
            }
        }
        .alert("Удалить «\(originalName ?? (medicationGroup ? "группу" : "список"))»?", isPresented: $confirmRemoval) {
            Button("Отмена", role: .cancel) {}
            if let delete {
                Button("Удалить", role: .destructive) { Task { await commit(delete) } }
            }
        } message: {
            Text(medicationGroup ? "Препараты останутся в разделе «Без группы»." : "Записи останутся в списке «Не отсортированные».")
        }
    }

    private func commit(_ operation: () async throws -> Void) async {
        error = nil
        do {
            try await operation()
            dismiss()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct RollappGroupNameField: View {
    let title: String
    let busy: Bool
    let identifier: String
    let done: () -> Void
    let save: (String) async throws -> Void
    @State private var input: String
    @State private var committing = false
    @State private var finished = false
    @State private var error: String?
    @FocusState private var focused: Bool

    init(title: String, busy: Bool, identifier: String, done: @escaping () -> Void,
         save: @escaping (String) async throws -> Void) {
        self.title = title
        self.busy = busy
        self.identifier = identifier
        self.done = done
        self.save = save
        _input = State(initialValue: title)
    }

    var body: some View {
        TextField("Название группы", text: $input)
            .rollappPurchaseInput()
            .submitLabel(.done)
            .focused($focused)
            .disabled(busy || committing)
            .accessibilityIdentifier(identifier)
            .task { focused = true }
            .onSubmit { commit() }
            .onChange(of: focused) { wasFocused, isFocused in
                if wasFocused && !isFocused { commit() }
            }
            .onKeyPress(.escape) {
                guard !busy && !committing else { return .handled }
                finish()
                return .handled
            }
            .rollappError($error)
    }

    private func commit() {
        guard !busy, !committing, !finished else { return }
        let next = input.trimmed
        guard !next.isEmpty, next != title else { finish(); return }
        guard next.utf16.count <= 60 else {
            error = "Название группы должно содержать не больше 60 символов."
            return
        }
        committing = true
        Task {
            defer { committing = false }
            do { try await save(next); finish() }
            catch is CancellationError { return }
            catch { self.error = error.localizedDescription }
        }
    }

    private func finish() {
        finished = true
        done()
    }
}
