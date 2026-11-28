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

private enum NativeDocumentKind: Equatable {
    case markdown, fourQuestions, structured
}

private enum NativeFieldKind {
    case text, multiline, date, time, number, toggle, stringList
    case choice([(String, String)])
    case nullableText
}

private struct NativeField {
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

private struct NativeCollectionConfiguration {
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
                    .init("title", "Название", required: true), .init("provider", "Провайдер"),
                    .init("status", "Статус", .choice([("planned", "Запланирован"), ("in_progress", "В процессе"), ("completed", "Завершён")]), initial: "planned"),
                    .init("logoUrl", "Логотип"), .init("url", "Ссылка"),
                    .init("description", "Описание", .multiline), .init("startedOn", "Дата начала", .date),
                    .init("completedOn", "Дата завершения", .date), .init("listId", "ID списка"),
                ], allowsDelete: false)
        case "/api/education/conferences":
            return .init(collection: "conferences", singular: "конференцию", titleKey: "title",
                subtitleKeys: ["startsOn", "role", "status"], fields: [
                    .init("title", "Название", required: true), .init("logoUrl", "Логотип"),
                    .init("status", "Статус", .choice([("planned", "Запланирована"), ("registered", "Регистрация"), ("attended", "Посещена")]), initial: "planned"),
                    .init("role", "Роль", .choice([("attendee", "Участник"), ("speaker", "Спикер"), ("organizer", "Организатор")]), initial: "attendee"),
                    .init("format", "Формат", .choice([("offline", "Офлайн"), ("online", "Онлайн"), ("hybrid", "Гибрид")]), initial: "offline"),
                    .init("location", "Место"), .init("url", "Ссылка"),
                    .init("description", "Описание", .multiline), .init("startsOn", "Начало", .date),
                    .init("endsOn", "Завершение", .date), .init("listId", "ID списка"),
                ], allowsDelete: false)
        case "/api/education/coaching-sessions":
            return .init(collection: "sessions", singular: "сессию", titleKey: "title",
                subtitleKeys: ["coach", "sessionOn", "status"], fields: [
                    .init("title", "Название", required: true), .init("coach", "Коуч"),
                    .init("status", "Статус", .choice([("scheduled", "Запланирована"), ("completed", "Завершена"), ("cancelled", "Отменена")]), initial: "scheduled"),
                    .init("format", "Формат", .choice([("online", "Онлайн"), ("offline", "Офлайн")]), initial: "online"),
                    .init("location", "Место"), .init("url", "Ссылка"),
                    .init("description", "Описание", .multiline), .init("sessionOn", "Дата", .date),
                    .init("sessionTime", "Время", .time), .init("durationMinutes", "Длительность, минут", .number),
                    .init("listId", "ID списка"),
                ], allowsDelete: false)
        case "/api/health/workouts":
            return .init(collection: "workouts", singular: "тренировку", titleKey: "title",
                subtitleKeys: ["workoutOn", "workoutType", "status"], fields: [
                    .init("title", "Название", required: true),
                    .init("workoutType", "Тип", .choice([("strength", "Силовая"), ("running", "Бег"), ("walking", "Ходьба"), ("cycling", "Велосипед"), ("swimming", "Плавание"), ("mobility", "Мобильность"), ("team_sport", "Командный спорт"), ("other", "Другое")]), initial: "strength"),
                    .init("status", "Статус", .choice([("planned", "Запланирована"), ("completed", "Завершена"), ("skipped", "Пропущена")]), initial: "planned"),
                    .init("workoutOn", "Дата", .date, required: true), .init("startTime", "Время", .time),
                    .init("durationMinutes", "Длительность, минут", .number),
                    .init("intensity", "Интенсивность", .choice([("light", "Лёгкая"), ("moderate", "Средняя"), ("high", "Высокая")]), initial: "moderate"),
                    .init("distanceKm", "Дистанция, км", .number), .init("calories", "Калории", .number),
                    .init("notes", "Заметки", .multiline), .init("listId", "ID списка"),
                ], allowsDelete: true)
        case "/api/health/medications":
            return .init(collection: "medications", singular: "препарат", titleKey: "name",
                subtitleKeys: ["dosage", "frequency", "status"], fields: [
                    .init("name", "Название", required: true), .init("groupId", "Группа", .nullableText),
                    .init("medicationForm", "Форма", .choice([("tablet", "Таблетки"), ("capsule", "Капсулы"), ("solution", "Раствор"), ("drops", "Капли"), ("spray", "Спрей"), ("injection", "Инъекция"), ("cream", "Крем"), ("other", "Другое")]), initial: "tablet"),
                    .init("status", "Статус", .choice([("active", "Принимаю"), ("planned", "Запланирован"), ("paused", "Пауза"), ("completed", "Завершён")]), initial: "active"),
                    .init("dosage", "Дозировка"),
                    .init("frequency", "Частота", .choice([("once_daily", "Раз в день"), ("twice_daily", "Два раза в день"), ("three_times_daily", "Три раза в день"), ("weekly", "Раз в неделю"), ("as_needed", "По необходимости"), ("custom", "Своя схема")]), initial: "once_daily"),
                    .init("scheduleTimes", "Время приёма через запятую", .stringList, initial: "09:00"),
                    .init("purpose", "Назначение"), .init("prescriber", "Врач"),
                    .init("instructions", "Инструкция", .multiline), .init("startOn", "Начало", .date),
                    .init("endOn", "Завершение", .date), .init("notes", "Заметки", .multiline),
                    .init("imageUrl", "Изображение"),
                ], allowsDelete: false)
        case "/api/health/trackers/sleep":
            return .init(collection: "entries", singular: "запись сна", titleKey: "date",
                subtitleKeys: ["bedtime", "wakeTime", "quality"], fields: [
                    .init("date", "Дата", .date, required: true), .init("bedtime", "Засыпание", .time, required: true),
                    .init("wakeTime", "Пробуждение", .time, required: true),
                    .init("quality", "Качество", .choice([("1", "Очень плохо"), ("2", "Плохо"), ("3", "Нормально"), ("4", "Хорошо"), ("5", "Отлично")]), initial: "3"),
                    .init("notes", "Заметки", .multiline),
                ], allowsDelete: true)
        case "/api/health/trackers/nutrition":
            return .init(collection: "entries", singular: "приём пищи", titleKey: "title",
                subtitleKeys: ["date", "time", "mealType"], fields: [
                    .init("completed", "Завершён", .toggle, initial: true),
                    .init("date", "Дата", .date, required: true), .init("time", "Время", .time, required: true),
                    .init("mealType", "Тип", .choice([("breakfast", "Завтрак"), ("lunch", "Обед"), ("dinner", "Ужин"), ("snack", "Перекус")]), initial: "breakfast"),
                    .init("title", "Название", required: true), .init("calories", "Калории", .number),
                    .init("protein", "Белки", .number), .init("fat", "Жиры", .number),
                    .init("carbs", "Углеводы", .number), .init("notes", "Заметки", .multiline),
                ], allowsDelete: true)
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

private enum NativeSphere: String {
    case identity = "Идентичность"
    case health = "Здоровье"
    case education = "Образование"
    case career = "Карьера"

    var symbol: String {
        switch self {
        case .identity: "touchid"
        case .health: "heart.text.square"
        case .education: "graduationcap"
        case .career: "briefcase"
        }
    }

    var sections: [NativeSphereSection] {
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
                .init("development", "ИПР", "Навыки, действия и контрольные точки.", symbol: "target", endpoint: "/api/career/content/development", document: .markdown),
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
        if let sphere = NativeSphere(rawValue: page.title) {
            NativeSphereScreen(sphere: sphere)
        } else if let space = page.catalogSpace {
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
        } else if let configuration = NativeCollectionConfiguration.resolve(page.endpoint) {
            NativeEditableCollectionScreen(page: page, configuration: configuration)
        } else {
            nativeCollection
        }
    }

    private var nativeCollection: some View {
        NavigationStack {
            Group {
                switch state {
                case .loading:
                    ProgressView("Загружаем данные…")
                case let .failed(message):
                    ContentUnavailableView {
                        Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(message)
                    } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                case let .ready(entries):
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(page.title).font(RollappStyle.font(30, weight: 760))
                                Text(page.intro).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                            }
                            .padding(.bottom, 8)
                            if entries.isEmpty {
                                ContentUnavailableView("Здесь пока ничего нет", systemImage: page.symbol)
                                    .frame(maxWidth: .infinity).padding(.vertical, 48)
                            } else {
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
                        .frame(maxWidth: 720, alignment: .leading)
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
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .task(id: page.id) { await load() }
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
            let title = string(row, keys: ["title", "name", "itemTitle", "brand", "username", "laboratory"]) ?? "Запись \(index + 1)"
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

private struct NativeSphereScreen: View {
    @Environment(\.dismiss) private var dismiss
    let sphere: NativeSphere

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 12) {
                    ForEach(sphere.sections) { section in
                        NavigationLink {
                            if section.id == "values" {
                                NativeIdentitySelectionScreen(title: section.title, endpoint: section.endpoint,
                                                              catalog: NativeIdentityCatalog.values,
                                                              descriptionRequired: true)
                            } else if section.id == "character" {
                                NativeIdentitySelectionScreen(title: section.title, endpoint: section.endpoint,
                                                              catalog: NativeIdentityCatalog.character,
                                                              descriptionRequired: false)
                            } else if section.id == "cv" {
                                NativeCareerCVScreen(endpoint: section.endpoint)
                            } else if section.id == "performance" {
                                NativeCareerPerformanceScreen(endpoint: section.endpoint)
                            } else if let document = section.document {
                                NativeDocumentScreen(title: section.title, endpoint: section.endpoint, kind: document)
                            } else {
                                NativeModuleScreen(page: .init(title: section.title, symbol: section.symbol,
                                    endpoint: section.endpoint, collection: section.collection,
                                    intro: section.description))
                            }
                        } label: {
                            HStack(alignment: .top, spacing: 16) {
                                Image(systemName: section.symbol)
                                    .font(.system(size: 20))
                                    .frame(width: 48, height: 48)
                                    .background(RollappStyle.secondary, in: Circle())
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(section.title).font(RollappStyle.font(20, weight: 600))
                                    Text(section.description).font(RollappStyle.font(16))
                                        .foregroundStyle(RollappStyle.muted).multilineTextAlignment(.leading)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Image(systemName: "chevron.right").foregroundStyle(RollappStyle.muted)
                                    .frame(minHeight: 48)
                            }
                            .padding(16)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
                            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .frame(maxWidth: 720)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(sphere.rawValue)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

private struct NativeEditableRecord: Identifiable {
    let id = UUID()
    let recordID: String?
    let values: [String: Any]
}

private enum NativeEditableCollectionState {
    case loading, ready([NativeEditableRecord]), failed(String)
}

private struct NativeEditableCollectionScreen: View {
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage
    let configuration: NativeCollectionConfiguration
    @State private var state = NativeEditableCollectionState.loading
    @State private var editor: NativeEditableRecord?
    @State private var error: String?

    var body: some View {
        Group {
            switch state {
            case .loading:
                ProgressView("Загружаем данные…")
            case let .failed(message):
                ContentUnavailableView {
                    Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case let .ready(records):
                ScrollView {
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
            ToolbarItem(placement: .primaryAction) {
                Button("Добавить", systemImage: "plus") {
                    editor = .init(recordID: nil, values: [:])
                }
                .disabled(store.isSaving || store.isRefreshing)
            }
        }
        .sheet(item: $editor) { route in
            NativeRecordForm(page: page, configuration: configuration, route: route) {
                editor = nil
                Task { await load() }
            }
        }
        .task(id: page.id) { await load() }
        .rollappError($error)
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: page.endpoint)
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

private struct NativeRecordForm: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage
    let configuration: NativeCollectionConfiguration
    let route: NativeEditableRecord
    let saved: () -> Void

    @State private var values: [String: String]
    @State private var toggles: [String: Bool]
    @State private var error: String?
    @State private var confirmDelete = false

    init(page: NativeModulePage, configuration: NativeCollectionConfiguration,
         route: NativeEditableRecord, saved: @escaping () -> Void) {
        self.page = page
        self.configuration = configuration
        self.route = route
        self.saved = saved
        var strings = [String: String]()
        var booleans = [String: Bool]()
        let date = Date().formatted(.iso8601.year().month().day())
        let time = Date().formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
        for field in configuration.fields {
            let source = route.values[field.key] ?? field.initial
            switch field.kind {
            case .toggle:
                booleans[field.key] = (source as? Bool) ?? (source as? NSNumber)?.boolValue ?? false
            case .stringList:
                strings[field.key] = (source as? [String])?.joined(separator: ", ") ?? Self.string(source)
            case .date where field.required && Self.string(source).isEmpty:
                strings[field.key] = date
            case .time where field.required && Self.string(source).isEmpty:
                strings[field.key] = time
            default:
                strings[field.key] = Self.string(source)
            }
        }
        _values = State(initialValue: strings)
        _toggles = State(initialValue: booleans)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(configuration.fields, id: \.key) { field in
                        fieldView(field)
                    }
                }
                .frame(maxWidth: 720)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(route.recordID == nil ? "Добавить \(configuration.singular)" : "Изменить")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") { Task { await save() } }
                        .disabled(!valid || store.isSaving || store.isRefreshing)
                }
                if route.recordID != nil, configuration.allowsDelete {
                    ToolbarItem(placement: .bottomBar) {
                        Button("Удалить", systemImage: "trash", role: .destructive) { confirmDelete = true }
                            .disabled(store.isSaving || store.isRefreshing)
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
        .alert("Удалить запись?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive) { Task { await remove() } }
        }
        .rollappError($error)
    }

    @ViewBuilder
    private func fieldView(_ field: NativeField) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            switch field.kind {
            case .toggle:
                Toggle(field.label, isOn: Binding(
                    get: { toggles[field.key] ?? false },
                    set: { toggles[field.key] = $0 }
                ))
                .font(RollappStyle.font(18, weight: 500)).frame(minHeight: 48)
            case let .choice(options):
                Text(field.label).font(RollappStyle.font(16, weight: 600))
                Picker(field.label, selection: binding(field.key)) {
                    ForEach(options, id: \.0) { value, label in Text(label).tag(value) }
                }
                .pickerStyle(.menu)
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .padding(.horizontal, 12)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            case .multiline:
                Text(field.label).font(RollappStyle.font(16, weight: 600))
                TextEditor(text: binding(field.key))
                    .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                    .padding(10).frame(minHeight: 132)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            case .date:
                nativeDateField(field, components: .date, format: "yyyy-MM-dd", emptyLabel: "Выбрать дату")
            case .time:
                nativeDateField(field, components: .hourAndMinute, format: "HH:mm", emptyLabel: "Выбрать время")
            default:
                Text(field.label).font(RollappStyle.font(16, weight: 600))
                TextField(placeholder(field), text: binding(field.key))
                    .font(RollappStyle.font(18)).textInputAutocapitalization(capitalization(field))
                    .keyboardType(keyboard(field))
                    .padding(.horizontal, 14).frame(minHeight: 48)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            }
        }
    }

    @ViewBuilder
    private func nativeDateField(_ field: NativeField, components: DatePickerComponents,
                                 format: String, emptyLabel: String) -> some View {
        Text(field.label).font(RollappStyle.font(16, weight: 600))
        if (values[field.key] ?? "").isEmpty && !field.required {
            Button(emptyLabel, systemImage: components == .date ? "calendar" : "clock") {
                values[field.key] = Self.formatDate(Date(), format: format)
            }
            .buttonStyle(.bordered).frame(minHeight: 48)
        } else {
            HStack(spacing: 8) {
                DatePicker(field.label, selection: Binding(
                    get: { Self.parseDate(values[field.key], format: format) ?? Date() },
                    set: { values[field.key] = Self.formatDate($0, format: format) }
                ), displayedComponents: components)
                .labelsHidden().frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                if !field.required {
                    Button("Очистить", systemImage: "xmark") { values[field.key] = "" }
                        .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                }
            }
        }
    }

    private var valid: Bool {
        configuration.fields.allSatisfy { !$0.required || !(values[$0.key] ?? "").trimmed.isEmpty }
    }

    private func binding(_ key: String) -> Binding<String> {
        .init(get: { values[key] ?? "" }, set: { values[key] = $0 })
    }

    private func placeholder(_ field: NativeField) -> String {
        switch field.kind {
        case .date: "ГГГГ-ММ-ДД"
        case .time: "ЧЧ:ММ"
        case .stringList: "09:00, 18:00"
        default: field.required ? "Обязательное поле" : ""
        }
    }

    private func keyboard(_ field: NativeField) -> UIKeyboardType {
        switch field.kind {
        case .number: .decimalPad
        case .time, .date, .stringList: .numbersAndPunctuation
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
            case .stringList:
                object[field.key] = (values[field.key] ?? "").split(separator: ",")
                    .map { String($0).trimmed }.filter { !$0.isEmpty }
            case .nullableText:
                object[field.key] = (values[field.key] ?? "").trimmed.nonempty ?? NSNull()
            default:
                object[field.key] = (values[field.key] ?? "").trimmed
            }
        }
        if configuration.collection == "contacts" {
            object["avatarUrl"] = Self.string(route.values["avatarSourceUrl"] ?? route.values["avatarUrl"])
            object["links"] = route.values["links"] as? [[String: Any]] ?? []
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
        do {
            let path = try recordPath()
            _ = try await store.nativeJSON(path: path, method: route.recordID == nil ? "POST" : "PATCH",
                                           object: payload())
            saved()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove() async {
        do {
            _ = try await store.nativeJSON(path: try recordPath(), method: "DELETE", object: nil)
            saved()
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

private struct NativeQuestion: Identifiable {
    let id: Int
    let title: String
    var answer: String
}

private struct NativeStructuredLine: Identifiable {
    let id = UUID()
    let title: String
    let value: String?
    let level: Int
}

struct NativeProfileSettingsScreen: View {
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount

    @State private var name: String
    @State private var username: String
    @State private var bio: String
    @State private var birthday: String
    @State private var enabledSpheres: Set<String>
    @State private var avatarURL: String?
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var imageUploading = false
    @State private var error: String?
    @State private var saved = false

    private let optionalSpheres: [(String, String, String)] = [
        ("identity", "Идентичность", "touchid"),
        ("health", "Здоровье", "heart.text.square"),
        ("education", "Образование", "graduationcap"),
        ("career", "Карьера", "briefcase"),
    ]

    init(account: RollappAccount) {
        self.account = account
        _name = State(initialValue: account.name)
        _username = State(initialValue: account.username)
        _bio = State(initialValue: account.bio ?? "")
        _birthday = State(initialValue: account.birthday.map { String($0.prefix(10)) } ?? "")
        _enabledSpheres = State(initialValue: Set(account.enabledSpheres ?? ["wishlist", "identity", "health", "education", "career"]))
        _avatarURL = State(initialValue: account.avatarUrl)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(spacing: 12) {
                    NativeProfileAvatar(name: name, imageURL: avatarURL)
                    PhotosPicker(selection: $selectedPhoto, matching: .images) {
                        Label(imageUploading ? "Загружаем фото…" : "Изменить фотографию",
                              systemImage: "photo.badge.plus")
                            .frame(minHeight: 48)
                    }
                    .buttonStyle(.bordered)
                    .disabled(imageUploading || store.isSaving || store.isRefreshing)
                }
                .frame(maxWidth: .infinity)

                section("Персональная информация") {
                    nativeField("Имя", text: $name, capitalization: .words)
                    nativeField("Адрес профиля", text: $username, capitalization: .never)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    VStack(alignment: .leading, spacing: 8) {
                        Text("О себе").font(RollappStyle.font(16, weight: 600))
                        TextEditor(text: $bio)
                            .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                            .padding(10).frame(minHeight: 132)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    }
                    nativeField("Дата рождения", text: $birthday, capitalization: .never,
                                prompt: "ГГГГ-ММ-ДД", keyboard: .numbersAndPunctuation)
                }

                if account.accountType != "business" {
                    section("Сферы") {
                        HStack(spacing: 12) {
                            Image(systemName: "gift").frame(width: 28)
                            Text("Вишлист").font(RollappStyle.font(18, weight: 500))
                            Spacer()
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(RollappStyle.foreground)
                        }
                        .frame(minHeight: 48)
                        ForEach(optionalSpheres, id: \.0) { id, title, symbol in
                            Toggle(isOn: Binding(
                                get: { enabledSpheres.contains(id) },
                                set: { enabled in
                                    if enabled { enabledSpheres.insert(id) } else { enabledSpheres.remove(id) }
                                }
                            )) {
                                Label(title, systemImage: symbol).font(RollappStyle.font(18, weight: 500))
                            }
                            .frame(minHeight: 48)
                        }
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
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Настройки профиля")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Сохранить") { Task { await save() } }
                    .disabled(!valid || store.isSaving || store.isRefreshing)
            }
        }
        .onChange(of: selectedPhoto) { _, item in
            guard let item else { return }
            Task { await upload(item) }
        }
        .rollappError($error)
    }

    @ViewBuilder
    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(title).font(RollappStyle.font(24, weight: 650))
            content()
        }
    }

    private func nativeField(_ label: String, text: Binding<String>,
                             capitalization: TextInputAutocapitalization?, prompt: String = "",
                             keyboard: UIKeyboardType = .default) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            TextField(prompt, text: text)
                .font(RollappStyle.font(18)).textInputAutocapitalization(capitalization).keyboardType(keyboard)
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    private var valid: Bool {
        name.trimmed.count >= 2
            && username.range(of: #"^[a-z0-9-]{3,32}$"#, options: .regularExpression) != nil
            && bio.count <= 300
            && (birthday.trimmed.isEmpty || birthday.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil)
    }

    private func save() async {
        var payload: [String: Any] = [
            "name": name.trimmed,
            "username": username.trimmed.lowercased(),
            "bio": bio.trimmed,
        ]
        payload["birthday"] = birthday.trimmed.isEmpty ? NSNull() : birthday.trimmed
        if account.accountType != "business" {
            payload["enabledSpheres"] = ["wishlist"] + optionalSpheres.map(\.0).filter(enabledSpheres.contains)
        }
        do {
            _ = try await store.nativeJSON(path: "/api/me", method: "PATCH", object: payload)
            await store.refresh()
            saved = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func upload(_ item: PhotosPickerItem) async {
        imageUploading = true
        defer { imageUploading = false; selectedPhoto = nil }
        do {
            guard let data = try await item.loadTransferable(type: Data.self),
                  let source = UIImage(data: data),
                  let encoded = Self.profileJPEG(source) else {
                throw RollappAPIError.response(400, "Не удалось прочитать выбранное изображение.")
            }
            let upload = try await store.uploadImage(encoded)
            do {
                _ = try await store.nativeJSON(path: "/api/me", method: "PATCH",
                                               object: ["avatarUrl": upload.imageUrl])
            } catch {
                _ = try? await store.nativeJSON(path: "/api/uploads/images/\(upload.id)", method: "DELETE", object: nil)
                throw error
            }
            avatarURL = upload.imageUrl
            await store.refresh()
        } catch {
            self.error = error.localizedDescription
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
}

private struct NativeProfileAvatar: View {
    let name: String
    let imageURL: String?

    var body: some View {
        ZStack {
            Circle().fill(RollappStyle.secondary)
            if let url = RollappURL.link(imageURL) {
                NativeRemoteImage(url: url) { initials }
            } else { initials }
        }
        .frame(width: 112, height: 112).clipShape(Circle())
        .overlay(Circle().strokeBorder(RollappStyle.border))
        .accessibilityLabel("Фотография профиля: \(name)")
    }

    private var initials: some View {
        Text(name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
            .font(RollappStyle.font(30, weight: 700))
    }
}

private enum NativeDocumentState {
    case loading, ready, failed(String)
}

private struct NativeDocumentScreen: View {
    @EnvironmentObject private var store: RollappStore
    let title: String
    let endpoint: String
    let kind: NativeDocumentKind

    @State private var state = NativeDocumentState.loading
    @State private var text = ""
    @State private var questions: [NativeQuestion] = []
    @State private var structured: [NativeStructuredLine] = []
    @State private var editableText = false
    @State private var error: String?

    private let questionTitles = ["Каков этот мир?", "Кто я?", "Каково моё место?", "Чего я хочу?"]

    var body: some View {
        Group {
            switch state {
            case .loading:
                ProgressView("Загружаем документ…")
            case let .failed(message):
                ContentUnavailableView {
                    Label("Документ недоступен", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case .ready:
                document
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if editableText || kind == .fourQuestions {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") { Task { await save() } }
                        .disabled(store.isSaving || store.isRefreshing)
                }
            }
        }
        .task(id: endpoint) { await load() }
        .rollappError($error)
    }

    @ViewBuilder
    private var document: some View {
        if kind == .fourQuestions {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 24) {
                    ForEach($questions) { $question in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(question.title).font(RollappStyle.font(24, weight: 650))
                            TextEditor(text: $question.answer)
                                .font(RollappStyle.font(18))
                                .scrollContentBackground(.hidden)
                                .padding(12)
                                .frame(minHeight: 180)
                                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                                .accessibilityLabel("Ответ на вопрос: \(question.title)")
                        }
                    }
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
        } else if editableText {
            TextEditor(text: $text)
                .font(RollappStyle.font(18))
                .lineSpacing(6)
                .scrollContentBackground(.hidden)
                .padding(16)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(title)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if structured.isEmpty {
                        ContentUnavailableView("Здесь пока ничего нет", systemImage: "doc.text")
                            .frame(maxWidth: .infinity).padding(.vertical, 48)
                    } else {
                        ForEach(structured) { line in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(line.title).font(RollappStyle.font(line.level == 0 ? 20 : 16,
                                                                      weight: line.level == 0 ? 600 : 500))
                                if let value = line.value?.nonempty {
                                    Text(value).font(RollappStyle.font(18)).lineSpacing(5)
                                        .foregroundStyle(line.level == 0 ? RollappStyle.foreground : RollappStyle.muted)
                                        .textSelection(.enabled)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(16)
                            .padding(.leading, CGFloat(line.level) * 8)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                        }
                    }
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: endpoint)
            try Task.checkCancellation()
            guard let response = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            let content = response["content"]
            switch kind {
            case .markdown:
                text = content as? String ?? ""
                editableText = true
            case .fourQuestions:
                let source = (content as? [String: Any])?["questions"] as? [[String: Any]] ?? []
                questions = questionTitles.enumerated().map { index, title in
                    let paragraphs = source.indices.contains(index) ? source[index]["paragraphs"] as? [String] ?? [] : []
                    return NativeQuestion(id: index, title: title, answer: paragraphs.joined(separator: "\n\n"))
                }
            case .structured:
                if let markdown = content as? String {
                    text = markdown
                    editableText = true
                } else {
                    structured = Self.lines(content)
                    editableText = false
                }
            }
            state = .ready
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private func save() async {
        do {
            let content: Any
            if kind == .fourQuestions {
                content = ["questions": questions.map { question in
                    ["title": question.title,
                     "paragraphs": question.answer.components(separatedBy: "\n\n")
                        .map(\.trimmed).filter { !$0.isEmpty }] as [String: Any]
                }]
            } else {
                content = text
            }
            _ = try await store.nativeJSON(path: endpoint, method: "PATCH", object: ["content": content])
        } catch {
            self.error = error.localizedDescription
        }
    }

    private static func lines(_ value: Any?, level: Int = 0, label: String? = nil) -> [NativeStructuredLine] {
        guard let value, !(value is NSNull) else { return [] }
        if let dictionary = value as? [String: Any] {
            return dictionary.keys.sorted().flatMap { key in
                lines(dictionary[key], level: level, label: humanize(key))
            }
        }
        if let array = value as? [Any] {
            if array.allSatisfy({ $0 is String }) {
                let joined = array.compactMap { $0 as? String }.joined(separator: " · ")
                return [.init(title: label ?? "Значения", value: joined, level: level)]
            }
            return array.enumerated().flatMap { index, item in
                let itemTitle = (item as? [String: Any]).flatMap {
                    ($0["title"] as? String)?.nonempty ?? ($0["name"] as? String)?.nonempty ?? ($0["label"] as? String)?.nonempty
                } ?? "Запись \(index + 1)"
                return [.init(title: itemTitle, value: nil, level: level)]
                    + lines(item, level: level + 1)
            }
        }
        let rendered: String
        if let string = value as? String { rendered = string }
        else if let boolean = value as? Bool { rendered = boolean ? "Да" : "Нет" }
        else { rendered = String(describing: value) }
        guard !rendered.trimmed.isEmpty else { return [] }
        return [.init(title: label ?? "Значение", value: rendered, level: level)]
    }

    private static func humanize(_ key: String) -> String {
        let spaced = key.replacingOccurrences(of: "([a-zа-я0-9])([A-ZА-Я])", with: "$1 $2",
                                               options: .regularExpression)
            .replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }
}
