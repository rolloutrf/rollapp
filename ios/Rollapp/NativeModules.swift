import Foundation
import SwiftUI

struct NativeModulePage: Identifiable {
    let title: String
    let symbol: String
    let endpoint: String
    let collection: String?
    let intro: String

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

struct NativeModuleScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage
    @State private var state = NativeModuleState.loading

    var body: some View {
        if page.endpoint.hasPrefix("/api/planning/tasks") {
            PlanningTasksScreen(page: page)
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
        let knownCollections = [page.collection, "items", "tasks", "courses", "workouts", "people", "orders",
                                "transactions", "offers", "accounts", "wishes"].compactMap { $0 }
        let rows = knownCollections.compactMap { object[$0] as? [[String: Any]] }.first ?? []
        return rows.enumerated().map { index, row in
            let id = string(row, keys: ["id", "username", "code"]) ?? "\(page.id)/\(index)"
            let title = string(row, keys: ["title", "name", "itemTitle", "brand", "username"]) ?? "Запись \(index + 1)"
            let caption = string(row, keys: ["dueOn", "workoutOn", "provider", "status", "username", "createdAt"])
            let detail = string(row, keys: ["description", "notes", "bio", "content", "fulfillmentTerms"])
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
