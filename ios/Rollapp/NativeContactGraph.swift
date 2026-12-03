import CoreFoundation
import SwiftUI

private struct NativeContactGraphRecord: Identifiable, Sendable {
    let id: String
    let name: String
}

private enum NativeContactGraphFile {
    private enum Problem: LocalizedError {
        case tooLarge, unreadable, format, owner, contacts

        var errorDescription: String? {
            switch self {
            case .tooLarge: "Файл графа должен быть не больше 4 МБ."
            case .unreadable: "Не удалось прочитать JSON-файл графа."
            case .format: "Выберите JSON-файл графа контактов Rollapp."
            case .owner: "Граф подготовлен для другого аккаунта Rollapp."
            case .contacts: "В графе есть некорректные или повторяющиеся контакты."
            }
        }
    }

    static func read(_ url: URL, ownerID: String) throws -> [NativeContactGraphRecord] {
        let accessing = url.startAccessingSecurityScopedResource()
        defer { if accessing { url.stopAccessingSecurityScopedResource() } }

        let maximumSize = 4 * 1_024 * 1_024
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }

        var data = Data()
        while data.count <= maximumSize,
              let chunk = try handle.read(upToCount: maximumSize + 1 - data.count), !chunk.isEmpty {
            data.append(chunk)
        }
        guard data.count <= maximumSize else { throw Problem.tooLarge }

        let value: Any
        do {
            value = try JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
        } catch {
            throw Problem.unreadable
        }
        guard let document = value as? [String: Any], document["format"] as? String == "rollapp-contact-graph",
              let version = document["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
              version == 1, let entries = document["contacts"] as? [Any], entries.count <= 10_000 else {
            throw Problem.format
        }
        guard (document["ownerId"] as? String)?.utf8.elementsEqual(ownerID.utf8) == true else { throw Problem.owner }

        var seen = Set<Data>()
        let contacts = try entries.map { value -> NativeContactGraphRecord in
            guard let entry = value as? [String: Any], let id = entry["id"] as? String,
                  let name = entry["name"] as? String, !id.trimmed.isEmpty, id.utf16.count <= 240,
                  !name.trimmed.isEmpty, name.utf16.count <= 500, seen.insert(Data(id.utf8)).inserted else {
                throw Problem.contacts
            }
            return .init(id: id, name: name)
        }

        let locale = Locale(identifier: "ru")
        return contacts.sorted { $0.name.compare($1.name, locale: locale) == .orderedAscending }
    }
}

@MainActor
final class NativeContactGraphState: ObservableObject {
    @Published fileprivate var contacts: [NativeContactGraphRecord]?
    @Published fileprivate var search = ""
    @Published fileprivate var page = 0
    @Published fileprivate var loading = false
    @Published fileprivate var error: String?

    private(set) var ownerID: String?
    private var loadingID: UUID?

    func setOwner(_ id: String?) {
        guard ownerID != id else { return }
        ownerID = id
        loadingID = nil
        contacts = nil
        search = ""
        page = 0
        loading = false
        error = nil
    }

    func open(_ result: Result<URL, any Error>, ownerID: String) {
        guard self.ownerID == ownerID, !loading else { return }
        let url: URL
        do {
            url = try result.get()
        } catch let cancellation as CocoaError where cancellation.code == .userCancelled {
            return
        } catch {
            self.error = error.localizedDescription
            return
        }

        loading = true
        error = nil
        let id = UUID()
        loadingID = id
        Task { [weak self] in
            let result = await Task.detached(priority: .userInitiated) {
                Result { try NativeContactGraphFile.read(url, ownerID: ownerID) }
            }.value
            guard let self, self.ownerID == ownerID, self.loadingID == id else { return }
            self.loading = false
            self.loadingID = nil
            switch result {
            case let .success(records):
                self.contacts = records
                self.search = ""
                self.page = 0
            case let .failure(error):
                self.error = error.localizedDescription
            }
        }
    }
}

struct NativeContactGraph: View {
    @ObservedObject var state: NativeContactGraphState
    let compact: Bool
    let selectFile: () -> Void
    let openContact: (String) -> Void
    @FocusState private var searchFocused: Bool

    private let pageSize = 8

    var body: some View {
        let locale = Locale(identifier: "ru")
        let needle = state.search.trimmed.lowercased(with: locale)
        let contacts = state.contacts ?? []
        let matches = contacts.filter { needle.isEmpty || $0.name.lowercased(with: locale).contains(needle) }
        let pageCount = (matches.count + pageSize - 1) / pageSize
        let visible = Array(matches.dropFirst(state.page * pageSize).prefix(pageSize))
        VStack(alignment: .leading, spacing: 14) {
            toolbar(searchable: !contacts.isEmpty)
            if let error = state.error {
                Text(error).font(RollappStyle.font(18))
                    .accessibilityIdentifier("native-contact-graph-error")
            }
            if state.contacts == nil {
                bodyText("Откройте файл сверки Facebook с контактами Rollapp. Граф останется в этой вкладке.")
                    .foregroundStyle(RollappStyle.muted)
            } else if contacts.isEmpty {
                bodyText("В файле нет подтверждённых связей.")
            } else {
                let total = needle.isEmpty ? "" : " из \(contacts.count)"
                Text("Прямые связи Facebook: \(matches.count)\(total)")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if visible.isEmpty {
                    bodyText("Контакты по этому запросу не найдены.")
                } else {
                    NativeContactGraphPlot(contacts: visible, compact: compact) { id in
                        searchFocused = false
                        openContact(id)
                    }
                }
                if pageCount > 1 { pagination(pageCount: pageCount) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Граф контактов")
    }

    private func bodyText(_ text: String) -> some View {
        Text(text).font(RollappStyle.font(18)).lineSpacing(5)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func toolbar(searchable: Bool) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: RollappStyle.gap) {
                importButton
                if searchable { searchField.frame(minWidth: 256) }
            }
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                importButton
                if searchable { searchField }
            }
        }
    }

    private var importButton: some View {
        Button(state.loading ? "Открываем файл…" : "Открыть файл графа") {
            searchFocused = false
            selectFile()
        }
        .buttonStyle(RollappPageActionStyle())
        .disabled(state.loading)
    }

    private var searchField: some View {
        TextField("Найти контакт в графе", text: Binding(
            get: { state.search },
            set: { state.search = $0; state.page = 0 }
        ))
        .font(RollappStyle.font(18))
        .focused($searchFocused)
        .submitLabel(.search)
        .onSubmit { searchFocused = false }
        .padding(.horizontal, 14)
        .frame(minHeight: RollappStyle.control)
        .background(RollappStyle.card, in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .accessibilityLabel("Найти контакт в графе")
    }

    private func pagination(pageCount: Int) -> some View {
        HStack(spacing: RollappStyle.gap) {
            Button("Назад") { state.page -= 1 }.disabled(state.page == 0)
            Text("\(state.page + 1) из \(pageCount)").font(RollappStyle.font(13))
            Button("Далее") { state.page += 1 }.disabled(state.page + 1 >= pageCount)
        }
        .buttonStyle(RollappPageActionStyle())
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Страницы графа")
    }
}

private struct NativeContactGraphPlot: View {
    let contacts: [NativeContactGraphRecord]
    let compact: Bool
    let openContact: (String) -> Void

    private struct Node: Identifiable {
        let contact: NativeContactGraphRecord
        let x: CGFloat
        let y: CGFloat
        let leading: Bool

        var id: Data { Data(contact.id.utf8) }
    }

    private var rowCount: Int { compact ? contacts.count : (contacts.count + 1) / 2 }

    private var nodes: [Node] {
        let columns = compact ? [contacts[...]] : [contacts.prefix(rowCount), contacts.dropFirst(rowCount)]
        return columns.enumerated().flatMap { column, entries in
            let leading = !compact && column == 0
            let x: CGFloat = compact ? 0.30 : leading ? 0.36 : 0.64
            return entries.enumerated().map { row, contact in
                Node(contact: contact, x: x, y: CGFloat(row + 1) / CGFloat(entries.count + 1), leading: leading)
            }
        }
    }

    var body: some View {
        let points = nodes
        GeometryReader { geometry in
            let size = geometry.size
            let center = CGPoint(x: size.width * (compact ? 0.13 : 0.50), y: size.height * 0.5)
            let labelWidth = min(size.width * (compact ? 0.66 : 0.33), compact ? 352 : 240)
            ZStack {
                Path { path in
                    for node in points {
                        path.move(to: center)
                        path.addLine(to: CGPoint(x: node.x * size.width, y: node.y * size.height))
                    }
                }
                .stroke(RollappStyle.muted, lineWidth: 1)
                .accessibilityHidden(true)
                .allowsHitTesting(false)

                Text("Вы").font(RollappStyle.font(18, weight: 600))
                    .foregroundStyle(RollappStyle.card)
                    .frame(width: RollappStyle.control, height: RollappStyle.control)
                    .background(RollappStyle.primary, in: Circle())
                    .position(center)

                ForEach(points) { node in
                    Button { openContact(node.contact.id) } label: {
                        Text(node.contact.name)
                            .font(RollappStyle.font(18))
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .padding(.horizontal, RollappStyle.gap)
                            .frame(width: labelWidth, height: RollappStyle.control)
                            .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                            .contentShape(.rect(cornerRadius: 14))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Открыть контакт \(node.contact.name)")
                    .position(x: node.x * size.width + labelWidth * (node.leading ? -0.5 : 0.5),
                              y: node.y * size.height)
                }
            }
        }
        .frame(height: max(304, CGFloat(rowCount + 1) * (RollappStyle.control + RollappStyle.gap)))
        .background(RollappStyle.secondary, in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Подтверждённые прямые связи")
        .accessibilityIdentifier("native-contact-graph-plot")
    }
}
