import SwiftUI

struct NativeWishVehicle: Decodable {
    let make: String
    let model: String
}

struct NativeWishVehicleFields: View {
    @EnvironmentObject private var store: RollappStore
    @Binding var make: String
    @Binding var model: String
    let accountID: String
    let disabled: Bool
    let focus: FocusState<String?>.Binding

    private enum Catalog {
        case loading, ready([String]), unavailable

        var values: [String] {
            if case let .ready(items) = self { return items }
            return []
        }
    }

    private struct ModelRequest: Equatable {
        let accountID: String
        let make: String
    }

    @State private var makes: Catalog = .loading
    @State private var models: Catalog = .loading
    @State private var modelResult: ModelRequest?

    private var modelRequest: ModelRequest? {
        let locale = Locale(identifier: "ru_RU")
        guard let knownMake = makes.values.first(where: {
            $0.compare(make.trimmed, options: .caseInsensitive, locale: locale) == .orderedSame
        }) else { return nil }
        return ModelRequest(accountID: accountID, make: knownMake)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            labeled("Марка") {
                switch makes {
                case .loading:
                    picker("Марка автомобиля", hint: "Загружаем марки…", value: $make, items: [], id: "vehicle-make", available: false)
                case let .ready(items):
                    picker("Марка автомобиля", hint: "Выберите марку", value: $make, items: items, id: "vehicle-make", available: true)
                case .unavailable:
                    input("Марка автомобиля", placeholder: "Например, BMW", value: $make, id: "vehicle-make")
                }
            }
            labeled("Модель") { modelField }
            if case .unavailable = makes {
                status("Справочник «Авто» сейчас недоступен — марку и модель можно ввести вручную.")
            } else if let modelRequest {
                if modelResult != modelRequest || isLoadingModels {
                    status("Загружаем модели выбранной марки…")
                } else if case .unavailable = models {
                    status("Модели не загрузились — модель можно ввести вручную.")
                }
            }
        }
        .disabled(disabled)
        .task(id: accountID) { await loadMakes() }
        .task(id: modelRequest) { [modelRequest] in await loadModels(modelRequest) }
    }

    private var isLoadingModels: Bool {
        if case .loading = models { return true }
        return false
    }

    @ViewBuilder private var modelField: some View {
        let modelID = "vehicle-model"
        switch makes {
        case .unavailable:
            input("Модель автомобиля", placeholder: "Например, X5", value: $model, id: modelID)
        case .ready where !make.trimmed.isEmpty && modelRequest == nil:
            input("Модель автомобиля", placeholder: "Например, X5", value: $model, id: modelID)
        default:
            if let request = modelRequest, modelResult == request {
                switch models {
                case .loading:
                    picker("Модель автомобиля", hint: "Загружаем модели…", value: $model, items: [], id: modelID, available: false)
                case let .ready(items) where !items.isEmpty:
                    picker("Модель автомобиля", hint: "Выберите модель", value: $model, items: items, id: modelID, available: true)
                default:
                    input("Модель автомобиля", placeholder: "Например, X5", value: $model, id: modelID)
                }
            } else {
                picker("Модель автомобиля", hint: modelRequest == nil ? "Сначала выберите марку" : "Загружаем модели…",
                       value: $model, items: [], id: modelID, available: false)
            }
        }
    }

    private func labeled<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            content()
        }
    }

    private func picker(_ title: String, hint: String, value: Binding<String>, items: [String], id: String, available: Bool) -> some View {
        let current = value.wrappedValue
        let options = current.isEmpty || items.contains(current) ? items : [current] + items
        return Menu {
            ForEach(options, id: \.self) { item in
                Button {
                    if value.wrappedValue != item { value.wrappedValue = item }
                } label: {
                    if item == current { Label(item, systemImage: "checkmark") }
                    else { Text(item) }
                }
            }
        } label: {
            HStack(spacing: 8) {
                Text(current.nonempty ?? hint)
                    .font(RollappStyle.font(18)).foregroundStyle(current.isEmpty ? RollappStyle.muted : RollappStyle.foreground)
                    .lineLimit(1)
                Spacer(minLength: 0)
                RollappGlyph(symbol: "chevron.down").foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
            }
            .rollappWishInput()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(current.nonempty ?? hint)
        .accessibilityIdentifier("native-wish-" + id)
        .disabled(!available)
    }

    private func input(_ title: String, placeholder: String, value: Binding<String>, id: String) -> some View {
        TextField(placeholder, text: value)
            .font(RollappStyle.font(18)).autocorrectionDisabled()
            .focused(focus, equals: id)
            .accessibilityLabel(title).accessibilityIdentifier("native-wish-" + id)
            .rollappWishInput()
    }

    private func status(_ message: String) -> some View {
        Text(message).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }

    private func loadMakes() async {
        makes = .loading
        do {
            let items = try await store.wishVehicleMakes(accountID: accountID)
            try Task.checkCancellation()
            makes = items.isEmpty ? .unavailable : .ready(items)
        } catch {
            if !Task.isCancelled { makes = .unavailable }
        }
    }

    private func loadModels(_ request: ModelRequest?) async {
        modelResult = nil
        models = .loading
        guard let request else { return }
        do {
            try await Task.sleep(for: .milliseconds(250))
            let items = try await store.wishVehicleModels(make: request.make, accountID: request.accountID)
            guard !Task.isCancelled, modelRequest == request else { return }
            modelResult = request
            models = .ready(items)
        } catch {
            guard !Task.isCancelled, modelRequest == request else { return }
            modelResult = request
            models = .unavailable
        }
    }
}
