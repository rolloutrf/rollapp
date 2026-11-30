import UIKit
import UniformTypeIdentifiers

struct NativeProseCellImageTransfer {
    let isCurrent: @MainActor () -> Bool
    let commit: @MainActor (String) -> Bool
}

@MainActor
enum NativeProseImageTransfer {
    struct Item {
        let provider: NSItemProvider
        let type: String

        func beginReading() -> PendingImage {
            let data = AsyncThrowingStream<Data, Error> { continuation in
                let progress = provider.loadDataRepresentation(forTypeIdentifier: type) { data, error in
                    if let data, !data.isEmpty {
                        continuation.yield(data)
                        continuation.finish()
                    } else {
                        continuation.finish(throwing: error ?? TransferError.invalidFile)
                    }
                }
                continuation.onTermination = { termination in
                    if case .cancelled = termination { progress.cancel() }
                }
            }
            return PendingImage(name: provider.suggestedName ?? "", data: data)
        }
    }

    struct PendingImage {
        let name: String
        let data: AsyncThrowingStream<Data, Error>
    }

    private enum TransferError: LocalizedError {
        case invalidFile, rejectedPlacement

        var errorDescription: String? {
            switch self {
            case .invalidFile: "Не удалось прочитать изображение. Проверьте формат и размер файла."
            case .rejectedPlacement: "Не удалось вставить изображения в выбранное место."
            }
        }
    }

    static func items(from providers: [NSItemProvider]) -> [Item]? {
        guard !providers.isEmpty else { return nil }
        let images = providers.compactMap(imageItem)
        return images.count == providers.count ? images : nil
    }

    static func containsImages(_ providers: [NSItemProvider]) -> Bool {
        providers.contains { imageItem($0) != nil }
    }

    private static func imageItem(_ provider: NSItemProvider) -> Item? {
        let types = provider.registeredTypeIdentifiers.compactMap(UTType.init)
        guard !types.contains(where: { $0.conforms(to: .html) || $0.conforms(to: .rtf) }),
              let image = types.first(where: { $0.conforms(to: .image) }) else { return nil }
        return Item(provider: provider, type: image.identifier)
    }

    static func insert(_ pending: [PendingImage], upload: NativeProseImageUpload,
                       isCurrent: @escaping () -> Bool,
                       commit: @escaping ([NativeProseImage]) -> Bool) async throws {
        var files: [NativeProseImageFile] = []
        for image in pending {
            guard isCurrent() else { throw CancellationError() }
            var result = image.data.makeAsyncIterator()
            guard let bytes = try await result.next(), isCurrent(),
                  let file = await Task.detached(priority: .userInitiated, operation: {
                      NativeProseImageFile(data: bytes)
                  }).value else { throw TransferError.invalidFile }
            files.append(file)
        }

        var assets: [NativeProseImageAsset] = []
        do {
            for file in files {
                guard isCurrent() else { throw CancellationError() }
                let asset = try await upload(file)
                assets.append(asset)
            }
            guard isCurrent() else { throw CancellationError() }
            let images = zip(assets, pending).compactMap { asset, image in
                NativeProseImage.applying(.init(address: asset.address, alt: image.name))
            }
            guard images.count == pending.count, commit(images) else { throw TransferError.rejectedPlacement }
        } catch {
            for asset in assets { await asset.release() }
            throw error
        }
    }
}
