import SwiftUI

struct NativeOpenRouterSettings: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String

    private struct Status: Decodable {
        let available: Bool
        let configured: Bool
        let keyHint: String
        let model: String
        let serverFallbackConfigured: Bool
    }

    private struct Model: Decodable, Identifiable {
        let id: String
        let name: String
    }

    private struct Catalogue: Decodable { let models: [Model] }

    @State private var status: Status?
    @State private var models: [Model] = []
    @State private var key = ""
    @State private var chosenModel: String?
    @State private var revealKey = false
    @State private var showingModels = false
    @State private var modelsQuery = ""
    @State private var busy = false
    @State private var loadingModels = true
    @State private var statusError: String?
    @State private var modelsError: String?
    @State private var operationError: String?
    @State private var notice: String?
    @State private var statusRevision = 0
    @State private var modelsRevision = 0

    private let endpoint = "/api/me/openrouter"
    private var selectedID: String? { chosenModel ?? status?.model }
    private var selectedModel: Model? { models.first { $0.id == selectedID } }
    private var canSave: Bool {
        guard !busy, let status, status.available, selectedModel != nil else { return false }
        return !key.trimmed.isEmpty || (status.configured && selectedID != status.model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let status {
                    fields(status)
                } else if let statusError {
                    Text(statusError)
                    Button("Повторить") { statusRevision += 1 }.buttonStyle(RollappPageActionStyle())
                } else {
                    ProgressView("Загружаем настройки…")
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(RollappStyle.font(18))
        .scrollDismissesKeyboard(.interactively)
        .rollappTransparentScrollEdge()
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("OpenRouter")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbarBackground(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .bottom, spacing: 0) { footer.padding(16) }
        .sheet(isPresented: $showingModels) { modelPicker }
        .task(id: statusRevision) { await loadStatus() }
        .task(id: modelsRevision) { await loadModels() }
        .onDisappear { key = ""; revealKey = false }
    }

    @ViewBuilder private func fields(_ status: Status) -> some View {
        if status.configured {
            Text("Ключ сохранён").font(RollappStyle.font(13, weight: 600))
                .padding(.vertical, 6).padding(.horizontal, 12)
                .background(RollappStyle.secondary, in: Capsule())
        }
        if status.available {
            Text("Выберите модель для ассистента и поиска предложений. Запросы оплачиваются с вашего баланса OpenRouter.")
                .foregroundStyle(RollappStyle.muted)
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                let label = status.configured ? "Новый API-ключ" : "API-ключ"
                Text(label).font(RollappStyle.font(18, weight: 600))
                if status.configured {
                    Text("Сохранён ключ \(status.keyHint). Оставьте поле пустым, чтобы изменить только модель.")
                        .foregroundStyle(RollappStyle.muted)
                }
                HStack(spacing: RollappStyle.gap) {
                    Group {
                        if revealKey { TextField("sk-or-v1-…", text: $key) }
                        else { SecureField("sk-or-v1-…", text: $key) }
                    }
                    .accessibilityLabel(label)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(.leading, 12)
                    Button { revealKey.toggle() } label: { RollappControl(symbol: revealKey ? "eye.slash" : "eye") }
                        .buttonStyle(.plain)
                        .accessibilityLabel(revealKey ? "Скрыть API-ключ" : "Показать API-ключ")
                }
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                .disabled(busy)
                Text("После сохранения отображается только подсказка ключа.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text("Модель").font(RollappStyle.font(18, weight: 600))
                Button {
                    modelsQuery = ""
                    showingModels = true
                } label: {
                    HStack {
                        Text(selectedModel?.name ?? selectedID ?? "Выберите модель").multilineTextAlignment(.leading)
                        Spacer(minLength: RollappStyle.gap)
                        RollappGlyph(symbol: "chevron.down")
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: Capsule())
                    .overlay(Capsule().strokeBorder(RollappStyle.border))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Модель")
                .accessibilityValue(selectedModel?.name ?? selectedID ?? "")
                .disabled(busy || loadingModels || models.isEmpty)
                if loadingModels { ProgressView("Загружаем модели…") }
                if let modelsError {
                    Text(modelsError)
                    Button("Повторить загрузку") { modelsRevision += 1 }.buttonStyle(RollappPageActionStyle())
                } else if !loadingModels, selectedModel == nil, let selectedID {
                    Text("Модель \(selectedID) сейчас недоступна. Выберите другую модель.")
                        .foregroundStyle(RollappStyle.muted)
                }
            }
            if !status.configured && status.serverFallbackConfigured {
                Text("Пока личный ключ не подключён, ассистент и поиск используют базовую модель Rollapp.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        } else {
            Text("Настройки OpenRouter временно недоступны: на сервере не настроено защищённое хранилище ключей.")
            if status.configured { Text("Сохранён ключ \(status.keyHint)").foregroundStyle(RollappStyle.muted) }
        }
        if let operationError { Text(operationError).foregroundStyle(RollappStyle.muted) }
        if let notice { Text(notice).foregroundStyle(RollappStyle.muted) }
    }

    private var footer: some View {
        HStack(spacing: RollappStyle.gap) {
            Button { dismiss() } label: { RollappControl(symbol: "chevron.left") }
                .buttonStyle(.plain)
                .accessibilityLabel("Назад")
                .disabled(busy)
            if status?.available == true {
                Button(status?.configured == true ? "Сохранить" : "Подключить") { save() }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(!canSave)
            } else { Spacer(minLength: 0) }
            if status?.configured == true {
                Button { mutate("DELETE", fields: nil, success: "Личный ключ OpenRouter отключён") } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain).accessibilityLabel("Отключить личный ключ").disabled(busy)
            }
        }
    }

    private var modelPicker: some View {
        NavigationStack {
            List(models.filter { model in
                modelsQuery.trimmed.isEmpty || (model.name + " " + model.id).localizedCaseInsensitiveContains(modelsQuery.trimmed)
            }) { model in
                Button {
                    chosenModel = model.id
                    operationError = nil
                    showingModels = false
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(model.name).font(RollappStyle.font(18))
                        Text(model.id).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                    .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(model.id == selectedID ? .isSelected : [])
            }
            .searchable(text: $modelsQuery, prompt: "Название модели или провайдер")
            .navigationTitle("Модель")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Назад") { showingModels = false } }
            }
        }
    }

    private func loadStatus() async {
        statusError = nil
        do {
            let data = try await store.nativeData(path: endpoint, expectedAccountID: accountID)
            status = try JSONDecoder().decode(Status.self, from: data)
        } catch {
            if !Task.isCancelled { statusError = error.localizedDescription }
        }
    }

    private func loadModels() async {
        loadingModels = true
        modelsError = nil
        defer { loadingModels = false }
        do {
            let data = try await store.nativeData(path: endpoint + "/models", expectedAccountID: accountID)
            models = try JSONDecoder().decode(Catalogue.self, from: data).models
        } catch {
            if !Task.isCancelled { modelsError = error.localizedDescription }
        }
    }

    private func save() {
        guard canSave, let selectedID else { return }
        let secret = key.trimmed
        if secret.isEmpty {
            mutate("PATCH", fields: ["model": selectedID], success: "Модель OpenRouter изменена")
        } else {
            guard secret.range(of: #"^sk-or-v1-[A-Za-z0-9_-]{11,503}$"#, options: .regularExpression) != nil else {
                operationError = "Введите API-ключ OpenRouter в формате sk-or-v1-…"
                return
            }
            mutate("POST", fields: ["apiKey": secret, "model": selectedID], success: "Ключ и модель OpenRouter сохранены")
        }
    }

    private func mutate(_ method: String, fields: [String: String]?, success: String) {
        guard !busy else { return }
        busy = true
        operationError = nil
        notice = nil
        Task {
            defer { busy = false }
            do {
                let data = try await store.nativeJSON(path: endpoint, method: method, object: fields, expectedAccountID: accountID)
                status = try JSONDecoder().decode(Status.self, from: data)
                key = ""
                chosenModel = nil
                revealKey = false
                notice = success
            } catch {
                operationError = error.localizedDescription
            }
        }
    }
}
