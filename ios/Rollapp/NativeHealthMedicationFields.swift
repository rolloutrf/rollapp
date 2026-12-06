import PhotosUI
import SwiftUI

enum NativeMedicationFrequency: String, CaseIterable {
    case onceDaily = "once_daily"
    case twiceDaily = "twice_daily"
    case threeTimesDaily = "three_times_daily"
    case weekly
    case asNeeded = "as_needed"
    case custom

    var title: String {
        switch self {
        case .onceDaily: "1 раз в день"
        case .twiceDaily: "2 раза в день"
        case .threeTimesDaily: "3 раза в день"
        case .weekly: "1 раз в неделю"
        case .asNeeded: "По необходимости"
        case .custom: "Другая схема"
        }
    }

    var canEditCount: Bool { self == .custom }

    func defaults(status: String) -> [String] {
        switch self {
        case .onceDaily: ["08:00"]
        case .twiceDaily: ["08:00", "20:00"]
        case .threeTimesDaily: ["08:00", "14:00", "20:00"]
        case .weekly: ["09:00"]
        case .asNeeded: []
        case .custom: status == "planned" ? [] : ["08:00"]
        }
    }
}

struct NativeMedicationTime: Identifiable {
    static let limit = 6
    let id = UUID()
    var value: String

    static func draft(_ times: [String]?, frequency: NativeMedicationFrequency, status: String,
                      creating: Bool) -> [Self] {
        guard frequency != .asNeeded else { return [] }
        let defaults = frequency.defaults(status: status)
        if creating { return defaults.map(Self.init(value:)) }
        var values = Array((times ?? []).prefix(limit))
        if !frequency.canEditCount, values.count < defaults.count {
            values += Array(repeating: "", count: defaults.count - values.count)
        }
        return values.map(Self.init(value:))
    }

    static func validationError(_ times: [Self], frequency: NativeMedicationFrequency, status: String) -> String? {
        if !frequency.canEditCount, times.count != frequency.defaults(status: status).count {
            return "Количество времён должно соответствовать частоте приёма."
        }
        if times.isEmpty, frequency.canEditCount, status != "planned" {
            return "Укажите хотя бы одно время приёма."
        }
        if times.contains(where: { PlanningDateKey.minutes($0.value) == nil }) {
            return "Выберите время для каждого приёма."
        }
        if Set(times.map(\.value)).count != times.count {
            return "Время приёма не должно повторяться."
        }
        return nil
    }

    static func normalized(_ times: [String]) -> [String] {
        let values = times.map(\.trimmed).filter { PlanningDateKey.minutes($0) != nil }
        return Array(Set(values).sorted().prefix(limit))
    }
}

struct NativeMedicationScheduleFields: View {
    @Binding var times: [NativeMedicationTime]
    let frequency: NativeMedicationFrequency
    let error: String?
    let disabled: Bool

    var body: some View {
        if frequency != .asNeeded {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text("Время приёма").font(RollappStyle.font(16, weight: 600))
                ForEach(Array(times.enumerated()), id: \.element.id) { index, time in
                    HStack(spacing: RollappStyle.gap) {
                        NativePlanningTimeField(label: "Время приёма \(index + 1)",
                            identifier: "health-medication-time-\(index + 1)",
                            value: valueBinding(for: time), disabled: disabled)
                        if frequency.canEditCount, times.count > 1 {
                            Button(role: .destructive) {
                                times.removeAll { $0.id == time.id }
                            } label: {
                                RollappControl(symbol: "trash", destructive: true)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Удалить время приёма \(index + 1)")
                            .accessibilityIdentifier("health-medication-time-remove-\(index + 1)")
                            .disabled(disabled)
                        }
                    }
                }
                if frequency.canEditCount, times.count < NativeMedicationTime.limit {
                    Button("Добавить время") { times.append(.init(value: "")) }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityIdentifier("health-medication-time-add")
                        .disabled(disabled)
                }
                Text("Время используется для отображения схемы приёма внутри Rollapp.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if let error {
                    Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
                        .accessibilityIdentifier("health-medication-time-error")
                }
            }
        }
    }

    private func valueBinding(for time: NativeMedicationTime) -> Binding<String> {
        .init(get: { times.first { $0.id == time.id }?.value ?? time.value }, set: { value in
            guard let index = times.firstIndex(where: { $0.id == time.id }) else { return }
            times[index].value = value
        })
    }
}

struct NativeMedicationPhotoFields: View {
    @Binding var address: String
    @Binding var photo: NativePhotoDraft?
    @Binding var loading: Bool
    let name: String
    let disabled: Bool

    @State private var selection: PhotosPickerItem?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text("Фото препарата").font(RollappStyle.font(16, weight: 600))
            if photo != nil || !address.trimmed.isEmpty {
                NativeMedicationPhotoPreview(address: address, name: name, draft: photo)
            }
            TextField("https://…", text: addressBinding)
                .font(RollappStyle.font(18)).keyboardType(.URL).textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("Ссылка на фото препарата")
                .accessibilityIdentifier("health-medication-photo-url")
                .padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                .disabled(disabled || loading)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: RollappStyle.gap) { actions }
                VStack(alignment: .leading, spacing: RollappStyle.gap) { actions }
            }
            Text("Вставьте ссылку на изображение или загрузите JPG, PNG, WEBP до 8 МБ.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if let error {
                Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
            }
        }
        .task(id: selection) {
            guard let selection else { return }
            loading = true
            error = nil
            defer { self.selection = nil; loading = false }
            do {
                guard let data = try await selection.loadTransferable(type: Data.self),
                      let draft = NativePhotoDraft(data: data) else {
                    error = "Выберите изображение размером до 8 МБ."
                    return
                }
                try Task.checkCancellation()
                photo = draft
                address = ""
            } catch is CancellationError {
                return
            } catch {
                self.error = "Не удалось открыть изображение."
            }
        }
    }

    @ViewBuilder private var actions: some View {
        PhotosPicker(selection: $selection, matching: .images) {
            Text(loading ? "Загружаем" : (photo != nil || !address.trimmed.isEmpty ? "Заменить фото" : "Загрузить фото"))
        }
        .buttonStyle(RollappPageActionStyle())
        .accessibilityIdentifier("health-medication-photo-picker")
        .disabled(disabled || loading)
        if photo != nil || !address.trimmed.isEmpty {
            Button("Убрать фото", role: .destructive) {
                address = ""
                photo = nil
                error = nil
            }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityIdentifier("health-medication-photo-remove")
            .disabled(disabled || loading)
        }
    }

    private var addressBinding: Binding<String> {
        .init(get: { address.hasPrefix("/api/media/") ? "" : address }, set: { value in
            address = value
            photo = nil
            error = nil
        })
    }
}

struct NativeMedicationPhotoPreview: View {
    let address: String
    let name: String
    var draft: NativePhotoDraft? = nil

    var body: some View {
        Group {
            if let draft { Image(uiImage: draft.preview).resizable().scaledToFit() }
            else {
                NativeRemoteImage(url: previewURL, contentMode: .fit) {
                    Image(systemName: "pills").font(.system(size: 30)).foregroundStyle(RollappStyle.muted)
                }
            }
        }
        .frame(width: 108, height: 108)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .accessibilityLabel(name.nonempty.map { "Фото препарата «\($0)»" } ?? "Фото препарата")
        .accessibilityIdentifier("health-medication-photo-preview")
    }

    private var previewURL: URL? {
        let value = address.trimmed
        if value.hasPrefix("/api/media/"), UUID(uuidString: String(value.dropFirst("/api/media/".count))) != nil {
            return RollappURL.link(value)
        }
        guard URLComponents(string: value)?.scheme?.lowercased() == "https" else { return nil }
        return RollappURL.link(value)
    }
}
