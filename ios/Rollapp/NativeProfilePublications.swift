import SwiftUI

struct NativeAnnouncement: Decodable, Identifiable {
    let id: String
    let title: String
    let body: String
    let createdAt: String
}

struct NativeProfilePublications: View {
    @EnvironmentObject private var store: RollappStore
    let address: String
    let section: WishlistSection
    let revision: Int
    var publicSchedule = false
    let editAnnouncement: (NativeAnnouncement) -> Void

    @State private var result: Result<Publications, Error>?

    private struct Publications: Decodable {
        let isOwner: Bool
        let announcements: [NativeAnnouncement]
    }

    var body: some View {
        if section == .calendar {
            NativeBookingCalendar(address: address, revision: revision, publicSchedule: publicSchedule).id(address)
        } else {
            announcements
        }
    }

    private var announcements: some View {
        Group {
            switch result {
            case nil:
                ProgressView("Загружаем данные…").frame(maxWidth: .infinity, minHeight: 100)
            case let .failure(error):
                ContentUnavailableView {
                    Label("Раздел недоступен", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error.localizedDescription)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case let .success(publications):
                let items = publications.announcements
                if !items.isEmpty {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(items) { item in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(alignment: .top) {
                                    Text(item.title).font(RollappStyle.font(20, weight: 600))
                                    Spacer(minLength: 8)
                                    if publications.isOwner {
                                        Button { editAnnouncement(item) } label: {
                                            RollappControl(symbol: "pencil")
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel("Редактировать объявление: \(item.title)")
                                    }
                                }
                                if let date = Self.date(item.createdAt) {
                                    Text(date.formatted(.dateTime.day().month().year()))
                                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                }
                                Text(item.body).textSelection(.enabled)
                            }
                            .publicationCard()
                        }
                    }
                } else {
                    RollappEmptyState(symbol: section.symbol, title: "Объявлений пока нет")
                }
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: revision) { await load() }
    }

    private func load() async {
        do {
            let path = "/api/profile/\(address)/announcements"
            let data = try await store.nativeData(path: path)
            try Task.checkCancellation()
            result = .success(try JSONDecoder().decode(Publications.self, from: data))
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { result = .failure(error) }
        }
    }

    private static func date(_ value: String) -> Date? {
        (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(value, strategy: .iso8601))
    }
}

private extension View {
    func publicationCard() -> some View {
        font(RollappStyle.font(18))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
    }
}

struct NativeAnnouncementEditor: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let address: String
    let item: NativeAnnouncement?
    let onSaved: () -> Void

    @State private var title: String
    @State private var text: String
    @State private var newID = UUID().uuidString.lowercased()
    @State private var saving = false
    @State private var error: String?
    @State private var confirmDelete = false

    init(address: String, item: NativeAnnouncement?, onSaved: @escaping () -> Void) {
        self.address = address
        self.item = item
        self.onSaved = onSaved
        _title = State(initialValue: item?.title ?? "")
        _text = State(initialValue: item?.body ?? "")
    }

    var body: some View {
        NativeCollectionFormSurface(title: item == nil ? "Добавить объявление" : "Редактировать объявление",
            subtitle: nil, busy: saving, closeLabel: "Закрыть объявление", close: { dismiss() },
            identifierPrefix: "announcement") {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text("Заголовок объявления").font(RollappStyle.fieldLabel)
                TextField("Заголовок объявления", text: $title)
                    .rollappFormInput()
                Text("Текст объявления").font(RollappStyle.fieldLabel).padding(.top, 8)
                TextEditor(text: $text)
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .frame(minHeight: 140)
                    .rollappFieldSurface()
                    .accessibilityLabel("Текст объявления")
            }
            .disabled(saving)
        } actions: { _ in
            Button(item == nil ? "Опубликовать" : "Сохранить") { Task { await submit() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(saving || store.isSaving || title.trimmed.isEmpty || title.trimmed.count > 160 ||
                          text.trimmed.isEmpty || text.trimmed.count > 4000)
            if item != nil {
                Button(role: .destructive) { confirmDelete = true } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Удалить объявление")
                .disabled(saving || store.isSaving)
            }
        }
        .confirmationDialog("Удалить объявление?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Удалить", role: .destructive) { Task { await submit(delete: true) } }
        }
        .rollappError($error)
    }

    private func submit(delete: Bool = false) async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        let endpoint = "/api/profile/\(address)/announcements"
        let values = ["title": title.trimmed, "body": text.trimmed]
        do {
            if let item {
                _ = try await store.nativeJSON(path: endpoint + "/" + item.id, method: delete ? "DELETE" : "PATCH",
                                               object: delete ? nil : values)
            } else {
                _ = try await store.nativeJSON(path: endpoint, method: "POST",
                                               object: values.merging(["id": newID]) { current, _ in current })
            }
            onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
