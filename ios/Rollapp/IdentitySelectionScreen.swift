import SwiftUI

private struct NativeIdentityCustom: Identifiable {
    let id: String
    var label: String
    var description: String
}

private enum NativeIdentitySelectionState {
    case loading, ready, failed(String)
}

struct NativeIdentitySelectionScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    let title: String
    let endpoint: String
    let catalog: [NativeIdentityGroup]
    let descriptionRequired: Bool

    @State private var state = NativeIdentitySelectionState.loading
    @State private var selected = Set<String>()
    @State private var custom: [NativeIdentityCustom] = []
    @State private var editor: NativeIdentityCustom?
    @State private var error: String?
    @State private var saved = false
    @State private var savedDraft: Data?

    private var catalogOptions: [NativeIdentityOption] { catalog.flatMap(\.options) }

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
            case .ready:
                content
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && grant == nil {
                ToolbarItemGroup(placement: .primaryAction) { sectionActions }
            }
        }
        .sheet(item: $editor) { value in
            NativeIdentityCustomForm(title: title, value: value,
                                     descriptionRequired: descriptionRequired) { updated in
                apply(updated)
                editor = nil
            }
        }
        .preference(key: RollappScopeDraftKey.self, value: savedDraft.map { $0 != draftData } ?? false)
        .task(id: endpoint) { await load() }
        .rollappError($error)
    }

    @ViewBuilder private var sectionActions: some View {
        Button("Добавить") { editor = .init(id: "new", label: "", description: "") }
            .disabled(store.isSaving || store.isRefreshing)
        Button("Сохранить") { Task { await save() } }
            .disabled(store.isSaving || store.isRefreshing)
    }

    private var content: some View {
        RollappScopeScroll {
            if let scope, grant == nil { RollappScopeActions(layout: scope) { sectionActions } }
            LazyVStack(alignment: .leading, spacing: 24) {
                if !custom.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(descriptionRequired ? "Мои ценности" : "Мои черты")
                            .font(RollappStyle.font(24, weight: 650))
                        ForEach(custom) { option in
                            optionRow(id: option.id, label: option.label, description: option.description,
                                      editable: option)
                        }
                    }
                }
                ForEach(catalog) { group in
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 10) {
                            Text(group.label).font(RollappStyle.font(24, weight: 650))
                            Text("\(group.options.count)")
                                .font(RollappStyle.font(13, weight: 600)).foregroundStyle(RollappStyle.muted)
                                .padding(.horizontal, 9).padding(.vertical, 4)
                                .overlay(Capsule().strokeBorder(RollappStyle.border))
                        }
                        ForEach(group.options) { option in
                            optionRow(id: option.id, label: option.label, description: option.description)
                        }
                    }
                }
                if saved {
                    Label("Изменения сохранены", systemImage: "checkmark.circle.fill")
                        .font(RollappStyle.font(16, weight: 600)).foregroundStyle(.green)
                }
                if grant == nil {
                    Text(descriptionRequired
                         ? "Выберите ценности, на которые вы опираетесь в решениях."
                         : "Выберите качества, которые чаще всего проявляются в ваших решениях, общении и работе.")
                        .font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted)
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
    }

    private func optionRow(id: String, label: String, description: String,
                           editable: NativeIdentityCustom? = nil) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if grant != nil {
                Image(systemName: selected.contains(id) ? "checkmark.square.fill" : "square")
                    .font(.system(size: 22, weight: .medium)).frame(width: 32, height: 48)
                    .accessibilityLabel(selected.contains(id) ? "Выбрано" : "Не выбрано")
            } else {
                Button {
                    if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
                    saved = false
                } label: {
                    Image(systemName: selected.contains(id) ? "checkmark.square.fill" : "square")
                        .font(.system(size: 22, weight: .medium)).frame(width: 32, height: 48)
                }
                .buttonStyle(.plain).accessibilityLabel(label)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(label).font(RollappStyle.font(18, weight: 600))
                if !description.isEmpty {
                    Text(description).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            if let editable, grant == nil {
                Menu {
                    Button("Изменить", systemImage: "pencil") { editor = editable }
                    Button("Удалить", systemImage: "trash", role: .destructive) {
                        selected.remove(editable.id)
                        custom.removeAll { $0.id == editable.id }
                        saved = false
                    }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 48, height: 48)
                }
                .accessibilityLabel("Действия: \(label)")
            }
        }
        .padding(16)
        .background(selected.contains(id) ? RollappStyle.secondary : RollappStyle.card,
                    in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(
            selected.contains(id) ? RollappStyle.foreground : RollappStyle.border))
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: grant?.scopedPath(endpoint) ?? endpoint)
            try Task.checkCancellation()
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            let content = root["content"]
            if let object = content as? [String: Any] {
                selected = Set((object["selected"] as? [String]) ?? [])
                custom = ((object["custom"] as? [[String: Any]]) ?? []).compactMap(Self.customValue)
            } else if let legacy = content as? [Any] {
                custom = legacy.enumerated().compactMap { index, item in
                    if let title = item as? String, !title.trimmed.isEmpty {
                        return .init(id: "legacy:\(index)", label: title.trimmed, description: "")
                    }
                    guard let item = item as? [String: Any],
                          let label = (item["title"] as? String)?.nonempty else { return nil }
                    return .init(id: "legacy:\(index)", label: label,
                                 description: item["description"] as? String ?? "")
                }
                selected = Set(custom.map(\.id))
            } else {
                selected = []
                custom = []
            }
            savedDraft = draftData
            state = .ready
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private static func customValue(_ object: [String: Any]) -> NativeIdentityCustom? {
        guard let id = (object["id"] as? String)?.nonempty,
              let label = (object["label"] as? String)?.nonempty else { return nil }
        return .init(id: id, label: label, description: object["description"] as? String ?? "")
    }

    private func apply(_ value: NativeIdentityCustom) {
        let label = value.label.trimmed
        let normalized = label.lowercased(with: Locale(identifier: "ru_RU"))
        if let standard = catalogOptions.first(where: {
            $0.label.lowercased(with: Locale(identifier: "ru_RU")) == normalized
        }) {
            if value.id != "new" {
                selected.remove(value.id)
                custom.removeAll { $0.id == value.id }
            }
            selected.insert(standard.id)
            saved = false
            return
        }
        let id = value.id == "new" ? "custom:\(UUID().uuidString.lowercased())" : value.id
        let updated = NativeIdentityCustom(id: id, label: label, description: value.description.trimmed)
        if let index = custom.firstIndex(where: { $0.id == id }) { custom[index] = updated }
        else { custom.append(updated) }
        selected.insert(id)
        saved = false
    }

    private var writePayload: [String: Any] {
        let orderedIDs = catalogOptions.map(\.id) + custom.map(\.id)
        return [
            "selected": orderedIDs.filter(selected.contains),
            "custom": custom.map { ["id": $0.id, "label": $0.label, "description": $0.description] },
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
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct NativeIdentityCustomForm: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let descriptionRequired: Bool
    let accepted: (NativeIdentityCustom) -> Void
    @State private var value: NativeIdentityCustom

    init(title: String, value: NativeIdentityCustom, descriptionRequired: Bool,
         accepted: @escaping (NativeIdentityCustom) -> Void) {
        self.title = title
        self.descriptionRequired = descriptionRequired
        self.accepted = accepted
        _value = State(initialValue: value)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(descriptionRequired ? "Ценность" : "Черта").font(RollappStyle.font(16, weight: 600))
                        TextField("Название", text: $value.label)
                            .font(RollappStyle.font(18)).padding(.horizontal, 14).frame(minHeight: 48)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(descriptionRequired ? "Описание" : "Как эта черта проявляется у вас")
                            .font(RollappStyle.font(16, weight: 600))
                        TextEditor(text: $value.description)
                            .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                            .padding(10).frame(minHeight: 180)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    }
                }
                .frame(maxWidth: 720).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle(value.id == "new" ? "Добавить" : "Изменить")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Готово") { accepted(value) }
                        .disabled(value.label.trimmed.isEmpty || (descriptionRequired && value.description.trimmed.isEmpty))
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
