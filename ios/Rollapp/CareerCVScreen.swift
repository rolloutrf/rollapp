import SwiftUI
import UIKit

enum NativeCVEditorKind: String, CaseIterable, Identifiable {
    case experience, education, profile, about

    var id: Self { self }

    var addTitle: String {
        switch self {
        case .experience: "Добавить место работы"
        case .education: "Добавить образование"
        case .profile: "Добавить сведения о себе"
        case .about: "Добавить навыки"
        }
    }

    func title(editing: Bool) -> String {
        switch self {
        case .profile: "Основная информация"
        case .about: "Навыки и о себе"
        case .experience: editing ? "Редактировать место работы" : addTitle
        case .education: editing ? "Редактировать образование" : addTitle
        }
    }
}

private struct RollappCVAddActionKey: EnvironmentKey {
    static let defaultValue: Binding<NativeCVEditorKind?>? = nil
}

extension EnvironmentValues {
    var rollappCVAddAction: Binding<NativeCVEditorKind?>? {
        get { self[RollappCVAddActionKey.self] }
        set { self[RollappCVAddActionKey.self] = newValue }
    }
}

struct RollappCVAddOptionsKey: PreferenceKey {
    static let defaultValue: [NativeCVEditorKind] = []

    static func reduce(value: inout [NativeCVEditorKind], nextValue: () -> [NativeCVEditorKind]) {
        let next = nextValue()
        if !next.isEmpty { value = next }
    }
}

private struct NativeCVProfile {
    static let employmentOptions = ["Полная занятость", "Частичная занятость", "Проектная работа", "Стажировка"]
    static let scheduleOptions = ["Полный день", "Гибкий график", "Удалённая работа", "Сменный график"]

    var desiredPosition = ""
    var specialization = ""
    var city = ""
    var salary = ""
    var employment = Self.employmentOptions[0]
    var schedule = Self.scheduleOptions[0]

    var hasDetails: Bool {
        [desiredPosition, specialization, city, salary].contains { !$0.isEmpty }
    }
}

private struct NativeCVExperience: Identifiable {
    let id: String
    var company = ""
    var position = ""
    var startDate = ""
    var endDate = ""
    var current = false
    var description = ""

    var payload: [String: Any] {
        ["id": id, "company": company, "position": position, "startDate": startDate, "endDate": endDate,
         "current": current, "description": description]
    }
}

private struct NativeCVEducation: Identifiable {
    let id: String
    var institution = ""
    var faculty = ""
    var specialization = ""
    var graduationYear = ""

    var payload: [String: String] {
        ["id": id, "institution": institution, "faculty": faculty, "specialization": specialization,
         "graduationYear": graduationYear]
    }
}

private struct NativeCV {
    var profile = NativeCVProfile()
    var about = ""
    var skills: [String] = []
    var experiences: [NativeCVExperience] = []
    var education: [NativeCVEducation] = []
    var legacyMarkdown = ""

    var hasStructuredContent: Bool {
        profile.hasDetails || !about.isEmpty || !skills.isEmpty || !experiences.isEmpty || !education.isEmpty
    }

    var isEmpty: Bool {
        !hasStructuredContent && legacyMarkdown.trimmed.isEmpty &&
            profile.employment == NativeCVProfile.employmentOptions[0] &&
            profile.schedule == NativeCVProfile.scheduleOptions[0]
    }

    var payload: [String: Any] {
        ["version": 1, "desiredPosition": profile.desiredPosition, "specialization": profile.specialization,
         "city": profile.city, "salary": profile.salary, "employment": profile.employment, "schedule": profile.schedule,
         "about": about, "skills": skills, "experiences": experiences.map(\.payload), "education": education.map(\.payload),
         "legacyMarkdown": legacyMarkdown]
    }

    init(data: Data, acceptsEmpty: Bool) throws {
        guard let response = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = response["content"] else { throw RollappAPIError.invalidResponse }
        if let source = value as? String {
            legacyMarkdown = source
        } else if let document = value as? [String: Any] {
            func text(_ key: String) -> String { document[key] as? String ?? "" }
            profile = .init(desiredPosition: text("desiredPosition"), specialization: text("specialization"),
                            city: text("city"), salary: text("salary"),
                            employment: text("employment").nonempty ?? NativeCVProfile.employmentOptions[0],
                            schedule: text("schedule").nonempty ?? NativeCVProfile.scheduleOptions[0])
            about = text("about")
            skills = (document["skills"] as? [String] ?? []).filter { !$0.trimmed.isEmpty }
            experiences = (document["experiences"] as? [[String: Any]] ?? []).enumerated().map { index, item in
                func text(_ key: String) -> String { item[key] as? String ?? "" }
                return .init(id: text("id").nonempty ?? "experience-\(index + 1)", company: text("company"),
                             position: text("position"), startDate: text("startDate"), endDate: text("endDate"),
                             current: item["current"] as? Bool == true, description: text("description"))
            }
            education = (document["education"] as? [[String: Any]] ?? []).enumerated().map { index, item in
                func text(_ key: String) -> String { item[key] as? String ?? "" }
                return .init(id: text("id").nonempty ?? "education-\(index + 1)", institution: text("institution"),
                             faculty: text("faculty"), specialization: text("specialization"), graduationYear: text("graduationYear"))
            }
            legacyMarkdown = text("legacyMarkdown")
        } else if !acceptsEmpty || !(value is NSNull) {
            throw RollappAPIError.invalidResponse
        }
    }
}

private struct NativeCVEdit: Identifiable {
    let id = UUID()
    let kind: NativeCVEditorKind
    var recordID: String?
}

struct NativeCareerCVScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappCVAddAction) private var addAction
    @EnvironmentObject private var store: RollappStore
    let endpoint: String

    private struct Source: Equatable {
        let viewer: String?
        let grant: NativeBusinessGrant?
        let endpoint: String
    }

    @State private var loadedSource: Source?
    @State private var document: NativeCV?
    @State private var loadError: String?
    @State private var revision = 0
    @State private var width: CGFloat = 0
    @State private var editor: NativeCVEdit?
    @State private var destination: NativeDocumentDestination?

    private var source: Source {
        let account = if case let .signedIn(value) = store.session { value.id } else { nil as String? }
        return .init(viewer: account, grant: grant, endpoint: endpoint)
    }

    private var currentDocument: NativeCV? { loadedSource == source ? document : nil }
    private var canEdit: Bool { source.viewer != nil && grant == nil && currentDocument != nil }
    private var compact: Bool { (scope?.width ?? width) <= 640 }
    private var editActionInset: CGFloat {
        guard let scope, canEdit else { return 0 }
        let pageInset = RollappStyle.inset(scope.width)
        let documentWidth = min(RollappStyle.collectionWidth, max(0, scope.width - 2 * pageInset))
        let documentEdge = (scope.width - documentWidth) / 2
        return max(0, RollappStyle.chromeInset(scope.width) + RollappStyle.control + RollappStyle.gap - documentEdge)
    }

    private var addOptions: [NativeCVEditorKind] {
        guard canEdit, let content = currentDocument else { return [] }
        return content.isEmpty ? NativeCVEditorKind.allCases : [.experience, .education]
    }

    var body: some View {
        let currentSource = source
        RollappScopeScroll {
            if let scope, canEdit, currentDocument?.isEmpty == false {
                RollappScopeActions(layout: scope) { editProfile }
            }
            VStack(alignment: .leading, spacing: 24) {
                if let content = currentDocument {
                    if content.isEmpty {
                        RollappEmptyState(symbol: "doc.text", title: "Резюме пока пусто",
                            message: grant == nil ? "Добавьте опыт работы, образование или навыки."
                                : "Здесь появится резюме владельца.")
                    } else {
                        resume(content)
                    }
                } else if loadedSource == currentSource, let loadError {
                    ContentUnavailableView {
                        Label("Не удалось загрузить сохранённое содержимое", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(loadError)
                    } actions: {
                        Button("Повторить") { revision += 1 }.buttonStyle(RollappPageActionStyle())
                    }
                } else {
                    ProgressView("Загружаем резюме…").frame(maxWidth: .infinity, minHeight: 120)
                }
            }
            .frame(maxWidth: RollappStyle.collectionWidth, alignment: .leading)
            .padding(.horizontal, RollappStyle.inset(scope?.width ?? width))
            .frame(maxWidth: .infinity)
            .padding(.bottom, compact ? 36 : 48)
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("CV")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && canEdit {
                ToolbarItemGroup(placement: .primaryAction) {
                    if currentDocument?.isEmpty == false { editProfile }
                    Menu {
                        ForEach(addOptions) { kind in Button(kind.addTitle) { open(kind) } }
                    } label: {
                        RollappControl(symbol: "plus", prominent: true, glass: true)
                    }
                    .accessibilityLabel("Добавить")
                }
            }
        }
        .preference(key: RollappCVAddOptionsKey.self, value: addAction == nil ? [] : addOptions)
        .onChange(of: addAction?.wrappedValue) { _, action in
            guard let action else { return }
            addAction?.wrappedValue = nil
            if addOptions.contains(action) { open(action) }
        }
        .onChange(of: currentSource) { _, _ in
            editor = nil
            destination = nil
        }
        .task(id: LoadRequest(source: currentSource, revision: revision)) { await load(currentSource) }
        .fullScreenCover(item: $editor) { route in
            if let content = currentDocument, canEdit {
                NativeCVEditor(route: route, content: content) { change in
                    try await commit(change, route: route, source: currentSource)
                }
            }
        }
        .modifier(NativeDocumentDestinationPresenter(destination: $destination, returnLabel: "Назад к CV"))
    }

    private struct LoadRequest: Equatable {
        let source: Source
        let revision: Int
    }

    private var editProfile: some View {
        Button("Редактировать") { open(.profile) }.accessibilityIdentifier("native-cv-edit-profile")
    }

    private func resume(_ content: NativeCV) -> some View {
        VStack(alignment: .leading, spacing: compact ? 40 : 56) {
            VStack(alignment: .leading, spacing: 18) {
                heading("Опыт работы")
                if content.experiences.isEmpty {
                    emptyText("Добавьте компании, должности, периоды работы и ключевые результаты.")
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(content.experiences.enumerated()), id: \.element.id) { index, item in
                            if index > 0 { Divider() }
                            entry(dateWidth: 140) {
                                experiencePeriod(item)
                            } copy: {
                                VStack(alignment: .leading, spacing: 4) {
                                    entryTitle(item.position)
                                    Text(item.company).font(RollappStyle.font(18, weight: 550))
                                    if !item.description.isEmpty {
                                        Text(item.description).font(RollappStyle.font(18)).lineSpacing(5).padding(.top, 6)
                                    }
                                }
                            } action: {
                                editIcon("Редактировать опыт в \(item.company)") { open(.experience, recordID: item.id) }
                            }
                            .padding(.vertical, 20)
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 18) {
                heading("Образование")
                if content.education.isEmpty {
                    emptyText("Добавьте учебное заведение, факультет и специальность.")
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(content.education.enumerated()), id: \.element.id) { index, item in
                            if index > 0 { Divider() }
                            entry(dateWidth: 72) {
                                Text(item.graduationYear.nonempty ?? "—")
                                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            } copy: {
                                VStack(alignment: .leading, spacing: 4) {
                                    entryTitle(item.institution)
                                    if !item.faculty.isEmpty { emptyText(item.faculty) }
                                    if !item.specialization.isEmpty { emptyText(item.specialization) }
                                }
                            } action: {
                                editIcon("Редактировать образование «\(item.institution)»") { open(.education, recordID: item.id) }
                            }
                            .padding(.vertical, 18)
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    heading("Навыки и о себе")
                    Spacer(minLength: RollappStyle.gap)
                    editIcon("Редактировать навыки и сведения о себе") { open(.about) }
                }
                .padding(.trailing, editActionInset)
                if !content.skills.isEmpty {
                    RollappFlowLayout {
                        ForEach(Array(content.skills.enumerated()), id: \.offset) { _, skill in
                            Text(skill).font(RollappStyle.font(13)).padding(.horizontal, 11).padding(.vertical, 5)
                                .frame(minHeight: 32).background(RollappStyle.secondary, in: Capsule())
                        }
                    }
                }
                if content.about.isEmpty {
                    emptyText("Расскажите о профессиональном фокусе и добавьте ключевые навыки.")
                } else {
                    Text(content.about).font(RollappStyle.font(18)).lineSpacing(5)
                }
            }
            if !content.legacyMarkdown.isEmpty {
                NativeCVLegacyDocument(source: content.legacyMarkdown, expanded: !content.hasStructuredContent) { address in
                    guard let route = NativeDocumentDestination(address) else { return nil }
                    return { destination = route }
                }
            }
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(compact ? 24 : 30, weight: 650)).accessibilityAddTraits(.isHeader)
    }

    private func entryTitle(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(20, weight: 650)).accessibilityAddTraits(.isHeader)
    }

    private func emptyText(_ text: String) -> some View {
        Text(text).font(RollappStyle.font(18)).lineSpacing(5).foregroundStyle(RollappStyle.muted)
    }

    @ViewBuilder private func editIcon(_ label: String, action: @escaping () -> Void) -> some View {
        if canEdit {
            Button(action: action) { RollappControl(symbol: "pencil") }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
        }
    }

    @ViewBuilder private func entry<DateLabel: View, Copy: View, Action: View>(
        dateWidth: CGFloat, @ViewBuilder date: () -> DateLabel,
        @ViewBuilder copy: () -> Copy, @ViewBuilder action: () -> Action
    ) -> some View {
        if compact {
            VStack(alignment: .leading, spacing: 14) {
                date()
                HStack(alignment: .top, spacing: 14) {
                    copy().frame(maxWidth: .infinity, alignment: .leading)
                    action()
                }
                .padding(.trailing, editActionInset)
            }
        } else {
            HStack(alignment: .top, spacing: 20) {
                date().frame(width: dateWidth, alignment: .leading)
                copy().frame(maxWidth: .infinity, alignment: .leading)
                action()
            }
            .padding(.trailing, editActionInset)
        }
    }

    private func experiencePeriod(_ item: NativeCVExperience) -> some View {
        let layout = compact ? AnyLayout(HStackLayout(spacing: 5)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 1))
        return layout {
            Text(NativeCVMonth.label(item.startDate))
            Text("—")
            Text(item.current ? "по настоящее время" : NativeCVMonth.label(item.endDate))
        }
        .font(RollappStyle.font(13))
        .foregroundStyle(RollappStyle.muted)
    }

    private func open(_ kind: NativeCVEditorKind, recordID: String? = nil) {
        guard canEdit, editor == nil else { return }
        editor = .init(kind: kind, recordID: recordID)
    }

    private func load(_ requested: Source) async {
        guard !Task.isCancelled, source == requested else { return }
        document = nil
        loadError = nil
        loadedSource = nil
        guard let viewer = requested.viewer else { return }
        do {
            let path = try requested.grant?.scopedPath(requested.endpoint) ?? requested.endpoint
            let data = try await store.nativeData(path: path, expectedAccountID: viewer)
            let parsed = try NativeCV(data: data, acceptsEmpty: true)
            guard !Task.isCancelled, source == requested else { return }
            document = parsed
            loadedSource = requested
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, source == requested else { return }
            loadError = error.localizedDescription
            loadedSource = requested
        }
    }

    private func commit(_ change: NativeCVChange, route: NativeCVEdit, source requested: Source) async throws {
        guard canEdit, source == requested, let viewer = requested.viewer, editor?.id == route.id,
              var latest = currentDocument else { throw CancellationError() }
        try change.apply(to: &latest, route: route)
        let result = try await store.nativeJSON(path: requested.endpoint, method: "PATCH",
                                                object: ["content": latest.payload], expectedAccountID: viewer)
        let saved = try NativeCV(data: result, acceptsEmpty: false)
        guard source == requested, editor?.id == route.id else { throw CancellationError() }
        document = saved
        editor = nil
    }
}

private struct NativeCVLegacyDocument: View {
    let source: String
    let openLink: (String) -> (() -> Void)?
    @State private var expanded: Bool

    init(source: String, expanded: Bool, openLink: @escaping (String) -> (() -> Void)?) {
        self.source = source
        self.openLink = openLink
        _expanded = State(initialValue: expanded)
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            if expanded {
                NativeProseEditor(source: source, label: "Исходный текст CV", editable: false,
                                  destination: openLink, changed: { _ in }, ended: {})
                    .padding(.top, 12)
            }
        } label: {
            Text("Исходный текст CV").font(RollappStyle.font(18, weight: 600))
                .frame(minHeight: RollappStyle.control, alignment: .leading)
        }
        .tint(RollappStyle.foreground)
    }
}

private enum NativeCVChange {
    case profile(NativeCVProfile)
    case about(String, [String])
    case experience(NativeCVExperience)
    case education(NativeCVEducation)
    case remove

    func apply(to document: inout NativeCV, route: NativeCVEdit) throws {
        switch self {
        case let .profile(value): document.profile = value
        case let .about(text, skills): document.about = text; document.skills = skills
        case let .experience(value):
            try Self.replace(value, recordID: route.recordID, in: &document.experiences)
        case let .education(value):
            try Self.replace(value, recordID: route.recordID, in: &document.education)
        case .remove:
            if route.kind == .experience {
                try Self.replace(nil, recordID: route.recordID, in: &document.experiences)
            } else if route.kind == .education {
                try Self.replace(nil, recordID: route.recordID, in: &document.education)
            } else {
                throw RollappAPIError.invalidResponse
            }
        }
    }

    private static func replace<Record: Identifiable>(
        _ record: Record?, recordID: String?, in rows: inout [Record]
    ) throws where Record.ID == String {
        if let recordID {
            guard let index = rows.firstIndex(where: { $0.id == recordID }) else {
                throw RollappAPIError.response(409, "Запись CV изменилась. Откройте её снова.")
            }
            if let record { rows[index] = record } else { rows.remove(at: index) }
        } else if let record {
            rows.append(record)
        }
    }
}

private struct NativeCVEditor: View {
    @Environment(\.dismiss) private var dismiss
    let route: NativeCVEdit
    let commit: (NativeCVChange) async throws -> Void
    private let originalStartDate: String?
    private let originalEndDate: String?
    @State private var profile: NativeCVProfile
    @State private var about: String
    @State private var skills: String
    @State private var experience: NativeCVExperience
    @State private var education: NativeCVEducation
    @State private var busy = false
    @State private var removing = false
    @State private var confirmDelete = false
    @State private var error: String?
    @FocusState private var focusedField: String?

    init(route: NativeCVEdit, content: NativeCV, commit: @escaping (NativeCVChange) async throws -> Void) {
        self.route = route
        self.commit = commit
        _profile = State(initialValue: content.profile)
        _about = State(initialValue: content.about)
        _skills = State(initialValue: content.skills.joined(separator: "\n"))
        let existing = content.experiences.first { $0.id == route.recordID }
        originalStartDate = existing?.startDate
        originalEndDate = existing?.endDate
        _experience = State(initialValue: existing ?? .init(id: "experience-\(UUID().uuidString.lowercased())"))
        _education = State(initialValue: content.education.first { $0.id == route.recordID }
                           ?? .init(id: "education-\(UUID().uuidString.lowercased())"))
    }

    var body: some View {
        NativeCollectionFormSurface(title: route.kind.title(editing: route.recordID != nil),
            subtitle: "Заполните поля резюме — они сохранятся отдельными разделами.",
            busy: busy, closeLabel: "Закрыть редактор CV", close: { dismiss() }, identifierPrefix: "native-cv") {
            VStack(alignment: .leading, spacing: 20) {
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.red).accessibilityIdentifier("native-cv-form-error")
                }
                fields
            }
            .disabled(busy)
        } actions: { wide in
            Button(busy && !removing ? "Сохраняем" : "Сохранить") { Task { await submit() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy)
                .accessibilityIdentifier("native-cv-form-save")
            if route.recordID != nil {
                Button(role: .destructive) { confirmDelete = true } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel("Удалить запись")
            } else if wide {
                Button("Отмена") { dismiss() }.buttonStyle(RollappPageActionStyle()).disabled(busy)
            }
        }
        .alert("Удалить запись из CV?", isPresented: $confirmDelete) {
            Button("Удалить", role: .destructive) { Task { await perform(.remove, deleting: true) } }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Запись будет удалена без возможности восстановления.")
        }
    }

    @ViewBuilder private var fields: some View {
        switch route.kind {
        case .profile:
            field("Желаемая должность", text: $profile.desiredPosition, limit: 500)
            field("Специализация", text: $profile.specialization, limit: 500)
            fieldPair {
                field("Город", text: $profile.city, limit: 240)
            } trailing: {
                field("Желаемый доход", text: $profile.salary, limit: 120, prompt: "Например, 450 000 ₽")
            }
            fieldPair {
                choice("Занятость", selected: $profile.employment, values: NativeCVProfile.employmentOptions)
            } trailing: {
                choice("График работы", selected: $profile.schedule, values: NativeCVProfile.scheduleOptions)
            }
        case .about:
            multiline("О себе", text: $about, lines: 8)
            multiline("Ключевые навыки", text: $skills, lines: 5)
            Text("Указывайте каждый навык с новой строки или разделяйте запятыми.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        case .experience:
            field("Компания", text: $experience.company, limit: 240)
            field("Должность", text: $experience.position, limit: 240)
            fieldPair {
                NativeCVMonthField("Начало работы", month: $experience.startDate) { focusedField = nil }
            } trailing: {
                NativeCVMonthField("Окончание", month: $experience.endDate, optional: true) { focusedField = nil }
                    .disabled(experience.current)
            }
            Toggle("Работаю здесь сейчас", isOn: $experience.current)
                .font(RollappStyle.font(18)).frame(minHeight: RollappStyle.control)
            multiline("Обязанности и результаты", text: $experience.description, lines: 8)
        case .education:
            field("Учебное заведение", text: $education.institution, limit: 500)
            field("Факультет", text: $education.faculty, limit: 500)
            field("Специальность", text: $education.specialization, limit: 500)
            field("Год окончания", text: $education.graduationYear, limit: 20, prompt: "Например, 2012",
                  keyboard: .numbersAndPunctuation)
        }
    }

    private func field(_ label: String, text: Binding<String>, limit: Int, prompt: String = "",
                       keyboard: UIKeyboardType = .default) -> some View {
        fieldGroup(label) {
            TextField(prompt, text: limited(text, limit))
                .keyboardType(keyboard).accessibilityLabel(label)
                .focused($focusedField, equals: label)
                .modifier(NativeCVFieldSurface())
        }
    }

    private func multiline(_ label: String, text: Binding<String>, lines: Int) -> some View {
        fieldGroup(label) {
            TextField("", text: limited(text, 20_000), axis: .vertical)
                .lineLimit(lines...).accessibilityLabel(label)
                .focused($focusedField, equals: label)
                .modifier(NativeCVFieldSurface(multiline: true))
        }
    }

    private func choice(_ label: String, selected: Binding<String>, values: [String]) -> some View {
        fieldGroup(label) {
            Menu {
                Picker(label, selection: selected) {
                    if !values.contains(selected.wrappedValue) { Text(selected.wrappedValue).tag(selected.wrappedValue) }
                    ForEach(values, id: \.self) { Text($0).tag($0) }
                }
            } label: {
                HStack {
                    Text(selected.wrappedValue)
                    Spacer()
                    Image(systemName: "chevron.down").accessibilityHidden(true)
                }
                .modifier(NativeCVFieldSurface())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(selected.wrappedValue)
        }
    }

    private func fieldGroup<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            content()
        }
    }

    private func fieldPair<Leading: View, Trailing: View>(
        @ViewBuilder leading: () -> Leading, @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        let leading = leading()
        let trailing = trailing()
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 20) {
                leading.frame(minWidth: 200)
                trailing.frame(minWidth: 200)
            }
            VStack(alignment: .leading, spacing: 20) {
                leading
                trailing
            }
        }
    }

    private func limited(_ text: Binding<String>, _ maxLength: Int) -> Binding<String> {
        Binding(get: { text.wrappedValue }, set: { value in
            if value.utf16.count <= maxLength || value.utf16.count < text.wrappedValue.utf16.count {
                text.wrappedValue = value
            }
        })
    }

    private func submit() async {
        guard !busy else { return }
        let change: NativeCVChange
        switch route.kind {
        case .profile:
            var value = profile
            value.desiredPosition = value.desiredPosition.trimmed
            value.specialization = value.specialization.trimmed
            value.city = value.city.trimmed
            value.salary = value.salary.trimmed
            guard !value.desiredPosition.isEmpty else { error = "Укажите желаемую должность."; return }
            change = .profile(value)
        case .about:
            var used = Set<String>()
            let words = skills.split(whereSeparator: { $0 == "," || $0.isNewline })
                .map { String($0).trimmed }.filter { !$0.isEmpty && used.insert($0).inserted }
            change = .about(about.trimmed, Array(words.prefix(100)))
        case .experience:
            var value = experience
            value.company = value.company.trimmed
            value.position = value.position.trimmed
            value.description = value.description.trimmed
            if value.current { value.endDate = "" }
            let validStart = !value.startDate.isEmpty &&
                (NativeCVMonth.date(value.startDate) != nil || value.startDate == originalStartDate)
            guard !value.company.isEmpty, !value.position.isEmpty, validStart else {
                error = "Укажите компанию, должность и дату начала работы."; return
            }
            if !value.endDate.isEmpty, NativeCVMonth.date(value.endDate) == nil, value.endDate != originalEndDate {
                error = "Укажите месяц окончания работы."; return
            }
            change = .experience(value)
        case .education:
            var value = education
            value.institution = value.institution.trimmed
            value.faculty = value.faculty.trimmed
            value.specialization = value.specialization.trimmed
            value.graduationYear = value.graduationYear.trimmed
            guard !value.institution.isEmpty else { error = "Укажите учебное заведение."; return }
            change = .education(value)
        }
        await perform(change)
    }

    private func perform(_ change: NativeCVChange, deleting: Bool = false) async {
        guard !busy else { return }
        focusedField = nil
        busy = true
        removing = deleting
        error = nil
        defer { busy = false; removing = false }
        do { try await commit(change) }
        catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }
}

private struct NativeCVFieldSurface: ViewModifier {
    var multiline = false

    func body(content: Content) -> some View {
        content.font(RollappStyle.font(18)).padding(.horizontal, 14)
            .padding(.vertical, multiline ? 12 : 0)
            .frame(minHeight: RollappStyle.control)
            .background(RollappStyle.card, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}

private enum NativeCVMonth {
    static var calendar: Calendar {
        var value = Calendar(identifier: .gregorian)
        value.timeZone = .gmt
        return value
    }

    static func date(_ month: String) -> Date? {
        guard month.wholeMatch(of: #/[0-9]{4}-(0[1-9]|1[0-2])/#) != nil,
              let year = Int(month.prefix(4)), year > 0, let month = Int(month.suffix(2)) else { return nil }
        return calendar.date(from: DateComponents(year: year, month: month, day: 1))
    }

    static func key(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", parts.year ?? 1, parts.month ?? 1)
    }

    static func label(_ month: String) -> String {
        guard let date = date(month) else { return month.nonempty ?? "Дата не указана" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ru_RU")
        formatter.calendar = calendar
        formatter.timeZone = .gmt
        formatter.setLocalizedDateFormatFromTemplate("LLLL yyyy")
        return formatter.string(from: date)
    }
}

private struct NativeCVMonthField: View {
    let label: String
    @Binding var month: String
    let optional: Bool
    let beforeOpening: () -> Void
    @State private var showing = false
    @State private var draft = Date()

    init(_ label: String, month: Binding<String>, optional: Bool = false, beforeOpening: @escaping () -> Void) {
        self.label = label
        _month = month
        self.optional = optional
        self.beforeOpening = beforeOpening
    }

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            if #available(iOS 17.4, *) {
                Button {
                    beforeOpening()
                    draft = NativeCVMonth.date(month) ?? Date()
                    showing = true
                } label: {
                    HStack {
                        Text(NativeCVMonth.label(month)).foregroundStyle(month.isEmpty ? RollappStyle.muted : RollappStyle.foreground)
                        Spacer()
                        Image(systemName: "calendar").accessibilityHidden(true)
                    }
                    .modifier(NativeCVFieldSurface())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityValue(NativeCVMonth.label(month))
                .popover(isPresented: $showing) {
                    VStack(spacing: 12) {
                        Text(label).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                        NativeCVMonthWheel(date: $draft).frame(height: 180)
                        HStack(spacing: RollappStyle.gap) {
                            if optional {
                                Button("Очистить") { month = ""; showing = false }
                                    .buttonStyle(RollappPageActionStyle())
                            }
                            Button("Выбрать") { month = NativeCVMonth.key(draft); showing = false }
                                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        }
                    }
                    .padding(16).frame(idealWidth: 320)
                    .presentationCompactAdaptation(.popover)
                }
            } else {
                TextField("ГГГГ-ММ", text: $month)
                    .keyboardType(.numbersAndPunctuation).accessibilityLabel(label)
                    .modifier(NativeCVFieldSurface())
            }
        }
    }
}

@available(iOS 17.4, *)
private struct NativeCVMonthWheel: UIViewRepresentable {
    @Binding var date: Date

    func makeUIView(context: Context) -> UIDatePicker {
        let picker = UIDatePicker()
        picker.preferredDatePickerStyle = .wheels
        picker.datePickerMode = .yearAndMonth
        picker.locale = Locale(identifier: "ru_RU")
        picker.calendar = NativeCVMonth.calendar
        picker.timeZone = .gmt
        picker.date = date
        picker.addTarget(context.coordinator, action: #selector(Coordinator.change(_:)), for: .valueChanged)
        return picker
    }

    func updateUIView(_ picker: UIDatePicker, context: Context) {
        context.coordinator.date = $date
        if NativeCVMonth.key(picker.date) != NativeCVMonth.key(date) { picker.setDate(date, animated: false) }
    }

    func makeCoordinator() -> Coordinator { Coordinator(date: $date) }

    static func dismantleUIView(_ picker: UIDatePicker, coordinator: Coordinator) {
        picker.removeTarget(coordinator, action: #selector(Coordinator.change(_:)), for: .valueChanged)
        picker.layer.removeAllAnimations()
    }

    final class Coordinator: NSObject {
        var date: Binding<Date>
        init(date: Binding<Date>) { self.date = date }
        @objc func change(_ picker: UIDatePicker) { date.wrappedValue = picker.date }
    }
}
