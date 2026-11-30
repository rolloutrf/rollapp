import ImageIO
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct NativeProseImageFile: Sendable {
    let data: Data
    let mimeType: String

    init?(data: Data) {
        let limit = 8 * 1024 * 1024
        guard !data.isEmpty, let image = CGImageSourceCreateWithData(data as CFData, nil),
              let identifier = CGImageSourceGetType(image) as String? else { return nil }
        let supported = [UTType.jpeg.identifier: "image/jpeg", UTType.png.identifier: "image/png",
                         UTType.webP.identifier: "image/webp"]
        if let mime = supported[identifier] {
            guard data.count <= limit else { return nil }
            self.data = data
            mimeType = mime
            return
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 2048,
        ]
        guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(image, 0, options as CFDictionary),
              let encoded = UIImage(cgImage: thumbnail).jpegData(compressionQuality: 0.88),
              encoded.count <= limit else { return nil }
        self.data = encoded
        mimeType = "image/jpeg"
    }
}

struct NativePhotoDraft: Identifiable {
    let id = UUID()
    let file: NativeProseImageFile
    let preview: UIImage

    init?(data: Data) {
        guard let file = NativeProseImageFile(data: data), let preview = UIImage(data: file.data) else { return nil }
        self.file = file
        self.preview = preview
    }
}

struct NativeProseImageAsset {
    let address: String
    let release: @MainActor () async -> Void
}

typealias NativeProseImageUpload = @MainActor (NativeProseImageFile) async throws -> NativeProseImageAsset

struct NativeProseImageForm: View {
    let existing: NativeProseImage?
    let upload: NativeProseImageUpload?
    let isCurrent: () -> Bool
    let apply: (NativeProseImage.Details) -> Bool
    let close: (Bool) -> Void

    @State private var details: NativeProseImage.Details
    @State private var advanced: Bool
    @State private var selection: PhotosPickerItem?
    @State private var file: NativeProseImageFile?
    @State private var reading = false
    @State private var uploading = false
    @State private var error: String?

    init(existing: NativeProseImage?, upload: NativeProseImageUpload?,
         isCurrent: @escaping () -> Bool, apply: @escaping (NativeProseImage.Details) -> Bool,
         close: @escaping (Bool) -> Void) {
        self.existing = existing
        self.upload = upload
        self.isCurrent = isCurrent
        self.apply = apply
        self.close = close
        _details = State(initialValue: existing?.details ?? .init())
        _advanced = State(initialValue: existing != nil)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(existing == nil ? "Добавить изображение" : "Изменить изображение")
                    .font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                if upload != nil {
                    PhotosPicker(selection: $selection, matching: .images, preferredItemEncoding: .current) {
                        Text(file == nil ? "Выбрать фото" : "Выбрать другое фото")
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(uploading)
                    if file != nil {
                        Button("Убрать выбранное фото") { selection = nil }
                    }
                }
                field("Адрес изображения") {
                    TextField("https://…", text: $details.address)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .disabled(file != nil || reading || uploading)
                        .accessibilityLabel("Адрес изображения")
                        .accessibilityIdentifier("native-image-address")
                }
                DisclosureGroup("Описание и размер", isExpanded: $advanced) {
                    VStack(alignment: .leading, spacing: 16) {
                        field("Описание изображения") {
                            TextField("Описание изображения", text: $details.alt)
                                .accessibilityIdentifier("native-image-alt")
                        }
                        field("Ширина в пикселях") {
                            TextField("По размеру изображения", text: $details.width)
                                .keyboardType(.numbersAndPunctuation)
                                .accessibilityLabel("Ширина в пикселях")
                                .accessibilityIdentifier("native-image-width")
                        }
                        Picker("Выравнивание", selection: $details.alignment) {
                            Text("Слева").tag(NativeProseImage.Alignment.left)
                            Text("По центру").tag(NativeProseImage.Alignment.center)
                            Text("Справа").tag(NativeProseImage.Alignment.right)
                        }
                        .pickerStyle(.segmented)
                        .accessibilityLabel("Выравнивание")
                    }
                    .padding(.top, 12)
                    .disabled(uploading)
                }
                if reading || uploading {
                    ProgressView(reading ? "Читаем фото…" : "Загружаем изображение…")
                }
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("native-image-error") }
            }
            .frame(maxWidth: 520, alignment: .leading)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            HStack(spacing: 8) {
                Button { close(true) } label: {
                    RollappControl(symbol: "chevron.left", glass: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Отмена")
                .keyboardShortcut(.cancelAction)
                Button(existing == nil ? "Добавить" : "Применить", action: submit)
                    .frame(maxWidth: .infinity)
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(reading || uploading)
                    .accessibilityIdentifier("native-image-apply")
            }
            .frame(maxWidth: 520)
            .padding(.horizontal, 20)
            .padding(.bottom, 8)
            .frame(maxWidth: .infinity)
        }
        .font(RollappStyle.font(18))
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.background.ignoresSafeArea())
        .task(id: selection) { await readPhoto(selection) }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in close(false) }
    }

    private func field<Field: View>(_ title: String, @ViewBuilder input: () -> Field) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            input().textFieldStyle(.roundedBorder)
        }
    }

    private func submit() {
        guard !reading, !uploading else { return }
        guard isCurrent() else { close(false); return }
        var submitted = details
        submitted.address = submitted.address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard submitted.validWidth(previous: existing) else {
            error = "Укажите ширину от 1 до 100 000 пикселей или оставьте поле пустым."
            return
        }
        if let file, let upload {
            uploading = true
            error = nil
            // Complete the request after dismissal so any returned, unused asset can be released.
            Task { @MainActor in
                guard isCurrent() else { return }
                do {
                    let asset = try await upload(file)
                    submitted.address = asset.address
                    if !isCurrent() || !apply(submitted) {
                        await asset.release()
                        if isCurrent() { error = "Не удалось вставить изображение." }
                    }
                } catch {
                    if isCurrent() { self.error = error.localizedDescription }
                }
                if isCurrent() { uploading = false }
            }
        } else if !NativeProseImage.canSetAddress(submitted.address, previous: existing) {
            error = "Укажите адрес изображения на https:// или путь в Rollapp."
        } else if !apply(submitted) && isCurrent() {
            error = "Не удалось применить настройки изображения."
        }
    }

    private func readPhoto(_ item: PhotosPickerItem?) async {
        guard !Task.isCancelled, item == selection else { return }
        file = nil
        guard let item else { reading = false; return }
        reading = true
        error = nil
        defer { if item == selection { reading = false } }
        do {
            let data = try await item.loadTransferable(type: Data.self)
            let image = await Task.detached(priority: .userInitiated) {
                data.flatMap(NativeProseImageFile.init)
            }.value
            guard !Task.isCancelled, item == selection, isCurrent() else { return }
            guard let image else {
                error = "Выберите изображение размером до 8 МБ."
                return
            }
            file = image
        } catch {
            if !Task.isCancelled, item == selection, isCurrent() { self.error = error.localizedDescription }
        }
    }
}
