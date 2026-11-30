import SwiftUI

private struct NativeCVExperience: Identifiable {
    let id: String
    var company: String
    var position: String
    var startDate: String
    var endDate: String
    var current: Bool
    var description: String
}

private struct NativeCVEducation: Identifiable {
    let id: String
    var institution: String
    var faculty: String
    var specialization: String
    var graduationYear: String
}

private enum NativeCVState { case loading, ready, failed(String) }

struct NativeCareerCVScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    let endpoint: String

    @State private var state = NativeCVState.loading
    @State private var desiredPosition = ""
    @State private var specialization = ""
    @State private var city = ""
    @State private var salary = ""
    @State private var employment = "Полная занятость"
    @State private var schedule = "Полный день"
    @State private var about = ""
    @State private var skills = ""
    @State private var legacyMarkdown = ""
    @State private var experiences: [NativeCVExperience] = []
    @State private var education: [NativeCVEducation] = []
    @State private var experienceEditor: NativeCVExperience?
    @State private var educationEditor: NativeCVEducation?
    @State private var error: String?
    @State private var saved = false
    @State private var savedDraft: Data?

    var body: some View {
        Group {
            switch state {
            case .loading:
                RollappScopeScroll { ProgressView("Загружаем CV…") }
            case let .failed(message):
                RollappScopeScroll {
                    ContentUnavailableView {
                        Label("CV недоступно", systemImage: "wifi.exclamationmark")
                    } description: { Text(message) } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                }
            case .ready:
                content
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("CV")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && grant == nil {
                ToolbarItemGroup(placement: .primaryAction) { sectionActions }
            }
        }
        .sheet(item: $experienceEditor) { value in
            NativeCVExperienceForm(value: value) { updated in
                replace(updated); experienceEditor = nil
            }
        }
        .sheet(item: $educationEditor) { value in
            NativeCVEducationForm(value: value) { updated in
                replace(updated); educationEditor = nil
            }
        }
        .preference(key: RollappScopeDraftKey.self, value: savedDraft.map { $0 != draftData } ?? false)
        .task(id: endpoint) { await load() }
        .rollappError($error)
    }

    private var sectionActions: some View {
        Button("Сохранить") { Task { await save() } }
            .disabled(store.isSaving || store.isRefreshing)
    }

    private var content: some View {
        RollappScopeScroll {
            if let scope, grant == nil { RollappScopeActions(layout: scope) { sectionActions } }
            VStack(alignment: .leading, spacing: 28) {
                cvSection("Профессиональный профиль") {
                    cvField("Желаемая должность", text: $desiredPosition)
                    cvField("Специализация", text: $specialization)
                    cvField("Город", text: $city)
                    cvField("Ожидаемый доход", text: $salary, keyboard: .numbersAndPunctuation)
                    cvField("Занятость", text: $employment)
                    cvField("График", text: $schedule)
                    cvMultiline("О себе", text: $about, height: 180)
                    cvMultiline("Навыки", text: $skills, prompt: "Каждый навык с новой строки", height: 140)
                }

                cvSection("Опыт работы") {
                    ForEach(experiences) { item in
                        entryCard(title: item.position.nonempty ?? "Место работы",
                                  caption: [item.company, period(item.startDate, item.current ? "по настоящее время" : item.endDate)]
                                    .filter { !$0.isEmpty }.joined(separator: " · "),
                                  detail: item.description,
                                  edit: { experienceEditor = item },
                                  remove: { experiences.removeAll { $0.id == item.id }; saved = false })
                    }
                    if grant == nil {
                        Button("Добавить место работы", systemImage: "plus") {
                            experienceEditor = .init(id: "experience-\(UUID().uuidString.lowercased())",
                                company: "", position: "", startDate: "", endDate: "", current: false, description: "")
                        }
                        .buttonStyle(.bordered).frame(minHeight: 48)
                    }
                }

                cvSection("Образование") {
                    ForEach(education) { item in
                        entryCard(title: item.institution.nonempty ?? "Учебное заведение",
                                  caption: [item.faculty, item.specialization, item.graduationYear]
                                    .filter { !$0.isEmpty }.joined(separator: " · "), detail: "",
                                  edit: { educationEditor = item },
                                  remove: { education.removeAll { $0.id == item.id }; saved = false })
                    }
                    if grant == nil {
                        Button("Добавить образование", systemImage: "plus") {
                            educationEditor = .init(id: "education-\(UUID().uuidString.lowercased())",
                                institution: "", faculty: "", specialization: "", graduationYear: "")
                        }
                        .buttonStyle(.bordered).frame(minHeight: 48)
                    }
                }

                if !legacyMarkdown.isEmpty {
                    cvSection("Предыдущая версия CV") {
                        cvMultiline("Сохранённый текст", text: $legacyMarkdown, height: 220)
                    }
                }
                if saved {
                    Label("CV сохранено", systemImage: "checkmark.circle.fill")
                        .font(RollappStyle.font(16, weight: 600)).foregroundStyle(.green)
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16).frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder
    private func cvSection<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(title).font(RollappStyle.font(26, weight: 680))
            content()
        }
    }

    @ViewBuilder private func cvField(_ label: String, text: Binding<String>,
                         keyboard: UIKeyboardType = .default) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            if grant != nil {
                Text(text.wrappedValue.nonempty ?? "—").font(RollappStyle.font(18)).textSelection(.enabled)
            } else {
                TextField("", text: text).font(RollappStyle.font(18)).keyboardType(keyboard)
                    .padding(.horizontal, 14).frame(minHeight: 48)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            }
        }
    }

    private func cvMultiline(_ label: String, text: Binding<String>, prompt: String = "",
                             height: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            if grant != nil {
                Text(text.wrappedValue.nonempty ?? "—").font(RollappStyle.font(18)).textSelection(.enabled)
            } else {
                ZStack(alignment: .topLeading) {
                    if text.wrappedValue.isEmpty && !prompt.isEmpty {
                        Text(prompt).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted).padding(16)
                    }
                    TextEditor(text: text).font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                        .padding(10).frame(minHeight: height)
                }
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            }
        }
    }

    private func entryCard(title: String, caption: String, detail: String,
                           edit: @escaping () -> Void, remove: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(RollappStyle.font(20, weight: 600))
                    if !caption.isEmpty { Text(caption).font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted) }
                }
                Spacer()
                if grant == nil {
                    Menu {
                        Button("Изменить", systemImage: "pencil", action: edit)
                        Button("Удалить", systemImage: "trash", role: .destructive, action: remove)
                    } label: { Image(systemName: "ellipsis").frame(width: 48, height: 48) }
                    .accessibilityLabel("Действия: \(title)")
                }
            }
            if !detail.isEmpty { Text(detail).font(RollappStyle.font(18)).lineSpacing(5) }
        }
        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
    }

    private func period(_ start: String, _ end: String) -> String {
        [start, end].filter { !$0.isEmpty }.joined(separator: " — ")
    }

    private func replace(_ item: NativeCVExperience) {
        if let index = experiences.firstIndex(where: { $0.id == item.id }) { experiences[index] = item }
        else { experiences.append(item) }
        saved = false
    }

    private func replace(_ item: NativeCVEducation) {
        if let index = education.firstIndex(where: { $0.id == item.id }) { education[index] = item }
        else { education.append(item) }
        saved = false
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: grant?.scopedPath(endpoint) ?? endpoint)
            try Task.checkCancellation()
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            if let markdown = root["content"] as? String {
                legacyMarkdown = markdown
            } else if let content = root["content"] as? [String: Any] {
                desiredPosition = Self.text(content["desiredPosition"])
                specialization = Self.text(content["specialization"])
                city = Self.text(content["city"])
                salary = Self.text(content["salary"])
                employment = Self.text(content["employment"]).nonempty ?? "Полная занятость"
                schedule = Self.text(content["schedule"]).nonempty ?? "Полный день"
                about = Self.text(content["about"])
                skills = ((content["skills"] as? [String]) ?? []).joined(separator: "\n")
                legacyMarkdown = Self.text(content["legacyMarkdown"])
                experiences = ((content["experiences"] as? [[String: Any]]) ?? []).enumerated().map { index, row in
                    .init(id: Self.text(row["id"]).nonempty ?? "experience-\(index + 1)",
                        company: Self.text(row["company"]), position: Self.text(row["position"]),
                        startDate: Self.text(row["startDate"]), endDate: Self.text(row["endDate"]),
                        current: (row["current"] as? Bool) ?? false, description: Self.text(row["description"]))
                }
                education = ((content["education"] as? [[String: Any]]) ?? []).enumerated().map { index, row in
                    .init(id: Self.text(row["id"]).nonempty ?? "education-\(index + 1)",
                        institution: Self.text(row["institution"]), faculty: Self.text(row["faculty"]),
                        specialization: Self.text(row["specialization"]), graduationYear: Self.text(row["graduationYear"]))
                }
            }
            savedDraft = draftData
            state = .ready
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private var writePayload: [String: Any] {
        return [
            "version": 1, "desiredPosition": desiredPosition.trimmed, "specialization": specialization.trimmed,
            "city": city.trimmed, "salary": salary.trimmed, "employment": employment.trimmed,
            "schedule": schedule.trimmed, "about": about.trimmed,
            "skills": skills.components(separatedBy: .newlines).map(\.trimmed).filter { !$0.isEmpty },
            "experiences": experiences.map { ["id": $0.id, "company": $0.company.trimmed,
                "position": $0.position.trimmed, "startDate": $0.startDate.trimmed,
                "endDate": $0.current ? "" : $0.endDate.trimmed, "current": $0.current,
                "description": $0.description.trimmed] as [String: Any] },
            "education": education.map { ["id": $0.id, "institution": $0.institution.trimmed,
                "faculty": $0.faculty.trimmed, "specialization": $0.specialization.trimmed,
                "graduationYear": $0.graduationYear.trimmed] },
            "legacyMarkdown": legacyMarkdown,
        ]
    }

    private var draftData: Data? {
        try? JSONSerialization.data(withJSONObject: writePayload, options: .sortedKeys)
    }

    private func save() async {
        guard grant == nil else { return }
        let payload = writePayload
        let submitted = try? JSONSerialization.data(withJSONObject: payload, options: .sortedKeys)
        do {
            _ = try await store.nativeJSON(path: endpoint, method: "PATCH", object: ["content": payload])
            savedDraft = submitted
            saved = true
        } catch { self.error = error.localizedDescription }
    }

    private static func text(_ value: Any?) -> String { value as? String ?? "" }
}

private struct NativeCVExperienceForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var value: NativeCVExperience
    let accepted: (NativeCVExperience) -> Void

    init(value: NativeCVExperience, accepted: @escaping (NativeCVExperience) -> Void) {
        _value = State(initialValue: value); self.accepted = accepted
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    formField("Компания", text: $value.company)
                    formField("Должность", text: $value.position)
                    formField("Начало", text: $value.startDate, prompt: "ГГГГ-ММ")
                    Toggle("Работаю сейчас", isOn: $value.current).font(RollappStyle.font(18)).frame(minHeight: 48)
                    if !value.current { formField("Окончание", text: $value.endDate, prompt: "ГГГГ-ММ") }
                    formText("Обязанности и результаты", text: $value.description)
                }
                .frame(maxWidth: 720).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Место работы").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Готово") { accepted(value) }
                        .disabled(value.company.trimmed.isEmpty || value.position.trimmed.isEmpty || value.startDate.trimmed.isEmpty)
                }
            }
        }.preferredColorScheme(.dark)
    }
}

private struct NativeCVEducationForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var value: NativeCVEducation
    let accepted: (NativeCVEducation) -> Void

    init(value: NativeCVEducation, accepted: @escaping (NativeCVEducation) -> Void) {
        _value = State(initialValue: value); self.accepted = accepted
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    formField("Учебное заведение", text: $value.institution)
                    formField("Факультет", text: $value.faculty)
                    formField("Специализация", text: $value.specialization)
                    formField("Год окончания", text: $value.graduationYear, prompt: "ГГГГ")
                }
                .frame(maxWidth: 720).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Образование").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Готово") { accepted(value) }.disabled(value.institution.trimmed.isEmpty)
                }
            }
        }.preferredColorScheme(.dark)
    }
}

private func formField(_ label: String, text: Binding<String>, prompt: String = "") -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextField(prompt, text: text).font(RollappStyle.font(18))
            .padding(.horizontal, 14).frame(minHeight: 48)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}

private func formText(_ label: String, text: Binding<String>) -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextEditor(text: text).font(RollappStyle.font(18)).scrollContentBackground(.hidden)
            .padding(10).frame(minHeight: 220)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}
