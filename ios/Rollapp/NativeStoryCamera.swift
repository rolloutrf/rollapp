import AVFoundation
import SwiftUI
import UIKit

final class NativeStoryCamera: NSObject, AVCaptureFileOutputRecordingDelegate, @unchecked Sendable {
    let session = AVCaptureSession()
    let device: AVCaptureDevice
    private let queue = DispatchQueue(label: "rf.rollapp.story-camera")
    private let movie = AVCaptureMovieFileOutput()
    private let file = NativeStoryFile(quickTime: true)
    private let started: @MainActor () -> Void
    private let completed: @MainActor (Result<NativeStoryFile, Error>) -> Void
    private var stopRequested = false
    // The capture queue owns this lifetime until the movie delegate finishes writing.
    private var recordingOwner: NativeStoryCamera?

    init(device: AVCaptureDevice, started: @escaping @MainActor () -> Void,
         completed: @escaping @MainActor (Result<NativeStoryFile, Error>) -> Void) {
        self.device = device
        self.started = started
        self.completed = completed
    }

    @MainActor static func authorize() async throws {
        for media in [AVMediaType.video, .audio] {
            try Task.checkCancellation()
            switch AVCaptureDevice.authorizationStatus(for: media) {
            case .authorized: break
            case .notDetermined:
                guard await AVCaptureDevice.requestAccess(for: media) else { throw NativeStoryError.permission }
            default: throw NativeStoryError.permission
            }
        }
        try Task.checkCancellation()
    }

    @MainActor func start() {
        let rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        let angle = rotation.videoRotationAngleForHorizonLevelCapture
        queue.async {
            do {
                try self.configure(captureAngle: angle)
                self.session.startRunning()
                guard self.session.isRunning else { throw NativeStoryError.camera }
                self.recordingOwner = self
                self.movie.startRecording(to: self.file.url, recordingDelegate: self)
            } catch {
                self.finish(.failure(error))
            }
        }
    }

    func stop() {
        queue.async {
            self.stopRequested = true
            if self.movie.isRecording { self.movie.stopRecording() }
        }
    }

    private func configure(captureAngle: CGFloat) throws {
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
        guard let microphone = AVCaptureDevice.default(for: .audio) else { throw NativeStoryError.camera }
        for source in [device, microphone] {
            let input = try AVCaptureDeviceInput(device: source)
            guard session.canAddInput(input) else { throw NativeStoryError.camera }
            session.addInput(input)
        }
        guard session.canAddOutput(movie) else { throw NativeStoryError.camera }
        session.addOutput(movie)
        guard let video = movie.connection(with: .video) else { throw NativeStoryError.camera }
        if video.isVideoRotationAngleSupported(captureAngle) { video.videoRotationAngle = captureAngle }
        if movie.availableVideoCodecTypes.contains(.h264) {
            movie.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.h264], for: video)
        }
        movie.maxRecordedDuration = NativeStoryFile.maximumDuration
    }

    func fileOutput(_ output: AVCaptureFileOutput, didStartRecordingTo fileURL: URL,
                    from connections: [AVCaptureConnection]) {
        queue.async {
            if self.stopRequested {
                if self.movie.isRecording { self.movie.stopRecording() }
            } else {
                Task { @MainActor in self.started() }
            }
        }
    }

    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL,
                    from connections: [AVCaptureConnection], error: Error?) {
        let info = (error as NSError?)?.userInfo
        let success = error == nil || info?[AVErrorRecordingSuccessfullyFinishedKey] as? Bool == true
        queue.async {
            self.finish(success ? .success(self.file) : .failure(NativeStoryError.camera))
        }
    }

    private func finish(_ result: Result<NativeStoryFile, Error>) {
        if session.isRunning { session.stopRunning() }
        recordingOwner = nil
        Task { @MainActor in completed(result) }
    }
}

struct NativeStoryCameraPreview: UIViewRepresentable {
    let camera: NativeStoryCamera

    final class Preview: UIView {
        private var rotation: AVCaptureDevice.RotationCoordinator?
        private var observation: NSKeyValueObservation?
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

        func connect(_ camera: NativeStoryCamera) {
            previewLayer.session = camera.session
            let rotation = AVCaptureDevice.RotationCoordinator(device: camera.device, previewLayer: previewLayer)
            self.rotation = rotation
            observation = rotation.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) {
                [weak self] _, _ in self?.updateRotation()
            }
        }

        func disconnect() {
            observation = nil
            rotation = nil
            previewLayer.session = nil
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            updateRotation()
        }

        private func updateRotation() {
            guard let angle = rotation?.videoRotationAngleForHorizonLevelPreview,
                  let connection = previewLayer.connection, connection.isVideoRotationAngleSupported(angle) else { return }
            connection.videoRotationAngle = angle
        }
    }

    func makeUIView(context: Context) -> Preview {
        let view = Preview()
        view.previewLayer.videoGravity = .resizeAspect
        view.connect(camera)
        return view
    }

    func updateUIView(_ view: Preview, context: Context) {}

    static func dismantleUIView(_ view: Preview, coordinator: ()) {
        view.disconnect()
    }
}
