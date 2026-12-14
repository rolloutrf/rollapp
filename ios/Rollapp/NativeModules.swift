import Foundation
import PhotosUI
import SwiftUI
import UIKit

struct NativeModulePage: Identifiable {
    let title: String
    let symbol: String
    let endpoint: String
    let collection: String?
    let intro: String
    var catalogSpace: WishSpace? = nil

    var id: String { endpoint }
}

private struct NativeModuleEntry: Identifiable {
    let id: String
    let title: String
    let caption: String?
    let detail: String?
}

private enum NativeModuleState {
    case loading
    case ready([NativeModuleEntry])
    case failed(String)
}

enum NativeFieldKind {
    case text, multiline, date, time, number, toggle, medicationSchedule
    case choice([(String, String)])
    case nullableText
}

struct NativeField {
    let key: String
    let label: String
    let kind: NativeFieldKind
    let required: Bool
    let initial: Any

    init(_ key: String, _ label: String, _ kind: NativeFieldKind = .text,
         required: Bool = false, initial: Any = "") {
        self.key = key
        self.label = label
        self.kind = kind
        self.required = required
        self.initial = initial
    }
}

struct NativeCollectionConfiguration {
    let collection: String
    let singular: String
    let titleKey: String
    let subtitleKeys: [String]
    let fields: [NativeField]
    let allowsDelete: Bool

    static func resolve(_ endpoint: String) -> NativeCollectionConfiguration? {
        switch endpoint.components(separatedBy: "?").first {
        case "/api/education/courses":
            return .init(collection: "courses", singular: "курс", titleKey: "title",
                subtitleKeys: ["provider", "status", "startedOn"], fields: [
                    .init("logoUrl", "Логотип"), .init("title", "Название", required: true), .init("provider", "Платформа или школа"),
                    .init("status", "Статус", .choice([("planned", "Запланирован"), ("in_progress", "В процессе"), ("completed", "Завершён")]), initial: "planned"),
                    .init("listId", "Список"), .init("url", "Ссылка"), .init("startedOn", "Дата начала", .date),
                    .init("completedOn", "Дата завершения", .date), .init("description", "Заметки", .multiline),
                ], allowsDelete: false)
        case "/api/education/conferences":
            return .init(collection: "conferences", singular: "конференцию", titleKey: "title",
                subtitleKeys: ["startsOn", "role", "status"], fields: [
                    .init("logoUrl", "Логотип"), .init("title", "Название", required: true),
                    .init("status", "Статус", .choice([("planned", "Планирую"), ("registered", "Зарегистрирован"), ("attended", "Участвовал")]), initial: "planned"),
                    .init("role", "Роль", .choice([("attendee", "Участник"), ("speaker", "Спикер"), ("organizer", "Организатор")]), initial: "attendee"),
                    .init("listId", "Список"), .init("format", "Формат", .choice([("offline", "Офлайн"), ("online", "Онлайн"), ("hybrid", "Гибрид")]), initial: "offline"),
                    .init("location", "Место"), .init("startsOn", "Дата начала", .date),
                    .init("endsOn", "Дата завершения", .date), .init("url", "Ссылка"), .init("description", "Заметки", .multiline),
                ], allowsDelete: false)
        case "/api/education/coaching-sessions":
            return .init(collection: "sessions", singular: "сессию", titleKey: "title",
                subtitleKeys: ["coach", "sessionOn", "status"], fields: [
                    .init("title", "Тема или цель", required: true), .init("coach", "Коуч"),
                    .init("status", "Статус", .choice([("scheduled", "Запланирована"), ("completed", "Проведена"), ("cancelled", "Отменена")]), initial: "scheduled"),
                    .init("listId", "Список"), .init("format", "Формат", .choice([("online", "Онлайн"), ("offline", "Офлайн")]), initial: "online"),
                    .init("location", "Место или сервис"), .init("sessionOn", "Дата", .date),
                    .init("sessionTime", "Время", .time), .init("durationMinutes", "Минуты", .number),
                    .init("url", "Ссылка"), .init("description", "Договорённости и заметки", .multiline),
                ], allowsDelete: false)
        case "/api/health/workouts":
            return .init(collection: "workouts", singular: "тренировку", titleKey: "title",
                subtitleKeys: ["workoutOn", "workoutType", "status"], fields: [
                    .init("workoutType", "Тип тренировки", .choice([("strength", "Силовая"), ("running", "Бег"), ("walking", "Ходьба"), ("cycling", "Велосипед"), ("swimming", "Плавание"), ("mobility", "Мобильность"), ("team_sport", "Игровой спорт"), ("other", "Другое")]), initial: "strength"),
                    .init("status", "Статус", .choice([("planned", "Запланирована"), ("completed", "Завершена"), ("skipped", "Пропущена")]), initial: "completed"),
                    .init("listId", "Список"), .init("title", "Название"),
                    .init("workoutOn", "Дата", .date, required: true), .init("startTime", "Время", .time),
                    .init("durationMinutes", "Длительность, мин", .number),
                    .init("intensity", "Интенсивность", .choice([("light", "Лёгкая"), ("moderate", "Средняя"), ("high", "Высокая")]), initial: "moderate"),
                    .init("distanceKm", "Дистанция, км", .number), .init("calories", "Энергия, ккал", .number),
                    .init("notes", "Заметки", .multiline),
                ], allowsDelete: true)
        case "/api/health/medications":
            return .init(collection: "medications", singular: "препарат", titleKey: "name",
                subtitleKeys: ["dosage", "frequency", "status"], fields: [
                    .init("groupId", "Группа", .nullableText), .init("name", "Название препарата", required: true),
                    .init("imageUrl", "Фото препарата"),
                    .init("medicationForm", "Форма", .choice([("tablet", "Таблетки"), ("capsule", "Капсулы"), ("solution", "Раствор"), ("drops", "Капли"), ("spray", "Спрей"), ("injection", "Инъекция"), ("cream", "Крем или мазь"), ("other", "Другая форма")]), initial: "tablet"),
                    .init("status", "Статус", .choice([("active", "Принимаю"), ("planned", "Запланирован"), ("paused", "Приостановлен"), ("completed", "Завершён")]), initial: "active"),
                    .init("dosage", "Дозировка"), .init("purpose", "Для чего назначен"),
                    .init("frequency", "Частота приёма", .choice(NativeMedicationFrequency.allCases.map { ($0.rawValue, $0.title) }),
                          initial: NativeMedicationFrequency.onceDaily.rawValue),
                    .init("scheduleTimes", "Время приёма", .medicationSchedule),
                    .init("startOn", "Начало курса", .date), .init("endOn", "Окончание курса", .date),
                    .init("prescriber", "Кто назначил"), .init("instructions", "Как принимать", .multiline),
                    .init("notes", "Заметки", .multiline),
                ], allowsDelete: false)
        case "/api/contacts":
            return .init(collection: "contacts", singular: "контакт", titleKey: "name",
                subtitleKeys: ["company", "role", "category"], fields: [
                    .init("name", "Имя", required: true), .init("company", "Компания"),
                    .init("role", "Роль"), .init("category", "Категория"), .init("status", "Статус"),
                    .init("notes", "Заметки", .multiline),
                ], allowsDelete: true)
        default:
            return nil
        }
    }
}

private struct NativeSphereSection: Identifiable {
    let id: String
    let title: String
    let description: String
    let symbol: String
    let endpoint: String
    let collection: String?
    let document: NativeDocumentKind?

    init(_ id: String, _ title: String, _ description: String, symbol: String,
         endpoint: String, collection: String? = nil, document: NativeDocumentKind? = nil) {
        self.id = id
        self.title = title
        self.description = description
        self.symbol = symbol
        self.endpoint = endpoint
        self.collection = collection
        self.document = document
    }
}

struct NativeSphereTab: Identifiable {
    let id: String
    let title: String
    let symbol: String
}

enum NativeSphere: String, CaseIterable {
    case identity = "Идентичность"
    case health = "Здоровье"
    case education = "Образование"
    case career = "Карьера"

    var id: String {
        switch self {
        case .identity: "identity"
        case .health: "health"
        case .education: "education"
        case .career: "career"
        }
    }

    var symbol: String {
        switch self {
        case .identity: "touchid"
        case .health: "heart.text.square"
        case .education: "graduationcap"
        case .career: "briefcase"
        }
    }

    var tabs: [NativeSphereTab] {
        sections.map { .init(id: $0.id, title: $0.title, symbol: $0.symbol) }
    }

    fileprivate var sections: [NativeSphereSection] {
        switch self {
        case .identity:
            return [
                .init("four-questions", "4 вопроса", "Каков этот мир, кто я, каково моё место и чего я хочу.", symbol: "4.circle", endpoint: "/api/identity/content/four-questions", document: .fourQuestions),
                .init("values", "Ценности", "Личные принципы и критерии решений.", symbol: "diamond", endpoint: "/api/identity/content/values", document: .structured),
                .init("character", "Характер", "Черты характера и устойчивые способы реагировать.", symbol: "person.text.rectangle", endpoint: "/api/identity/content/character", document: .structured),
                .init("identity-reports", "Тесты", "Gallup, Hogan и пользовательские тесты.", symbol: "doc.text.magnifyingglass", endpoint: "/api/identity/reports", collection: "tests"),
                .init("mission", "Миссия", "Личная миссия и ориентиры для решений.", symbol: "scope", endpoint: "/api/identity/content/mission", document: .markdown),
                .init("ideal-state", "Идеальное состояние", "Жизнь и самоощущение, к которым вы стремитесь.", symbol: "sparkles", endpoint: "/api/identity/content/ideal-state", document: .markdown),
                .init("life-strategy", "Жизненная стратегия", "Цели и приоритеты по жизненным горизонтам.", symbol: "map", endpoint: "/api/identity/content/life-strategy", document: .markdown),
                .init("personal-development-plan", "Персональный План Развития", "Роли, сильные стороны и направления развития.", symbol: "figure.walk", endpoint: "/api/identity/content/personal-development-plan", document: .markdown),
                .init("theses", "Тезисы", "Ключевые мысли и гипотезы.", symbol: "text.quote", endpoint: "/api/identity/content/theses", document: .markdown),
                .init("principles", "Принципы", "Личные правила для решений и поступков.", symbol: "checkmark.seal", endpoint: "/api/identity/content/principles", document: .markdown),
            ]
        case .career:
            return [
                .init("about", "О себе", "Профессиональный профиль и принципы работы.", symbol: "person.text.rectangle", endpoint: "/api/career/content/about", document: .markdown),
                .init("domain", "Домен", "Профессиональная область, границы и игроки.", symbol: "point.3.connected.trianglepath.dotted", endpoint: "/api/career/content/domain", document: .markdown),
                .init("cv", "CV", "Опыт, достижения и актуальное резюме.", symbol: "doc.richtext", endpoint: "/api/career/content/cv", document: .structured),
                .init("performance", "Перфоманс", "Цели, результаты и обратная связь.", symbol: "chart.line.uptrend.xyaxis", endpoint: "/api/career/content/performance", document: .structured),
                .init("development-plan", "ИПР", "Навыки, действия и контрольные точки.", symbol: "target", endpoint: "/api/career/content/development", document: .markdown),
                .init("contacts", "Контакты", "Адресная книга, избранное и связанные встречи.", symbol: "person.crop.rectangle.stack", endpoint: "/api/contacts?pageSize=100", collection: "contacts"),
            ]
        case .education:
            return [
                .init("courses", "Курсы", "Программы обучения, материалы и результаты.", symbol: "book.closed", endpoint: "/api/education/courses", collection: "courses"),
                .init("conferences", "Конференции", "Мероприятия, выступления и полезные контакты.", symbol: "person.3", endpoint: "/api/education/conferences", collection: "conferences"),
                .init("coaching", "Коучинг", "Цели, сессии и договорённости с коучем.", symbol: "person.2.wave.2", endpoint: "/api/education/coaching-sessions", collection: "sessions"),
            ]
        case .health:
            return [
                .init("lab-results", "Анализы", "Результаты обследований и динамика показателей.", symbol: "cross.case", endpoint: "/api/health/lab-results", collection: "reports"),
                .init("sport", "Спорт", "Тренировочные планы, активность и восстановление.", symbol: "figure.run", endpoint: "/api/health/workouts", collection: "workouts"),
                .init("medications", "Препараты", "Назначения, схемы приёма и напоминания.", symbol: "pills", endpoint: "/api/health/medications", collection: "medications"),
                .init("sleep", "Сон", "Дневник сна, длительность и качество отдыха.", symbol: "bed.double", endpoint: "/api/health/trackers/sleep", collection: "entries"),
                .init("nutrition", "Питание", "Дневник питания, калории и БЖУ.", symbol: "fork.knife", endpoint: "/api/health/trackers/nutrition", collection: "entries"),
            ]
        }
    }
}

struct NativeModuleScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage
    @State private var state = NativeModuleState.loading

    var body: some View {
        if let space = page.catalogSpace {
            NativeCatalogScreen(title: page.title, space: space)
        } else if page.title == "Магазин" {
            NativeStoreScreen()
        } else if page.title == "Роллы" {
            NativeWalletScreen()
        } else if page.endpoint == "/api/health/lab-results" {
            NativeLabResultsScreen()
        } else if page.endpoint == "/api/identity/reports" {
            NativeIdentityReportsScreen()
        } else if page.endpoint.hasPrefix("/api/contacts") {
            NativeContactsScreen()
        } else if page.endpoint.hasPrefix("/api/planning/tasks") {
            PlanningTasksScreen(page: page)
        } else if let tracker = NativeHealthTracker(endpoint: page.endpoint) {
            NativeHealthTrackerScreen(page: page, tracker: tracker).id(page.id)
        } else if let section = NativeRecordCollectionSection(endpoint: page.endpoint),
                  let configuration = NativeCollectionConfiguration.resolve(page.endpoint) {
            NativeRecordCollectionScreen(page: page, section: section, configuration: configuration)
                .id(page.id)
        } else if let configuration = NativeCollectionConfiguration.resolve(page.endpoint) {
            NativeEditableCollectionScreen(page: page, configuration: configuration)
        } else {
            nativeCollection
        }
    }

    private var nativeCollection: some View {
        NavigationStack {
            ScrollView { collectionContent.padding(16).frame(maxWidth: 720) }
                .refreshable { await load() }
                .background(RollappStyle.background.ignoresSafeArea())
                .navigationTitle(page.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Закрыть", systemImage: "xmark") { dismiss() }
                    }
                }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: page.id) { await load() }
    }

    @ViewBuilder private var collectionContent: some View {
        switch state {
        case .loading:
            ProgressView("Загружаем данные…").frame(maxWidth: .infinity, minHeight: 100)
        case let .failed(message):
            ContentUnavailableView {
                Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
            } description: {
                Text(message)
            } actions: {
                Button("Повторить") { Task { await load() } }
            }
        case let .ready(entries):
            if entries.isEmpty {
                RollappEmptyState(symbol: page.symbol, title: "Здесь пока ничего нет")
            } else {
                LazyVStack(alignment: .leading, spacing: 12) {
                    ForEach(entries) { entry in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(entry.title).font(RollappStyle.font(20, weight: 600))
                            if let caption = entry.caption?.nonempty {
                                Text(caption).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
                            }
                            if let detail = entry.detail?.nonempty {
                                Text(detail).font(RollappStyle.font(18)).lineSpacing(5).textSelection(.enabled)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
                        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border))
                    }
                }
            }
        }
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: page.endpoint)
            try Task.checkCancellation()
            state = .ready(try Self.parse(data, page: page))
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private static func parse(_ data: Data, page: NativeModulePage) throws -> [NativeModuleEntry] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw RollappAPIError.invalidResponse
        }
        if let content = object["content"] as? String, !content.isEmpty {
            return [.init(id: page.id, title: page.title, caption: nil, detail: content)]
        }
        let knownCollections = [page.collection, "items", "tasks", "courses", "conferences", "sessions",
                                "workouts", "medications", "reports", "tests", "entries", "contacts", "people",
                                "orders", "transactions", "offers", "sales", "accounts", "wishes"].compactMap { $0 }
        let rows = knownCollections.compactMap { object[$0] as? [[String: Any]] }.first ?? []
        return rows.enumerated().map { index, row in
            let id = string(row, keys: ["id", "username", "code"]) ?? "\(page.id)/\(index)"
            let title = string(row, keys: ["storefrontTitle", "title", "name", "itemTitle", "brand", "username", "laboratory"]) ?? "Запись \(index + 1)"
            let caption = string(row, keys: ["dueOn", "workoutOn", "sessionOn", "conferenceOn", "entryOn",
                                                     "date", "provider", "company", "status", "username", "createdAt"])
            let detail = string(row, keys: ["description", "notes", "bio", "content", "fulfillmentTerms", "dosage"])
            return NativeModuleEntry(id: id, title: title, caption: caption, detail: detail)
        }
    }

    private static func string(_ row: [String: Any], keys: [String]) -> String? {
        for key in keys {
            if let value = row[key] as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return value
            }
        }
        return nil
    }
}

struct NativeSphereContent: View {
    let sphere: NativeSphere
    let tabID: String
    var initialReport: String? = nil

    var body: some View {
        if let section = sphere.sections.first(where: { $0.id == tabID }) ?? sphere.sections.first {
            content(section)
        }
    }

    @ViewBuilder private func content(_ section: NativeSphereSection) -> some View {
        switch section.id {
        case "values":
            NativeIdentitySelectionScreen(title: section.title, endpoint: section.endpoint,
                                          catalog: NativeIdentityCatalog.values, descriptionRequired: true)
        case "character":
            NativeIdentitySelectionScreen(title: section.title, endpoint: section.endpoint,
                                          catalog: NativeIdentityCatalog.character, descriptionRequired: false)
        case "cv":
            NativeCareerCVScreen(endpoint: section.endpoint)
        case "performance":
            NativeCareerPerformanceScreen(endpoint: section.endpoint)
        case "identity-reports":
            NativeIdentityReportsScreen(initialReport: initialReport)
        default:
            if let document = section.document {
                NativeDocumentScreen(title: section.title, endpoint: section.endpoint, kind: document)
                    .id(section.endpoint)
            } else {
                NativeModuleScreen(page: .init(title: section.title, symbol: section.symbol,
                                               endpoint: section.endpoint, collection: section.collection,
                                               intro: section.description))
            }
        }
    }
}

struct NativeEditableRecord: Identifiable {
    let id = UUID()
    let recordID: String?
    let values: [String: Any]
}

private enum NativeEditableCollectionState {
    case loading, ready([NativeEditableRecord]), failed(String)
}

private struct NativeEditableCollectionScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappBusinessGrant) private var grant
    let page: NativeModulePage
    let configuration: NativeCollectionConfiguration
    @State private var state = NativeEditableCollectionState.loading
    @State private var editor: NativeEditableRecord?
    @State private var error: String?

    var body: some View {
        Group {
            switch state {
            case .loading:
                RollappScopeScroll { ProgressView("Загружаем данные…") }
            case let .failed(message):
                RollappScopeScroll {
                    ContentUnavailableView {
                        Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(message)
                    } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                }
            case let .ready(records):
                RollappScopeScroll {
                    if let scope, grant == nil { RollappScopeActions(layout: scope) { sectionActions } }
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if records.isEmpty {
                            ContentUnavailableView("Здесь пока ничего нет", systemImage: page.symbol)
                                .frame(maxWidth: .infinity).padding(.vertical, 48)
                        } else {
                            ForEach(records) { record in
                                Button { editor = record } label: {
                                    HStack(spacing: 16) {
                                        Image(systemName: page.symbol).font(.system(size: 20))
                                            .frame(width: 48, height: 48)
                                            .background(RollappStyle.secondary, in: Circle())
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(Self.string(record.values[configuration.titleKey]) ?? "Без названия")
                                                .font(RollappStyle.font(20, weight: 600)).multilineTextAlignment(.leading)
                                            let subtitle = configuration.subtitleKeys.compactMap {
                                                Self.string(record.values[$0])?.nonempty
                                            }.joined(separator: " · ")
                                            if !subtitle.isEmpty {
                                                Text(subtitle).font(RollappStyle.font(15))
                                                    .foregroundStyle(RollappStyle.muted).lineLimit(2)
                                            }
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        Image(systemName: "chevron.right").foregroundStyle(RollappStyle.muted)
                                    }
                                    .padding(16)
                                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
                                    .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .frame(maxWidth: 720)
                    .padding(16)
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await load() }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && grant == nil {
                ToolbarItem(placement: .primaryAction) { sectionActions }
            }
        }
        .sheet(item: $editor) { route in
            NativeRecordForm(page: page, configuration: configuration, route: route) { _ in
                editor = nil
                Task { await load() }
            }
        }
        .task(id: page.id) { await load() }
        .rollappError($error)
    }

    private var sectionActions: some View {
        Button("Добавить") { editor = .init(recordID: nil, values: [:]) }
            .disabled(store.isSaving || store.isRefreshing)
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: grant?.scopedPath(page.endpoint) ?? page.endpoint)
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = object[configuration.collection] as? [[String: Any]] else {
                throw RollappAPIError.invalidResponse
            }
            let records = rows.map { row in
                NativeEditableRecord(recordID: Self.string(row["id"] ?? row["contactId"]), values: row)
            }
            state = .ready(records)
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private static func string(_ value: Any?) -> String? {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return nil
    }
}

struct NativeRecordForm: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.rollappBusinessGrant) private var grant
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage
    let configuration: NativeCollectionConfiguration
    let route: NativeEditableRecord
    let containers: [NativeCollectionContainer]?
    let expectedAccountID: String?
    let saved: (Data?) -> Void

    @State private var values: [String: String]
    @State private var toggles: [String: Bool]
    @State private var error: String?
    @State private var confirmDelete = false
    @State private var educationPhoto: NativePhotoDraft?
    @State private var medicationPhoto: NativePhotoDraft?
    @State private var submittedMedicationPhoto: (id: UUID, asset: NativeProseImageAsset)?
    @State private var medicationTimes: [NativeMedicationTime]
    @State private var loadingRecordPhoto = false
    @State private var savingCollectionMedia = false

    private var collectionSection: NativeRecordCollectionSection? { NativeRecordCollectionSection(endpoint: page.endpoint) }
    private var tracker: NativeHealthTracker? { NativeHealthTracker(endpoint: page.endpoint) }
    private var fieldPrefix: String? { collectionSection?.idPrefix ?? tracker?.identifier }
    private var busy: Bool { loadingRecordPhoto || savingCollectionMedia || store.isSaving || store.isRefreshing }

    init(page: NativeModulePage, configuration: NativeCollectionConfiguration,
         route: NativeEditableRecord, containers: [NativeCollectionContainer]? = nil,
         expectedAccountID: String? = nil, saved: @escaping (Data?) -> Void) {
        self.page = page
        self.configuration = configuration
        self.route = route
        self.containers = containers
        self.expectedAccountID = expectedAccountID
        self.saved = saved
        var strings = [String: String]()
        var booleans = [String: Bool]()
        let date = PlanningDateKey.string(Date())
        let time = Date().formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
        for field in configuration.fields {
            let source = route.values[field.key] ?? field.initial
            switch field.kind {
            case .toggle:
                booleans[field.key] = (source as? Bool) ?? (source as? NSNumber)?.boolValue ?? false
            case .medicationSchedule:
                break
            case .date where field.required && Self.string(source).isEmpty:
                strings[field.key] = date
            case .date where configuration.collection == "medications" && field.key == "startOn" && route.recordID == nil:
                strings[field.key] = date
            case .time where field.required && Self.string(source).isEmpty:
                strings[field.key] = time
            default:
                strings[field.key] = Self.string(source)
            }
        }
        _values = State(initialValue: strings)
        _toggles = State(initialValue: booleans)
        let frequency = NativeMedicationFrequency(rawValue: strings["frequency"] ?? "") ?? .onceDaily
        _medicationTimes = State(initialValue: configuration.collection == "medications" ?
            NativeMedicationTime.draft(route.values["scheduleTimes"] as? [String], frequency: frequency,
                                       status: strings["status"] ?? "", creating: route.recordID == nil) : [])
    }

    var body: some View {
        Group {
            if let section = collectionSection { collectionForm(section) }
            else if let tracker { trackerForm(tracker) }
            else { standardForm }
        }
        .preferredColorScheme(.dark)
        .alert("Удалить запись?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive) { Task { await remove() } }
        }
        .rollappError($error)
    }

    private var standardForm: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    editorFields
                }
                .frame(maxWidth: 720)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(grant == nil ? (route.recordID == nil ? "Добавить \(configuration.singular)" : "Изменить") :
                Self.string(route.values[configuration.titleKey]).nonempty ?? page.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(grant == nil ? "Отмена" : "Закрыть", systemImage: "xmark") { dismiss() }
                }
                if grant == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Сохранить") { Task { await save() } }
                            .disabled(!valid || busy)
                    }
                }
                if grant == nil, route.recordID != nil, configuration.allowsDelete {
                    ToolbarItem(placement: .bottomBar) {
                        Button("Удалить", systemImage: "trash", role: .destructive) { confirmDelete = true }
                            .disabled(store.isSaving || store.isRefreshing)
                    }
                }
            }
        }
    }

    private func collectionForm(_ section: NativeRecordCollectionSection) -> some View {
        let editing = route.recordID != nil
        let title = grant == nil ? (editing ? section.editTitle : section.addTitle) :
            Self.string(route.values[configuration.titleKey]).nonempty ?? page.title
        return NativeCollectionFormSurface(title: title, subtitle: grant == nil ? section.formDescription(editing: editing) : nil,
                   busy: grant == nil && busy, closeLabel: section.closeEditorLabel, close: { dismiss() },
                   identifierPrefix: section.idPrefix) {
            editorFields
        } actions: { wide in
            if grant == nil {
                Button(editing ? (wide ? "Сохранить изменения" : "Сохранить") : section.addTitle) { Task { await save() } }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .accessibilityIdentifier(section.idPrefix + "-form-save")
                    .disabled(!valid || busy)
                if wide {
                    Button("Отмена") { dismiss() }
                        .buttonStyle(RollappPageActionStyle())
                        .disabled(busy)
                }
            } else {
                Spacer(minLength: 0)
            }
        }
    }

    private func trackerForm(_ tracker: NativeHealthTracker) -> some View {
        let editing = route.recordID != nil
        return NativeCollectionFormSurface(title: editing ? "Редактировать запись" : tracker.addLabel,
            subtitle: tracker.description, busy: busy, closeLabel: "Закрыть запись", close: { dismiss() },
            identifierPrefix: tracker.identifier) {
            editorFields
                .disabled(busy)
        } actions: { wide in
            Button("Сохранить") { Task { await save() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityIdentifier(tracker.identifier + "-form-save")
                .disabled(!valid || busy || grant != nil)
            if editing && configuration.allowsDelete && grant == nil {
                Button(role: .destructive) { confirmDelete = true } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Удалить запись")
                .accessibilityIdentifier(tracker.identifier + "-form-delete")
                .disabled(busy)
            }
            if wide {
                Button("Отмена") { dismiss() }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(busy)
            }
        }
    }

    private var editorFields: some View {
        ForEach(configuration.fields, id: \.key) { field in
            if field.key == "logoUrl", let section = collectionSection, section.hasLogo {
                educationLogo(section)
            } else if field.key == "imageUrl", collectionSection == .medications {
                if grant == nil {
                    NativeMedicationPhotoFields(address: binding(field.key), photo: $medicationPhoto,
                        loading: $loadingRecordPhoto, name: values["name"] ?? "",
                        disabled: savingCollectionMedia || store.isSaving || store.isRefreshing)
                } else if let address = readableValue(field) {
                    NativeMedicationPhotoPreview(address: address, name: Self.string(route.values["name"]))
                }
            } else if tracker == .sleep, field.key == "date" {
                Text(NativeHealthTracker.dateLabel(values[field.key] ?? ""))
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("health-sleep-form-day")
            } else if grant == nil {
                fieldView(field)
                if tracker == .sleep, field.key == "wakeTime" {
                    let duration = NativeHealthTracker.duration(values["bedtime"], values["wakeTime"]) ?? 0
                    Text("Длительность: " + NativeHealthTracker.durationLabel(duration))
                        .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                        .accessibilityIdentifier("health-sleep-form-duration")
                    if duration == 0 {
                        Text("Время засыпания и пробуждения должно отличаться")
                            .font(RollappStyle.font(13)).foregroundStyle(.red)
                    }
                }
            } else if let value = readableValue(field) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(field.label).font(RollappStyle.font(16, weight: 600))
                    Text(value).font(RollappStyle.font(18)).textSelection(.enabled)
                }
            }
        }
    }

    @ViewBuilder private func educationLogo(_ section: NativeRecordCollectionSection) -> some View {
        let sources = NativeEducationLogoSources(section: section, logo: educationLogoAddress,
            resource: values["url"], provider: values["provider"], title: values["title"])
        if grant == nil {
            NativeEducationLogoPicker(photo: $educationPhoto, loading: $loadingRecordPhoto, sources: sources,
                section: section, symbol: section == .courses ? "graduationcap" : "ticket",
                disabled: savingCollectionMedia || store.isSaving || store.isRefreshing)
        } else {
            let shape = RoundedRectangle(cornerRadius: 12)
            NativeEducationLogo(sources: sources, symbol: page.symbol, iconSize: 32)
                .frame(width: 80, height: 80)
                .background(RollappStyle.secondary, in: shape).clipShape(shape)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var educationLogoAddress: String {
        guard collectionSection == .conferences else { return values["logoUrl"] ?? "" }
        return NativeEducationLogoSources.updatedConferenceLogo(values["logoUrl"],
            previousResource: Self.string(route.values["url"]), resource: values["url"])
    }

    private func readableValue(_ field: NativeField) -> String? {
        guard field.key != configuration.titleKey, let source = route.values[field.key], !(source is NSNull) else { return nil }
        if let section = collectionSection, field.key == section.membershipKey, let containers {
            let id = Self.string(source)
            return id.isEmpty ? section.unlistedTitle : containers.first { $0.id == id }?.title
        }
        switch field.kind {
        case .toggle: return toggles[field.key] == true ? "Да" : "Нет"
        case .date where collectionSection != nil: return NativePlanningDateField.display(Self.string(source))
        case let .choice(options):
            let value = Self.string(source)
            return options.first { $0.0 == value }?.1 ?? value.nonempty
        case .medicationSchedule: return NativeMedicationTime.normalized(source as? [String] ?? []).joined(separator: ", ").nonempty
        default: return Self.string(source).nonempty
        }
    }

    @ViewBuilder
    private func fieldView(_ field: NativeField) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let section = collectionSection, field.key == section.membershipKey, let containers {
                let options = [("", section.unlistedTitle)] + containers.map { ($0.id, $0.title) }
                choiceField(field, options: options)
                if section == .medications {
                    Text("Группы помогают разделить постоянные препараты, курсы и добавки.")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            } else {
                standardField(field)
            }
            if field.key == collectionEndField, let error = collectionDateError {
                Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
            }
            if tracker == .nutrition, case .number = field.kind,
               let amount = values[field.key]?.trimmed.nonempty, NativeHealthTracker.nutrient(amount) == nil {
                Text("Укажите число от 0 до 20 000.")
                    .font(RollappStyle.font(13)).foregroundStyle(.red)
            }
        }
    }

    @ViewBuilder
    private func standardField(_ field: NativeField) -> some View {
        switch field.kind {
        case .toggle:
            Toggle(field.label, isOn: Binding(
                get: { toggles[field.key] ?? false },
                set: { toggles[field.key] = $0 }
            ))
            .font(RollappStyle.font(18, weight: 500)).frame(minHeight: 48)
        case let .choice(options):
            choiceField(field, options: options)
        case .medicationSchedule:
            NativeMedicationScheduleFields(times: $medicationTimes, frequency: medicationFrequency,
                                           error: medicationTimeError, disabled: busy)
        case .multiline:
            Text(field.label).font(RollappStyle.font(16, weight: 600))
            TextEditor(text: binding(field.key))
                .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                .accessibilityLabel(field.label)
                .accessibilityIdentifier("native-record-field-" + field.key)
                .padding(10).frame(minHeight: 132)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                .overlay(alignment: .topLeading) {
                    if let section = collectionSection, values[field.key, default: ""].isEmpty {
                        Text(section.formPlaceholder(field.key))
                            .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                            .padding(.horizontal, 15).padding(.vertical, 18)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    }
                }
        case .date:
            if let prefix = fieldPrefix {
                Text(field.label).font(RollappStyle.font(16, weight: 600))
                NativePlanningDateField(label: field.label, identifier: prefix + "-date-" + field.key,
                    value: binding(field.key), minimum: field.key == collectionEndField ? collectionStartKey : nil,
                    clearable: !field.required, disabled: busy, invalid: field.key == collectionEndField && collectionDateError != nil)
            } else {
                nativeDateField(field, components: .date, format: "yyyy-MM-dd", emptyLabel: "Выбрать дату")
            }
        case .time:
            if let prefix = fieldPrefix {
                Text(field.label).font(RollappStyle.font(16, weight: 600))
                NativePlanningTimeField(label: field.label, identifier: prefix + "-time-" + field.key,
                    value: binding(field.key), clearable: !field.required, disabled: busy)
            } else {
                nativeDateField(field, components: .hourAndMinute, format: "HH:mm", emptyLabel: "Выбрать время")
            }
        default:
            Text(field.label).font(RollappStyle.font(16, weight: 600))
            TextField(placeholder(field), text: binding(field.key))
                .font(RollappStyle.font(18)).textInputAutocapitalization(capitalization(field))
                .keyboardType(keyboard(field))
                .accessibilityLabel(field.label)
                .accessibilityIdentifier("native-record-field-" + field.key)
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    @ViewBuilder private func choiceField(_ field: NativeField, options: [(String, String)]) -> some View {
        Text(field.label).font(RollappStyle.font(16, weight: 600))
        Group {
            if fieldPrefix != nil {
                let selected = values[field.key, default: ""]
                let label = options.first { $0.0 == selected }?.1 ?? field.label
                Menu {
                    ForEach(options, id: \.0) { value, title in
                        Button { selectChoice(value, field: field) } label: {
                            if value == selected { Label(title, systemImage: "checkmark") }
                            else { Text(title) }
                        }
                        .accessibilityAddTraits(value == selected ? .isSelected : [])
                    }
                } label: {
                    HStack(spacing: RollappStyle.gap) {
                        Text(label).font(RollappStyle.font(18))
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.down").font(.system(size: 14)).foregroundStyle(RollappStyle.muted)
                            .accessibilityHidden(true)
                    }
                    .frame(minHeight: RollappStyle.control)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .menuOrder(.fixed)
                .accessibilityLabel(field.label)
                .accessibilityValue(label)
                .disabled(busy)
            } else {
                Picker(field.label, selection: binding(field.key)) {
                    ForEach(options, id: \.0) { value, label in Text(label).tag(value) }
                }
                .pickerStyle(.menu)
            }
        }
        .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
        .padding(.horizontal, 12)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        .accessibilityIdentifier(choiceIdentifier(field))
    }

    private func selectChoice(_ value: String, field: NativeField) {
        if collectionSection == .medications, field.key == "frequency",
           let frequency = NativeMedicationFrequency(rawValue: value) {
            let defaults = frequency.defaults(status: values["status"] ?? "")
            if value != values[field.key] || (!frequency.canEditCount && defaults.count != medicationTimes.count) {
                medicationTimes = defaults.map(NativeMedicationTime.init(value:))
            }
        }
        values[field.key] = value
    }

    @ViewBuilder
    private func nativeDateField(_ field: NativeField, components: DatePickerComponents,
                                 format: String, emptyLabel: String) -> some View {
        Text(field.label).font(RollappStyle.font(16, weight: 600))
        let selection = Binding<Date>(get: {
            Self.parseDate(values[field.key], format: format) ?? Date()
        }, set: { values[field.key] = Self.formatDate($0, format: format) })
        if (values[field.key] ?? "").isEmpty && !field.required {
            Button(emptyLabel, systemImage: components == .date ? "calendar" : "clock") {
                selection.wrappedValue = Date()
            }
            .buttonStyle(.bordered).frame(minHeight: 48)
        } else {
            HStack(spacing: 8) {
                DatePicker(field.label, selection: selection, displayedComponents: components)
                    .labelsHidden().frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                if !field.required {
                    Button("Очистить", systemImage: "xmark") { values[field.key] = "" }
                        .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                }
            }
        }
    }

    private func choiceIdentifier(_ field: NativeField) -> String {
        if let section = collectionSection, field.key == section.membershipKey { return section.idPrefix + "-record-list" }
        return "native-record-choice-" + field.key
    }

    private var collectionEndField: String? {
        switch collectionSection {
        case .courses: "completedOn"
        case .conferences: "endsOn"
        case .medications: "endOn"
        default: nil
        }
    }

    private var collectionStartKey: String? {
        switch collectionSection {
        case .courses: values["startedOn"]
        case .conferences: values["startsOn"]
        case .medications: values["startOn"]
        default: nil
        }
    }

    private var collectionDateError: String? {
        guard let collectionEndField, let start = collectionStartKey.flatMap(PlanningDateKey.date),
              let end = values[collectionEndField].flatMap(PlanningDateKey.date), end < start else { return nil }
        return collectionSection == .medications ? "Окончание курса должно быть не раньше начала." :
            "Дата завершения должна быть не раньше даты начала."
    }

    private var medicationFrequency: NativeMedicationFrequency {
        NativeMedicationFrequency(rawValue: values["frequency"] ?? "") ?? .onceDaily
    }

    private var medicationTimeError: String? {
        guard collectionSection == .medications else { return nil }
        return NativeMedicationTime.validationError(medicationTimes, frequency: medicationFrequency, status: values["status"] ?? "")
    }

    private var valid: Bool {
        trackerValid && collectionDateError == nil && medicationTimeError == nil &&
            configuration.fields.allSatisfy { !$0.required || !(values[$0.key] ?? "").trimmed.isEmpty }
    }

    private var trackerValid: Bool {
        switch tracker {
        case .sleep:
            return (NativeHealthTracker.duration(values["bedtime"], values["wakeTime"]) ?? 0) > 0 &&
                (values["notes"] ?? "").utf16.count <= 4_000
        case .nutrition:
            return (values["title"] ?? "").trimmed.utf16.count <= 200 &&
                (values["notes"] ?? "").utf16.count <= 4_000 &&
                NativeHealthTracker.nutrients.allSatisfy { key, _ in
                    guard let value = values[key]?.trimmed.nonempty else { return true }
                    return NativeHealthTracker.nutrient(value) != nil
                }
        case nil: return true
        }
    }

    private func binding(_ key: String) -> Binding<String> {
        .init(get: { values[key] ?? "" }, set: { values[key] = $0 })
    }

    private func placeholder(_ field: NativeField) -> String {
        if let section = collectionSection { return section.formPlaceholder(field.key) }
        if tracker == .nutrition {
            if field.key == "title" { return "Например, омлет и овощи" }
            if case .number = field.kind { return "Не указано" }
        }
        switch field.kind {
        case .date: return "ГГГГ-ММ-ДД"
        case .time: return "ЧЧ:ММ"
        default: return field.required ? "Обязательное поле" : ""
        }
    }

    private func keyboard(_ field: NativeField) -> UIKeyboardType {
        switch field.kind {
        case .number: .decimalPad
        case .time, .date: .numbersAndPunctuation
        default: field.key.lowercased().contains("url") ? .URL : .default
        }
    }

    private func capitalization(_ field: NativeField) -> TextInputAutocapitalization? {
        field.key.lowercased().contains("url") ? .never : .sentences
    }

    private func payload() -> [String: Any] {
        var object = [String: Any]()
        for field in configuration.fields {
            switch field.kind {
            case .toggle:
                object[field.key] = toggles[field.key] ?? false
            case .medicationSchedule:
                object[field.key] = NativeMedicationTime.normalized(medicationTimes.map(\.value))
            case .nullableText:
                object[field.key] = (values[field.key] ?? "").trimmed.nonempty ?? NSNull()
            case .number where tracker == .nutrition:
                object[field.key] = NativeHealthTracker.nutrient(values[field.key] ?? "").map { $0 as Any } ?? NSNull()
            default:
                object[field.key] = (values[field.key] ?? "").trimmed
            }
        }
        if configuration.collection == "contacts" {
            object["avatarUrl"] = Self.string(route.values["avatarSourceUrl"] ?? route.values["avatarUrl"])
            object["links"] = route.values["links"] as? [[String: Any]] ?? []
        }
        if collectionSection?.hasLogo == true { object["logoUrl"] = educationLogoAddress }
        if collectionSection == .workouts, values["title"]?.nonempty == nil {
            object["title"] = NativeRecordCollectionSection.workoutTitle(values["workoutType"])
        }
        return object
    }

    private func recordPath() throws -> String {
        guard let id = route.recordID else { return page.endpoint.components(separatedBy: "?").first ?? page.endpoint }
        guard id.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        return (page.endpoint.components(separatedBy: "?").first ?? page.endpoint) + "/" + id
    }

    private func save() async {
        guard grant == nil, valid, !busy else { return }
        if let section = collectionSection, section.hasLogo {
            await saveEducationLogoRecord(section)
            return
        }
        if collectionSection == .medications, medicationPhoto != nil {
            await saveMedicationPhotoRecord()
            return
        }
        do {
            let path = try recordPath()
            let data = try await store.nativeJSON(path: path, method: route.recordID == nil ? "POST" : "PATCH",
                                                  object: payload(), expectedAccountID: expectedAccountID)
            saved(data)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveEducationLogoRecord(_ section: NativeRecordCollectionSection) async {
        guard let expectedAccountID else { return }
        savingCollectionMedia = true
        defer { savingCollectionMedia = false }
        var staged: NativeProseImageAsset?
        do {
            let path = try recordPath()
            var object = payload()
            if let educationPhoto {
                let asset = try await store.stageImage(educationPhoto.file, expectedAccountID: expectedAccountID)
                staged = asset
                object["logoUrl"] = asset.address
            }
            let data = try await store.nativeJSON(path: path, method: route.recordID == nil ? "POST" : "PATCH",
                                                  object: object, expectedAccountID: expectedAccountID)
            let response = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let recordKey = section == .courses ? "course" : "conference"
            if let record = response?[recordKey] as? [String: Any], let savedLogo = record["logoUrl"] as? String {
                if let staged, savedLogo != staged.address { await staged.release() }
                if let previous = NativeEducationLogoSources.uploadedID(Self.string(route.values["logoUrl"])),
                   previous != NativeEducationLogoSources.uploadedID(savedLogo) {
                    _ = try? await store.nativeJSON(path: "/api/uploads/images/" + previous, method: "DELETE",
                                                   object: nil, expectedAccountID: expectedAccountID)
                }
            }
            saved(data)
        } catch {
            if let staged { await staged.release() }
            if !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }

    private func saveMedicationPhotoRecord() async {
        guard let expectedAccountID, let medicationPhoto else { return }
        savingCollectionMedia = true
        defer { savingCollectionMedia = false }
        do {
            let path = try recordPath()
            var object = payload()
            let asset: NativeProseImageAsset
            if let submittedMedicationPhoto, submittedMedicationPhoto.id == medicationPhoto.id {
                asset = submittedMedicationPhoto.asset
            } else {
                asset = try await store.stageImage(medicationPhoto.file, expectedAccountID: expectedAccountID)
                submittedMedicationPhoto = (medicationPhoto.id, asset)
            }
            object["imageUrl"] = asset.address
            let data = try await store.nativeJSON(path: path, method: route.recordID == nil ? "POST" : "PATCH",
                                                  object: object, expectedAccountID: expectedAccountID)
            let response = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if let record = response?["medication"] as? [String: Any],
               let savedImage = record["imageUrl"] as? String, savedImage != asset.address {
                await asset.release()
            }
            saved(data)
        } catch {
            // The response may have failed after saving. Keep the submitted asset for retry.
            if !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }

    private func remove() async {
        guard grant == nil else { return }
        do {
            _ = try await store.nativeJSON(path: try recordPath(), method: "DELETE", object: nil,
                                           expectedAccountID: expectedAccountID)
            saved(nil)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private static func string(_ value: Any?) -> String {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return ""
    }

    private static func parseDate(_ value: String?, format: String) -> Date? {
        guard let value = value?.nonempty else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = format == "yyyy-MM-dd" ? TimeZone(secondsFromGMT: 0) : .current
        formatter.dateFormat = format
        return formatter.date(from: value)
    }

    private static func formatDate(_ value: Date, format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = format == "yyyy-MM-dd" ? TimeZone(secondsFromGMT: 0) : .current
        formatter.dateFormat = format
        return formatter.string(from: value)
    }
}

struct NativePersonalProfileFields: Equatable {
    var name: String
    var bio: String
    var birthday: String

    init(_ account: RollappAccount) {
        name = account.name
        bio = account.bio ?? ""
        birthday = account.birthday.map { String($0.prefix(10)) } ?? ""
    }

    func patch(from original: Self) -> [String: Any] {
        var fields: [String: Any] = [:]
        if name != original.name { fields["name"] = name.trimmed }
        if bio != original.bio { fields["bio"] = bio.trimmed }
        if birthday != original.birthday { fields["birthday"] = birthday.isEmpty ? NSNull() : birthday as Any }
        return fields
    }
}

struct NativePersonalProfileDraft {
    let original: NativePersonalProfileFields
    var values: NativePersonalProfileFields

    var changed: Bool { values != original }
}

struct NativeProfileSettingsPresentation: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.rollappShellNavigation) private var navigate
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount
    var reportError: ((String) -> Void)?
    @State private var confirmSignOut = false
    @State private var confirmClose = false
    @State private var preferencesChanged = false
    @State private var signOutError: String?
    @State private var avatarError: String?
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var imageUploading = false
    @State private var personalDraft: NativePersonalProfileDraft?

    private var currentAccount: RollappAccount? {
        guard case let .signedIn(current) = store.session, current.id == account.id else { return nil }
        return current
    }

    private var busy: Bool { imageUploading || store.isSaving || store.isRefreshing }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            let width = wide ? RollappStyle.formWidth : geometry.size.width
            ZStack(alignment: .trailing) {
                if wide {
                    Color.black.opacity(0.4)
                        .ignoresSafeArea()
                        .contentShape(Rectangle())
                        .onTapGesture(perform: requestClose)
                        .accessibilityHidden(true)
                }
                profile(width: width, wide: wide)
                    .environment(\.rollappTemporalFieldLayout,
                                 .init(compact: !wide, viewport: geometry.frame(in: .global)))
                    .frame(width: width, height: geometry.size.height)
                    .background(RollappStyle.background.ignoresSafeArea(.container, edges: .vertical))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        }
        .presentationBackground(.clear)
        .interactiveDismissDisabled(busy)
        .onChange(of: selectedPhoto) { _, item in
            guard let item else { return }
            Task { await upload(item) }
        }
        .confirmationDialog("Закрыть без сохранения?", isPresented: $confirmClose, titleVisibility: .visible) {
            Button("Закрыть без сохранения", role: .destructive) { dismiss() }
            Button("Отмена", role: .cancel) {}
        }
        .rollappError($avatarError)
    }

    private func profile(width: CGFloat, wide: Bool) -> some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    RollappProfileHero(account: currentAccount ?? account, width: width, openProfile: nil,
                                       selectAvatar: $selectedPhoto) {
                        if imageUploading {
                            ProgressView("Загружаем фото…")
                        }
                    }
                    VStack(spacing: 0) {
                        NavigationLink {
                            NativeProfileAccountsScreen(accountID: account.id, profileChanged: personalDraft?.changed == true)
                        } label: { settingsRow("Аккаунты") }
                        NavigationLink {
                            NativeDeviceApprovalScreen()
                        } label: { settingsRow("Приложение iPhone") }
                        NavigationLink {
                            NativeProfileSettingsScreen(account: currentAccount ?? account, page: .personal,
                                personalDraft: $personalDraft,
                                didSavePersonal: { dismiss() }, signOut: { confirmSignOut = true },
                                didFinishMemberNumber: {
                                    dismiss()
                                    navigate?(.home)
                                })
                        } label: { settingsRow("Персональная информация") }
                        if account.accountType != "business" {
                            NavigationLink {
                                NativeProfileSettingsScreen(account: currentAccount ?? account, page: .spheres,
                                                            preferencesChanged: $preferencesChanged)
                            } label: { settingsRow("Сферы") }
                        } else {
                            NavigationLink {
                                NativeProfileSettingsScreen(account: currentAccount ?? account, page: .planning,
                                                            preferencesChanged: $preferencesChanged)
                            } label: { settingsRow("Планирование") }
                        }
                        if account.accountType != "business" {
                            NavigationLink {
                                NativeProfileMoodScreen(accountID: account.id)
                            } label: { settingsRow("Настроение") }
                        }
                        NavigationLink {
                            NativeContactCardScreen(profile: account, fromSettings: true)
                        } label: { settingsRow("Визитка и QR-код") }
                        if account.accountType != "business" {
                            NavigationLink {
                                NativeExternalWishlistsScreen(account: account)
                            } label: { settingsRow("Внешние вишлисты") }
                        }
                        if currentAccount?.canInvite == true {
                            NavigationLink {
                                NativeProfileInvitesScreen(accountID: account.id)
                            } label: { settingsRow("Инвайты") }
                        }
                        if currentAccount?.canViewTelegramWaitlist == true {
                            NavigationLink {
                                NativeTelegramWaitlistScreen(accountID: account.id)
                            } label: { settingsRow("Заявки из Telegram") }
                        }
                        NavigationLink {
                            NativeOpenRouterSettings(accountID: account.id)
                        } label: { settingsRow("OpenRouter") }
                        NavigationLink {
                            NativeMcpKeysScreen(accountID: account.id)
                        } label: { settingsRow("Подключения MCP") }
                        NavigationLink {
                            NativeYandexSettings(accountID: account.id, profileChanged: personalDraft?.changed == true)
                        } label: { settingsRow("Yandex ID") }
                        NavigationLink {
                            NativeWalletScreen()
                        } label: { settingsRow("Финансы") }
                        .disabled(personalDraft?.changed == true)
                        NavigationLink {
                            NativeProfileGiftCards(accountID: account.id)
                        } label: { settingsRow("Подарочные карты") }
                        .disabled(personalDraft?.changed == true)
                        NavigationLink {
                            NativeOrdersScreen()
                        } label: { settingsRow("Заказы") }
                        .disabled(personalDraft?.changed == true)
                        ForEach(NativeAppInformation.Page.allCases) { page in
                            NavigationLink {
                                NativeAppInformation(page: page)
                            } label: { settingsRow(page.label, showsDivider: page != .support) }
                            .accessibilityIdentifier("native-profile-" + page.rawValue)
                        }
                    }
                    .buttonStyle(.plain)
                    if personalDraft?.changed == true {
                        Text("Сохраните изменения перед переходом в другой раздел приложения.")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .padding(.horizontal, wide ? 16 : RollappStyle.inset(width))
                .padding(.vertical, 16)
                .frame(maxWidth: RollappStyle.formWidth)
                .frame(maxWidth: .infinity)
                .disabled(busy)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .accessibilityIdentifier("native-profile-menu-scroll")
            .rollappTransparentScrollEdge()
            .toolbarBackground(.hidden, for: .navigationBar)
            .navigationTitle(wide ? "" : "Настройки профиля")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if #available(iOS 26.0, *) {
                    ToolbarItem(placement: .topBarTrailing) { closeProfile }
                        .sharedBackgroundVisibility(.hidden)
                } else {
                    ToolbarItem(placement: .topBarTrailing) { closeProfile }
                }
            }
        }
        .alert("Выйти из аккаунта?", isPresented: $confirmSignOut) {
            Button("Отмена", role: .cancel) {}
            Button("Выйти") {
                Task {
                    do { try await store.signOut(); dismiss() }
                    catch {
                        if let reportError {
                            reportError(error.localizedDescription)
                            dismiss()
                        } else {
                            signOutError = error.localizedDescription
                        }
                    }
                }
            }
        }
        .alert("Не удалось выйти", isPresented: Binding(get: { signOutError != nil }, set: {
            if !$0 { signOutError = nil }
        })) {
            Button("Закрыть", role: .cancel) { signOutError = nil }
        } message: {
            Text(signOutError ?? "")
        }
    }

    private var closeProfile: some View {
        Button(action: requestClose) { RollappControl(symbol: "xmark", glass: true) }
            .buttonStyle(.plain)
            .disabled(busy)
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel("Закрыть")
            .accessibilityIdentifier("native-profile-menu-close")
    }

    private func requestClose() {
        guard !busy else { return }
        if personalDraft?.changed == true || preferencesChanged { confirmClose = true }
        else { dismiss() }
    }

    private func upload(_ item: PhotosPickerItem) async {
        guard !busy, currentAccount != nil else { selectedPhoto = nil; return }
        imageUploading = true
        defer { imageUploading = false; selectedPhoto = nil }
        do {
            guard let data = try await item.loadTransferable(type: Data.self),
                  let source = UIImage(data: data), let encoded = Self.profileJPEG(source) else {
                throw RollappAPIError.response(400, "Не удалось прочитать выбранное изображение.")
            }
            let upload = try await store.uploadImage(encoded, expectedAccountID: account.id)
            do {
                let updated = try await store.updateNativeProfile(["avatarUrl": upload.imageUrl], accountID: account.id)
                guard updated.avatarUrl == upload.imageUrl else { throw RollappAPIError.invalidResponse }
            } catch let error as RollappAPIError {
                switch error {
                case .response(400, _), .response(409, _):
                    if UUID(uuidString: upload.id) != nil {
                        _ = try? await store.nativeJSON(path: "/api/uploads/images/\(upload.id)", method: "DELETE",
                                                       object: nil, expectedAccountID: account.id)
                    }
                    throw error
                default:
                    await store.refresh()
                    guard currentAccount?.avatarUrl == upload.imageUrl else { throw error }
                }
            }
        } catch is CancellationError {
            return
        } catch {
            avatarError = error.localizedDescription
        }
    }

    private static func profileJPEG(_ source: UIImage) -> Data? {
        let maximum: CGFloat = 2048
        let scale = min(1, maximum / max(source.size.width, source.size.height))
        let size = CGSize(width: max(1, source.size.width * scale), height: max(1, source.size.height * scale))
        let renderer = UIGraphicsImageRenderer(size: size)
        let normalized = renderer.image { _ in source.draw(in: CGRect(origin: .zero, size: size)) }
        for quality in [0.9, 0.75, 0.6] {
            if let data = normalized.jpegData(compressionQuality: quality), data.count <= 8 * 1024 * 1024 { return data }
        }
        return nil
    }

    private func settingsRow(_ title: String, showsDivider: Bool = true) -> some View {
        Text(title)
            .font(RollappStyle.font(18))
            .multilineTextAlignment(.leading)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) {
                if showsDivider {
                    Rectangle().fill(RollappStyle.border).frame(height: 1)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
    }
}

struct NativeProfileSettingsScreen: View {
    enum Page {
        case personal, spheres, planning
        var title: String {
            switch self {
            case .personal: "Персональная информация"
            case .spheres: "Сферы"
            case .planning: "Планирование"
            }
        }
    }

    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.rollappTemporalFieldLayout) private var temporalLayout
    let account: RollappAccount
    let page: Page
    let didSavePersonal: (() -> Void)?
    let signOut: (() -> Void)?
    let didFinishMemberNumber: (() -> Void)?

    @Binding private var personalDraft: NativePersonalProfileDraft?
    @Binding private var preferencesChanged: Bool
    @State private var enabledSpheres: Set<String>
    @State private var enabledPlanningSections: Set<String>
    @State private var error: String?
    @State private var saved = false
    @State private var savingPersonal = false
    @State private var memberNumberPresented = false
    @State private var returningFromMemberNumber = false

    private let optionalSpheres: [(String, String, String)] = [
        ("identity", "Идентичность", "touchid"),
        ("health", "Здоровье", "heart.text.square"),
        ("education", "Образование", "graduationcap"),
        ("career", "Карьера", "briefcase"),
    ]
    private let planningSections: [(String, String, String)] = [
        ("canvas", "Холст", "point.3.connected.trianglepath.dotted"),
        ("notes", "Заметки", "doc.text"),
        ("kanban", "Kanban-доска", "rectangle.split.3x1"),
        ("calendar", "Календарь", "calendar"),
        ("todo", "To Do на каждый день", "checklist"),
    ]

    init(account: RollappAccount, page: Page, personalDraft: Binding<NativePersonalProfileDraft?> = .constant(nil),
         preferencesChanged: Binding<Bool> = .constant(false),
         didSavePersonal: (() -> Void)? = nil,
         signOut: (() -> Void)? = nil, didFinishMemberNumber: (() -> Void)? = nil) {
        self.account = account
        self.page = page
        self.didSavePersonal = didSavePersonal
        self.signOut = signOut
        self.didFinishMemberNumber = didFinishMemberNumber
        _personalDraft = personalDraft
        _preferencesChanged = preferencesChanged
        _enabledSpheres = State(initialValue: Set(["wishlist"] + optionalSpheres.map(\.0).filter(account.canOpenSphere)))
        _enabledPlanningSections = State(initialValue: Set(planningSections.map(\.0).filter(account.canOpenPlanningSection)))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if page == .personal {
                    personalFields
                } else if page == .spheres && account.accountType != "business" {
                    VStack(alignment: .leading, spacing: 24) {
                        VStack(alignment: .leading, spacing: 16) {
                            Text("Выберите сферы, которые хотите видеть в переключателе приложений.")
                                .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                            preferenceToggle("Вишлист", symbol: "gift", identifier: "wishlist", value: .constant(true))
                                .disabled(true)
                                .accessibilityHint("Вишлист включён всегда")
                            ForEach(optionalSpheres, id: \.0) { id, title, symbol in
                                preferenceToggle(title, symbol: symbol, identifier: id,
                                    value: preferenceBinding(id, selection: $enabledSpheres))
                            }
                        }

                        VStack(alignment: .leading, spacing: 16) {
                            Text("Планирование").font(RollappStyle.font(20, weight: 600))
                            Text("Включите нужные инструменты. По умолчанию они выключены; если не выбрать ни одного, вход в планирование будет скрыт.")
                                .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                            planningToggles
                        }
                    }
                } else if page == .planning {
                    VStack(alignment: .leading, spacing: 16) {
                        Text("Если выключить все разделы, вход в планирование будет скрыт.")
                            .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                        planningToggles
                    }
                }

                if saved {
                    Label("Изменения сохранены", systemImage: "checkmark.circle.fill")
                        .font(RollappStyle.font(16, weight: 600)).foregroundStyle(.green)
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(RollappStyle.foreground)
        .rollappTransparentScrollEdge(.vertical)
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier(page == .personal ? "native-profile-personal-scroll" : "")
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(page == .personal ? .hidden : .visible, for: .navigationBar)
        .toolbar {
            if page != .personal {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") { Task { await save() } }.disabled(busy)
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if page == .personal, !temporalLayout.compact { personalHeader }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if page == .personal { personalFooter }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .onChange(of: preferencesAreDirty, initial: true) { _, dirty in
            if page != .personal { preferencesChanged = dirty }
        }
        .onDisappear { if page != .personal { preferencesChanged = false } }
        .fullScreenCover(isPresented: $memberNumberPresented, onDismiss: finishMemberNumber) {
            NativeMemberNumberScreen(accountID: account.id) {
                returningFromMemberNumber = true
                memberNumberPresented = false
            }
        }
        .rollappError($error)
    }

    private var planningToggles: some View {
        ForEach(planningSections, id: \.0) { id, title, symbol in
            preferenceToggle(title, symbol: symbol, identifier: id,
                value: preferenceBinding(id, selection: $enabledPlanningSections))
        }
    }

    private var preferencesAreDirty: Bool {
        guard page != .personal else { return false }
        let active = currentAccount ?? account
        let planningDiffers = enabledPlanningSections != Set(planningSections.map(\.0).filter(active.canOpenPlanningSection))
        let spheresDiffer = enabledSpheres != Set(["wishlist"] + optionalSpheres.map(\.0).filter(active.canOpenSphere))
        return planningDiffers || (page == .spheres && spheresDiffer)
    }

    private func preferenceToggle(_ title: String, symbol: String, identifier: String,
                                  value: Binding<Bool>) -> some View {
        Toggle(isOn: value) {
            HStack(spacing: RollappStyle.gap) {
                RollappGlyph(symbol: symbol).frame(width: 28)
                Text(title).font(RollappStyle.font(18, weight: 500))
            }
        }
        .toggleStyle(ProfilePreferenceSwitchStyle())
        .disabled(busy)
        .accessibilityIdentifier("native-profile-switch-" + identifier)
    }

    private func preferenceBinding(_ id: String, selection: Binding<Set<String>>) -> Binding<Bool> {
        Binding(get: { selection.wrappedValue.contains(id) }, set: { enabled in
            if enabled { selection.wrappedValue.insert(id) }
            else { selection.wrappedValue.remove(id) }
        })
    }

    private var currentAccount: RollappAccount? {
        guard case let .signedIn(current) = store.session, current.id == account.id else { return nil }
        return current
    }

    private var business: Bool { account.accountType == "business" }
    private var busy: Bool { savingPersonal || store.isSaving || store.isRefreshing }

    private var initial: NativePersonalProfileFields {
        personalDraft?.original ?? NativePersonalProfileFields(account)
    }

    private var personal: NativePersonalProfileFields { personalDraft?.values ?? initial }

    private var fields: Binding<NativePersonalProfileFields> {
        Binding(get: { personal }, set: { next in
            personalDraft = .init(original: initial, values: next)
        })
    }

    private var address: String? {
        let current = currentAccount ?? account
        if personal.name == current.name, let slug = current.profileSlug?.nonempty { return slug }
        return NativeProfileAddress.preview(for: personal.name, business: business)
    }

    private var personalFields: some View {
        VStack(alignment: .leading, spacing: 16) {
            if temporalLayout.compact { personalTitle }
            VStack(alignment: .leading, spacing: 8) {
                let title = business ? "Название бизнеса" : "Имя"
                Text(title).font(RollappStyle.font(16, weight: 600))
                TextField(business ? "" : "Имя Фамилия", text: fields.name)
                    .font(RollappStyle.font(18))
                    .textInputAutocapitalization(.words)
                    .padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    .accessibilityLabel(title)
                    .accessibilityIdentifier("native-profile-name")
                    .disabled(busy)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Адрес профиля").font(RollappStyle.font(16, weight: 600))
                HStack(spacing: 0) {
                    Text("роллапп.рф/").foregroundStyle(RollappStyle.muted)
                    Text(address ?? "—")
                        .lineLimit(1)
                        .textSelection(.enabled)
                }
                .font(RollappStyle.font(18))
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Адрес профиля")
                .accessibilityValue(address.map { "роллапп.рф/" + $0 } ?? "Недоступен")
                .accessibilityIdentifier("native-profile-address")
                Text("Создаётся из имени. Прежние ссылки продолжат работать.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            VStack(alignment: .leading, spacing: 8) {
                let title = business ? "Описание бизнеса" : "О себе"
                Text(title).font(RollappStyle.font(16, weight: 600))
                ZStack(alignment: .topLeading) {
                    TextEditor(text: fields.bio)
                        .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                        .padding(10).frame(minHeight: 132)
                        .accessibilityLabel(title)
                        .accessibilityIdentifier("native-profile-bio")
                        .disabled(busy)
                    if !business, personal.bio.isEmpty {
                        Text("Что вам нравится?")
                            .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                            .padding(.horizontal, 15).padding(.top, 18)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    }
                }
                .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("День рождения").font(RollappStyle.font(16, weight: 600))
                NativePlanningDateField(label: "День рождения", identifier: "native-profile-birthday",
                                        value: fields.birthday, maximum: PlanningDateKey.string(Date()),
                                        clearable: true, disabled: busy)
            }

            if let current = currentAccount, current.accountType == "personal" {
                if let number = NativeMemberNumberReceipt.validated(current.memberNumber) {
                    NativeMemberNumberBoard(number: number)
                } else {
                    memberNumberEntry()
                }
            }
        }
    }

    private var personalTitle: some View {
        Text(page.title).font(RollappStyle.font(temporalLayout.compact ? 24 : 18, weight: 600))
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("native-profile-personal-title")
    }

    private var personalHeader: some View {
        HStack(spacing: RollappStyle.gap) {
            backButton
            personalTitle
            Spacer(minLength: 0)
        }
        .padding([.horizontal, .top], 16)
    }

    private var personalFooter: some View {
        HStack(spacing: RollappStyle.gap) {
            if temporalLayout.compact { backButton }
            Button("Сохранить") { Task { await save() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || currentAccount == nil || personal == initial || !valid)
                .accessibilityIdentifier("native-profile-save")
            if let signOut {
                Button(action: signOut) {
                    RollappControl(symbol: "rectangle.portrait.and.arrow.right", destructive: true)
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel("Выйти на этом устройстве")
            }
        }
        .padding(16)
    }

    private var backButton: some View {
        Button { dismiss() } label: { RollappControl(symbol: "arrow.left", glass: true) }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityLabel("Назад")
            .accessibilityIdentifier("native-profile-back")
            .keyboardShortcut(.cancelAction)
    }

    private func memberNumberEntry() -> some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text("Номер участника").font(RollappStyle.font(24, weight: 600))
                .accessibilityAddTraits(.isHeader)
            Text("Ваш номер ещё не выбран.").font(RollappStyle.font(18))
            if personal != initial {
                Text("Сохраните или отмените изменения профиля перед выбором номера.")
                    .font(RollappStyle.font(18))
            } else {
                Button("Получить номер") { memberNumberPresented = true }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(busy)
                    .accessibilityIdentifier("native-member-number-entry")
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: .rect(cornerRadius: 14))
    }

    private func finishMemberNumber() {
        guard returningFromMemberNumber else { return }
        returningFromMemberNumber = false
        if let didFinishMemberNumber { didFinishMemberNumber() }
        else { dismiss() }
    }

    private var valid: Bool {
        if personal.name != initial.name, !(2...80).contains(personal.name.trimmed.utf16.count) { return false }
        if personal.bio != initial.bio, personal.bio.trimmed.utf16.count > 300 { return false }
        if personal.birthday != initial.birthday, !personal.birthday.isEmpty {
            return PlanningDateKey.date(personal.birthday) != nil && personal.birthday <= PlanningDateKey.string(Date())
        }
        return true
    }

    private func save() async {
        guard !busy, currentAccount != nil else { return }
        let payload: [String: Any]
        switch page {
        case .personal:
            guard personal != initial, valid else { return }
            payload = personal.patch(from: initial)
        case .spheres:
            payload = [
                "enabledSpheres": ["wishlist"] + optionalSpheres.map(\.0).filter(enabledSpheres.contains),
                "enabledPlanningSections": planningSections.map(\.0).filter(enabledPlanningSections.contains),
            ]
        case .planning:
            payload = ["enabledPlanningSections": planningSections.map(\.0).filter(enabledPlanningSections.contains)]
        }
        savingPersonal = page == .personal
        defer { savingPersonal = false }
        do {
            _ = try await store.updateNativeProfile(payload, accountID: account.id)
            if page == .personal {
                personalDraft = nil
                AccessibilityNotification.Announcement("Профиль обновлён").post()
                if let didSavePersonal { didSavePersonal() }
                else { dismiss() }
            } else {
                saved = true
            }
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }
}


private struct ProfilePreferenceSwitchStyle: ToggleStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        Button {
            configuration.isOn.toggle()
        } label: {
            HStack(spacing: RollappStyle.gap) {
                configuration.label
                Spacer(minLength: 0)
                Capsule()
                    .fill(configuration.isOn
                          ? (isEnabled ? RollappStyle.primary : RollappStyle.muted)
                          : RollappStyle.secondary)
                    .overlay(Capsule().strokeBorder(RollappStyle.border))
                    .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                        Circle()
                            .fill(configuration.isOn ? RollappStyle.card : RollappStyle.foreground)
                            .frame(width: 18, height: 18)
                            .padding(3)
                    }
                    .frame(width: 42, height: 24)
            }
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }
                .toggleStyle(.switch)
        }
    }
}
