import PhotosUI
import SwiftUI
import UIKit

private struct NativeContactLink: Identifiable {
    let id = UUID()
    var label: String
    var url: String
}

private struct NativeMeetingNote: Identifiable {
    let id: String
    let title: String
    let description: String
    let dueOn: String
    let startTime: String
}

private struct NativeContact: Identifiable {
    let id: String
    var name: String
    var company: String
    var role: String
    var category: String
    var status: String
    var avatarURL: String
    var avatarSourceURL: String
    var links: [NativeContactLink]
    var notes: String
    var favorite: Bool
    var meetings: [NativeMeetingNote]
}

private struct NativeContactRoute: Identifiable {
    let id = UUID()
    let contactID: String?
}

struct NativeContactsScreen: View {
    @EnvironmentObject private var store: RollappStore
    @State private var contacts: [NativeContact] = []
    @State private var loading = true
    @State private var search = ""
    @State private var favoritesOnly = false
    @State private var route: NativeContactRoute?
    @State private var error: String?

    private var visible: [NativeContact] {
        let query = search.trimmed.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "ru_RU"))
        return contacts.filter { contact in
            (!favoritesOnly || contact.favorite) && (query.isEmpty ||
                [contact.name, contact.company, contact.role, contact.category, contact.status]
                    .joined(separator: " ").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "ru_RU"))
                    .contains(query))
        }
    }

    var body: some View {
        Group {
            if loading { ProgressView("Загружаем контакты…") }
            else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        contactsField("Поиск", text: $search, prompt: "Имя, компания или роль")
                        Toggle("Только избранные", systemImage: "star.fill", isOn: $favoritesOnly)
                            .font(RollappStyle.font(17, weight: 600)).frame(minHeight: 48)
                        if visible.isEmpty {
                            ContentUnavailableView(favoritesOnly ? "В избранном пока пусто" : "Контакты не найдены",
                                                   systemImage: "person.crop.rectangle.stack")
                                .frame(maxWidth: .infinity).padding(.vertical, 36)
                        } else {
                            ForEach(visible) { contact in contactRow(contact) }
                        }
                    }
                    .frame(maxWidth: 760, alignment: .leading).padding(16).frame(maxWidth: .infinity)
                }.refreshable { await load() }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Контакты").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Добавить", systemImage: "plus") { route = .init(contactID: nil) }
            }
        }
        .task { await load() }
        .sheet(item: $route) { target in
            NativeContactEditor(contactID: target.contactID, onFavorite: { id, favorite in
                if let index = contacts.firstIndex(where: { $0.id == id }) { contacts[index].favorite = favorite }
            }) { saved in
                if let index = contacts.firstIndex(where: { $0.id == saved.id }) { contacts[index] = saved }
                else { contacts.insert(saved, at: 0) }
                route = nil
            } deleted: { id in
                contacts.removeAll { $0.id == id }; route = nil
            }
        }
        .rollappError($error)
    }

    private func contactRow(_ contact: NativeContact) -> some View {
        Button { route = .init(contactID: contact.id) } label: {
            HStack(spacing: 14) {
                contactAvatar(contact, size: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text(contact.name).font(RollappStyle.font(19, weight: 650)).lineLimit(2)
                    let subtitle = [contact.company.nonempty, contact.role.nonempty].compactMap { $0 }.joined(separator: " · ")
                    if !subtitle.isEmpty {
                        Text(subtitle).font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted).lineLimit(2)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
                if contact.favorite { Image(systemName: "star.fill").foregroundStyle(.yellow) }
                Image(systemName: "chevron.right").foregroundStyle(RollappStyle.muted)
            }
            .padding(14).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
        }.buttonStyle(.plain)
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let data = try await store.nativeData(path: "/api/contacts?pageSize=96&page=1")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = root["contacts"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            contacts = rows.compactMap(Self.parseSummary)
        } catch { self.error = error.localizedDescription }
    }

    private static func parseSummary(_ row: [String: Any]) -> NativeContact? {
        guard let id = row["id"] as? String, let name = row["name"] as? String else { return nil }
        return .init(id: id, name: name, company: string(row["company"]), role: string(row["role"]),
                     category: string(row["category"]), status: string(row["status"]),
                     avatarURL: string(row["avatarUrl"]), avatarSourceURL: "", links: links(row["links"]), notes: "",
                     favorite: (row["favorite"] as? Bool) == true, meetings: [])
    }

    fileprivate static func parseDetail(_ data: Data) throws -> NativeContact {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let row = root["contact"] as? [String: Any], let id = row["id"] as? String,
              let name = row["name"] as? String else { throw RollappAPIError.invalidResponse }
        let meetings = (row["meetingNotes"] as? [[String: Any]] ?? []).compactMap { note -> NativeMeetingNote? in
            guard let id = note["id"] as? String else { return nil }
            return .init(id: id, title: string(note["title"]), description: string(note["description"]),
                         dueOn: string(note["dueOn"]), startTime: string(note["startTime"]))
        }
        return .init(id: id, name: name, company: string(row["company"]), role: string(row["role"]),
                     category: string(row["category"]), status: string(row["status"]),
                     avatarURL: string(row["avatarUrl"]), avatarSourceURL: string(row["avatarSourceUrl"]),
                     links: links(row["links"]), notes: string(row["notes"]),
                     favorite: (row["favorite"] as? Bool) == true, meetings: meetings)
    }

    fileprivate static func parseContactResponse(_ data: Data) throws -> NativeContact { try parseDetail(data) }

    fileprivate static func string(_ value: Any?) -> String {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return ""
    }

    fileprivate static func links(_ value: Any?) -> [NativeContactLink] {
        (value as? [[String: Any]] ?? []).map { .init(label: string($0["label"]), url: string($0["url"])) }
    }
}

private struct NativeContactEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let contactID: String?
    let onFavorite: (String, Bool) -> Void
    let saved: (NativeContact) -> Void
    let deleted: (String) -> Void

    @State private var contact: NativeContact?
    @State private var name = ""
    @State private var company = ""
    @State private var role = ""
    @State private var category = ""
    @State private var status = ""
    @State private var avatarURL = ""
    @State private var avatarSourceURL = ""
    @State private var links: [NativeContactLink] = []
    @State private var notes = ""
    @State private var favorite = false
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var uploading = false
    @State private var newUploadID: String?
    @State private var keptUploadID: String?
    @State private var loading = true
    @State private var error: String?
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Group {
                if loading { ProgressView("Загружаем контакт…") }
                else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 24) {
                            VStack(spacing: 12) {
                                contactAvatarPreview
                                PhotosPicker(selection: $selectedPhoto, matching: .images) {
                                    Label(uploading ? "Загружаем фото…" : "Изменить фотографию", systemImage: "photo.badge.plus")
                                        .frame(minHeight: 48)
                                }.buttonStyle(.bordered).disabled(uploading || store.isSaving)
                            }.frame(maxWidth: .infinity)

                            contactsField("Имя", text: $name, prompt: "Обязательное поле")
                            contactsField("Компания", text: $company)
                            contactsField("Должность или роль", text: $role)
                            contactsField("Направление", text: $category)
                            contactsField("Статус", text: $status)

                            VStack(alignment: .leading, spacing: 12) {
                                Text("Ссылки").font(RollappStyle.font(22, weight: 650))
                                ForEach($links) { $link in
                                    VStack(alignment: .leading, spacing: 8) {
                                        contactsField("Подпись", text: $link.label, prompt: "Например, Telegram")
                                        contactsField("Адрес", text: $link.url, prompt: "https://…")
                                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                                        HStack {
                                            if !link.url.isEmpty {
                                                Button("Скопировать адрес", systemImage: "doc.on.doc") {
                                                    UIPasteboard.general.string = link.url
                                                }.buttonStyle(.bordered)
                                            }
                                            Spacer()
                                            Button("Удалить", systemImage: "trash", role: .destructive) {
                                                links.removeAll { $0.id == link.id }
                                            }.labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                                        }
                                    }.padding(14).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                                }
                                if links.count < 12 {
                                    Button("Добавить ссылку", systemImage: "plus") {
                                        links.append(.init(label: "Сайт", url: ""))
                                    }.buttonStyle(.bordered).frame(minHeight: 48)
                                }
                            }

                            VStack(alignment: .leading, spacing: 8) {
                                Text("Заметки").font(RollappStyle.font(22, weight: 650))
                                TextEditor(text: $notes).font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                                    .padding(10).frame(minHeight: 180)
                                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                            }

                            if let contact, !contact.meetings.isEmpty {
                                VStack(alignment: .leading, spacing: 14) {
                                    Text("Из встреч To Do").font(RollappStyle.font(22, weight: 650))
                                    ForEach(contact.meetings) { meeting in
                                        VStack(alignment: .leading, spacing: 5) {
                                            Text(meeting.title).font(RollappStyle.font(17, weight: 650))
                                            if !meeting.dueOn.isEmpty {
                                                Text([meeting.dueOn, meeting.startTime].filter { !$0.isEmpty }.joined(separator: " · "))
                                                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                            }
                                            Text(meeting.description).font(RollappStyle.font(16))
                                        }.padding(14).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                                    }
                                }
                            }

                            if contactID != nil {
                                Button("Удалить контакт", systemImage: "trash", role: .destructive) { confirmDelete = true }
                                    .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
                            }
                        }
                        .frame(maxWidth: 720, alignment: .leading).padding(16).frame(maxWidth: .infinity)
                    }
                }
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle(contactID == nil ? "Новый контакт" : "Контакт").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() }.disabled(store.isSaving) }
                if contactID != nil {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(favorite ? "Убрать из избранного" : "В избранное", systemImage: favorite ? "star.fill" : "star") {
                            Task { await toggleFavorite() }
                        }.labelStyle(.iconOnly).disabled(store.isSaving)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") { Task { await save() } }.disabled(!valid || store.isSaving || uploading)
                }
            }
        }
        .preferredColorScheme(.dark)
        .task { await load() }
        .onChange(of: selectedPhoto) { _, item in if let item { Task { await upload(item) } } }
        .onDisappear { cleanupUnkeptUpload() }
        .interactiveDismissDisabled(uploading || store.isSaving)
        .confirmationDialog("Удалить контакт?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Удалить", role: .destructive) { Task { await remove() } }
            Button("Отмена", role: .cancel) {}
        }
        .rollappError($error)
    }

    private var contactAvatarPreview: some View {
        ZStack {
            Circle().fill(RollappStyle.secondary)
            if let url = RollappURL.link(avatarURL.nonempty ?? avatarSourceURL.nonempty) {
                NativeRemoteImage(url: url, privateImage: newUploadID == nil ? store.contactAvatar : nil) { initials }
            } else { initials }
        }
        .frame(width: 112, height: 112).clipShape(Circle()).overlay(Circle().strokeBorder(RollappStyle.border))
    }

    private var initials: some View {
        Text(name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
            .font(RollappStyle.font(30, weight: 700))
    }

    private var valid: Bool {
        name.trimmed.count >= 1 && name.trimmed.count <= 120 && company.count <= 160 && role.count <= 240
            && category.count <= 80 && status.count <= 80 && notes.count <= 50_000 && links.count <= 12
            && links.allSatisfy { link in
                guard !link.label.trimmed.isEmpty, link.label.trimmed.count <= 40,
                      let url = URL(string: link.url.trimmed), let scheme = url.scheme?.lowercased() else { return false }
                return ["http", "https"].contains(scheme) && link.url.count <= 2_000
            }
    }

    private func load() async {
        guard let contactID else { loading = false; return }
        guard contactID.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil else {
            error = RollappAPIError.invalidResponse.localizedDescription; loading = false; return
        }
        do {
            let loaded = try NativeContactsScreen.parseDetail(try await store.nativeData(path: "/api/contacts/\(contactID)"))
            contact = loaded; name = loaded.name; company = loaded.company; role = loaded.role
            category = loaded.category; status = loaded.status; avatarURL = loaded.avatarURL
            avatarSourceURL = loaded.avatarSourceURL; links = loaded.links; notes = loaded.notes; favorite = loaded.favorite
        } catch { self.error = error.localizedDescription }
        loading = false
    }

    private func payload() -> [String: Any] {
        ["name": name.trimmed, "company": company.trimmed, "role": role.trimmed,
         "category": category.trimmed, "status": status.trimmed,
         "avatarUrl": avatarSourceURL.trimmed,
         "links": links.map { ["label": $0.label.trimmed, "url": $0.url.trimmed] }, "notes": notes.trimmed]
    }

    private func save() async {
        do {
            let path = contactID.map { "/api/contacts/\($0)" } ?? "/api/contacts"
            let data = try await store.nativeJSON(path: path, method: contactID == nil ? "POST" : "PATCH", object: payload())
            let result = try NativeContactsScreen.parseContactResponse(data)
            keptUploadID = newUploadID
            saved(result)
        } catch { self.error = error.localizedDescription }
    }

    private func toggleFavorite() async {
        guard let contactID else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/contacts/\(contactID)/favorite", method: "PATCH",
                                           object: ["favorite": !favorite])
            favorite.toggle(); if var current = contact { current.favorite = favorite; contact = current }
            onFavorite(contactID, favorite)
        } catch { self.error = error.localizedDescription }
    }

    private func remove() async {
        guard let contactID else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/contacts/\(contactID)", method: "DELETE", object: nil)
            deleted(contactID)
        } catch { self.error = error.localizedDescription }
    }

    private func upload(_ item: PhotosPickerItem) async {
        uploading = true
        defer { uploading = false; selectedPhoto = nil }
        do {
            guard let data = try await item.loadTransferable(type: Data.self), let source = UIImage(data: data),
                  let image = Self.contactJPEG(source) else {
                throw RollappAPIError.response(400, "Не удалось прочитать выбранное изображение.")
            }
            let upload = try await store.uploadImage(image)
            if let previous = newUploadID, previous != upload.id {
                _ = try? await store.nativeJSON(path: "/api/uploads/images/\(previous)", method: "DELETE", object: nil)
            }
            newUploadID = upload.id; avatarSourceURL = upload.imageUrl; avatarURL = upload.imageUrl
        } catch { self.error = error.localizedDescription }
    }

    private func cleanupUnkeptUpload() {
        guard let id = newUploadID, id != keptUploadID else { return }
        newUploadID = nil
        Task { _ = try? await store.nativeJSON(path: "/api/uploads/images/\(id)", method: "DELETE", object: nil) }
    }

    private static func contactJPEG(_ source: UIImage) -> Data? {
        let maximum: CGFloat = 2048
        let scale = min(1, maximum / max(source.size.width, source.size.height))
        let size = CGSize(width: max(1, source.size.width * scale), height: max(1, source.size.height * scale))
        let normalized = UIGraphicsImageRenderer(size: size).image { _ in source.draw(in: CGRect(origin: .zero, size: size)) }
        for quality in [0.9, 0.75, 0.6] {
            if let data = normalized.jpegData(compressionQuality: quality), data.count <= 8 * 1024 * 1024 { return data }
        }
        return nil
    }
}

private func contactAvatar(_ contact: NativeContact, size: CGFloat) -> some View {
    NativeContactAvatar(contact: contact, size: size)
}

private struct NativeContactAvatar: View {
    @EnvironmentObject private var store: RollappStore
    let contact: NativeContact
    let size: CGFloat

    var body: some View {
    ZStack {
        Circle().fill(RollappStyle.secondary)
        if let url = RollappURL.link(contact.avatarURL) {
            NativeRemoteImage(url: url, privateImage: store.contactAvatar) {
                Text(contact.name.prefix(1).uppercased()).font(RollappStyle.font(size / 3, weight: 700))
            }
        } else {
            Text(contact.name.prefix(1).uppercased()).font(RollappStyle.font(size / 3, weight: 700))
        }
    }.frame(width: size, height: size).clipShape(Circle())
    }
}

private func contactsField(_ label: String, text: Binding<String>, prompt: String = "") -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextField(prompt, text: text).font(RollappStyle.font(18))
            .padding(.horizontal, 14).frame(minHeight: 48)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}
