import AVFoundation
import CoreTransferable
import Foundation
import UniformTypeIdentifiers

struct NativeStory: Decodable, Identifiable {
    struct Feed: Decodable {
        let stories: [NativeStory]
    }

    let id: UUID
    let expiresAt: String

    var expiration: Date? {
        (try? Date(expiresAt, strategy: .iso8601.time(includingFractionalSeconds: true)))
            ?? (try? Date(expiresAt, strategy: .iso8601))
    }
}

enum NativeStoryError: LocalizedError {
    case camera, permission, invalidVideo, fileSize

    var errorDescription: String? {
        switch self {
        case .camera: "Не удалось открыть камеру или завершить запись. Попробуйте ещё раз."
        case .permission: "Разрешите Rollapp доступ к камере и микрофону в настройках устройства."
        case .invalidVideo: "Не удалось открыть видео. Выберите другое видео MP4 или MOV."
        case .fileSize: "Выберите видео не больше 25 МБ."
        }
    }
}

final class NativeStoryFile: Transferable, Sendable {
    static let maximumBytes = 25 * 1024 * 1024
    static let maximumDuration = CMTime(seconds: 60, preferredTimescale: 600)

    let url: URL
    let contentType: String

    init(quickTime: Bool) {
        let directory = FileManager.default.temporaryDirectory
        url = directory.appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(quickTime ? "mov" : "mp4")
        contentType = quickTime ? "video/quicktime" : "video/mp4"
    }

    deinit {
        try? FileManager.default.removeItem(at: url)
    }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in
            try copyImport(received.file)
        }
    }

    static func copyImport(_ source: URL) throws -> NativeStoryFile {
        try checkSize(source)
        let type = UTType(filenameExtension: source.pathExtension)
        guard type == .quickTimeMovie || type == .mpeg4Movie
                || source.pathExtension.lowercased() == "m4v" else { throw NativeStoryError.invalidVideo }
        let file = NativeStoryFile(quickTime: type == .quickTimeMovie)
        try FileManager.default.copyItem(at: source, to: file.url)
        return file
    }

    static func checkSize(_ url: URL) throws {
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let size = values.fileSize, size > 0 else {
            throw NativeStoryError.invalidVideo
        }
        guard size <= maximumBytes else { throw NativeStoryError.fileSize }
    }

    var asset: AVURLAsset {
        AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
    }

    func playbackItem() async throws -> AVPlayerItem {
        let asset = asset
        guard try await !asset.loadTracks(withMediaType: .video).isEmpty else { throw NativeStoryError.invalidVideo }
        let duration = try await asset.load(.duration)
        guard duration.isNumeric, duration > .zero else { throw NativeStoryError.invalidVideo }
        let item = AVPlayerItem(asset: asset)
        if duration > Self.maximumDuration { item.forwardPlaybackEndTime = Self.maximumDuration }
        return item
    }

    func forUpload() async throws -> NativeStoryFile {
        do {
            try Self.checkSize(url)
            return self
        } catch NativeStoryError.fileSize {
            let asset = asset
            let duration = try await asset.load(.duration)
            guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetMediumQuality),
                  duration.isNumeric, duration > .zero else { throw NativeStoryError.invalidVideo }
            let result = NativeStoryFile(quickTime: false)
            exporter.timeRange = CMTimeRange(start: .zero, duration: min(duration, Self.maximumDuration))
            if #available(iOS 18, *) {
                try await exporter.export(to: result.url, as: .mp4)
            } else {
                exporter.outputURL = result.url
                exporter.outputFileType = .mp4
                await exporter.export()
                guard exporter.status == .completed else { throw exporter.error ?? NativeStoryError.invalidVideo }
            }
            try Self.checkSize(result.url)
            return result
        }
    }
}
