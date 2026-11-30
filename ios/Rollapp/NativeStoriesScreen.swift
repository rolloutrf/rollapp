import AVKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct NativeStoryAvatar: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let account: RollappAccount
    let openProfile: () -> Void

    @State private var stories: [NativeStory] = []
    @State private var loadError: String?
    @State private var refreshToken = UUID()
    @State private var showing = false
    @State private var startingStory: UUID?
    @State private var editProfileOnDismiss = false

    var body: some View {
        Button {
            removeExpired()
            startingStory = stories.first?.id
            showing = true
        } label: {
            AvatarImage(account: account, size: 32)
                .frame(width: RollappStyle.control, height: RollappStyle.control)
                .overlay(Circle().strokeBorder(stories.isEmpty ? Color.clear
                    : Color(red: 249 / 255, green: 115 / 255, blue: 22 / 255), lineWidth: 3))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(stories.isEmpty ? "Записать сторис" : "Посмотреть или добавить сторис")
        .fullScreenCover(isPresented: $showing, onDismiss: {
            if editProfileOnDismiss {
                editProfileOnDismiss = false
                openProfile()
            }
        }) {
            NativeStoriesScreen(account: account, stories: stories, startingStory: startingStory, loadError: loadError,
                                openProfile: { editProfileOnDismiss = true },
                                refresh: { refreshToken = UUID() })
        }
        .task(id: refreshToken) {
            while !Task.isCancelled {
                await load()
                do { try await Task.sleep(for: .seconds(60)) }
                catch { break }
            }
        }
        .task(id: stories.compactMap(\.expiration).min()) {
            guard let soonest = stories.compactMap(\.expiration).min() else { return }
            do { try await Task.sleep(for: .seconds(max(0, soonest.timeIntervalSinceNow))) }
            catch { return }
            removeExpired()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                removeExpired()
                refreshToken = UUID()
            }
        }
    }

    private func removeExpired() {
        let now = Date()
        stories.removeAll { ($0.expiration ?? .distantPast) <= now }
    }

    private func load() async {
        do {
            let username = account.username.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? account.username
            let data = try await store.nativeData(path: "/api/stories/users/\(username)", expectedAccountID: account.id)
            let feed = try JSONDecoder().decode(NativeStory.Feed.self, from: data)
            try Task.checkCancellation()
            stories = feed.stories
            removeExpired()
            loadError = nil
        } catch is CancellationError {
            return
        } catch {
            removeExpired()
            loadError = error.localizedDescription
        }
    }
}

private struct NativeStoriesScreen: View {
    private enum Work { case authorizing, starting, finishing, importing, publishing }

    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    let account: RollappAccount
    let stories: [NativeStory]
    let loadError: String?
    let openProfile: () -> Void
    let refresh: () -> Void

    @State private var composing: Bool
    @State private var selectedID: UUID?
    @State private var work: Work?
    @State private var camera: NativeStoryCamera?
    @State private var approvedToStart = false
    @State private var recordingSince: Date?
    @State private var preparation: Task<Void, Never>?
    @State private var draft: Playback?
    @State private var playing: Playback?
    @State private var error: String?
    @State private var showingPhotos = false
    @State private var showingFiles = false
    @State private var photoSelection: PhotosPickerItem?

    init(account: RollappAccount, stories: [NativeStory], startingStory: UUID?, loadError: String?,
         openProfile: @escaping () -> Void, refresh: @escaping () -> Void) {
        self.account = account
        self.stories = stories
        self.loadError = loadError
        self.openProfile = openProfile
        self.refresh = refresh
        _composing = State(initialValue: startingStory == nil)
        _selectedID = State(initialValue: startingStory)
    }

    private struct Playback {
        let file: NativeStoryFile
        let player: AVPlayer

        init(file: NativeStoryFile) async throws {
            self.file = file
            let item = try await file.playbackItem()
            player = AVPlayer(playerItem: item)
            player.allowsExternalPlayback = false
        }
    }

    private var selection: Int? { stories.firstIndex { $0.id == selectedID } }
    private var recording: Bool { recordingSince != nil }
    private var title: String { composing ? "Новая сторис" : "Сторис · \(account.name)" }
    private var description: String {
        composing ? "До 60 секунд · исчезнет через 24 часа · видна всем"
            : "Доступна в течение 24 часов после публикации"
    }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            let width = wide ? 384 : geometry.size.width
            let height = max(120, min((width - 32) * 16 / 9, geometry.size.height * 0.55))
            ZStack(alignment: wide ? .trailing : .bottom) {
                Color.black.opacity(0.4).ignoresSafeArea()
                    .onTapGesture { dismiss() }
                    .accessibilityHidden(true)
                VStack(spacing: 0) {
                    header
                        .padding(.horizontal, 16)
                        .padding(.vertical, 16)
                    ScrollView {
                        VStack(spacing: 16) {
                            if let message = error ?? loadError {
                                Text(message)
                                    .foregroundStyle(RollappStyle.muted)
                                    .accessibilityIdentifier("story-error")
                            }
                            if composing { composer(height: height) }
                            else { viewer(height: height) }
                        }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 12)
                        .frame(maxWidth: .infinity)
                    }
                    .rollappTransparentScrollEdge()
                    footer
                        .padding(16)
                }
                .frame(width: width, height: wide ? geometry.size.height : min(geometry.size.height, height + 245))
                .background {
                    if wide {
                        RollappStyle.background.ignoresSafeArea(.container, edges: .vertical)
                    } else {
                        RollappStyle.background
                            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 20, topTrailingRadius: 20))
                            .ignoresSafeArea(.container, edges: .bottom)
                    }
                }
                .accessibilityAddTraits(.isModal)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .presentationBackground(.clear)
        .font(RollappStyle.font(18))
        .foregroundStyle(RollappStyle.foreground)
        .photosPicker(isPresented: $showingPhotos, selection: $photoSelection, matching: .videos,
                      preferredItemEncoding: .current)
        .fileImporter(isPresented: $showingFiles, allowedContentTypes: [.movie]) { result in
            importVideo {
                let url = try result.get()
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                return try await Task.detached(priority: .userInitiated) {
                    try NativeStoryFile.copyImport(url)
                }.value
            }
        }
        .onChange(of: photoSelection) { _, photo in
            guard let photo else { return }
            photoSelection = nil
            importVideo { try await photo.loadTransferable(type: NativeStoryFile.self) }
        }
        .onChange(of: stories.map(\.id)) { oldIDs, newIDs in
            guard !composing, selectedID.map(newIDs.contains) != true else { return }
            playing?.player.pause()
            playing = nil
            let previousPosition = selectedID.flatMap { oldIDs.firstIndex(of: $0) } ?? 0
            selectedID = newIDs.isEmpty ? nil : newIDs[min(previousPosition, newIDs.count - 1)]
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                startCameraIfReady()
            } else {
                playing?.player.pause()
                draft?.player.pause()
                if camera != nil, work != .finishing { stopCamera() }
                if phase == .background, work == .authorizing { cancelPreparation() }
            }
        }
        .onDisappear {
            cancelPreparation()
            camera?.stop()
            camera = nil
            playing?.player.pause()
            draft?.player.pause()
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(RollappStyle.font(18, weight: 600))
                .accessibilityAddTraits(.isHeader)
            Text(description).font(RollappStyle.font(13))
                .foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func viewer(height: CGFloat) -> some View {
        if let selection {
            let story = stories[selection]
            ZStack {
                Color.black
                if let playing {
                    NativeStoryPlayer(player: playing.player)
                        .accessibilityIdentifier("story-player")
                        .onReceive(NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification,
                                                                       object: playing.player.currentItem)) { _ in
                            move(by: 1)
                        }
                } else if error == nil {
                    ProgressView().accessibilityLabel("Загрузка сторис")
                }
            }
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .task(id: story.id) {
                playing?.player.pause()
                playing = nil
                error = nil
                do {
                    let file = try await store.storyVideo(story.id, accountID: account.id)
                    let playback = try await Playback(file: file)
                    try Task.checkCancellation()
                    guard story.expiration ?? .distantPast > Date() else {
                        refresh()
                        return
                    }
                    playing = playback
                    if scenePhase == .active { playback.player.play() }
                } catch is CancellationError {
                    return
                } catch {
                    guard !Task.isCancelled else { return }
                    self.error = error.localizedDescription
                }
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: RollappStyle.gap) { navigationActions(index: selection) }
                VStack(spacing: RollappStyle.gap) { navigationActions(index: selection) }
            }
        } else {
            Text("Активных сторис пока нет.")
        }
    }

    @ViewBuilder private func navigationActions(index: Int) -> some View {
        Button("Предыдущая") { move(by: -1) }
            .buttonStyle(RollappPageActionStyle())
            .disabled(index == 0)
        Text("\(index + 1) / \(stories.count)")
            .font(RollappStyle.font(13))
            .foregroundStyle(RollappStyle.muted)
            .accessibilityIdentifier("story-count")
        Button("Следующая") { move(by: 1) }
            .buttonStyle(RollappPageActionStyle())
            .disabled(index + 1 == stories.count)
    }

    private func move(by offset: Int) {
        guard let selection, stories.indices.contains(selection + offset) else { return }
        playing?.player.pause()
        playing = nil
        selectedID = stories[selection + offset].id
    }

    private func composer(height: CGFloat) -> some View {
        VStack(spacing: 12) {
            Group {
                if let draft {
                    NativeStoryPlayer(player: draft.player)
                        .background(.black)
                        .accessibilityIdentifier("story-preview")
                } else if let camera {
                    NativeStoryCameraPreview(camera: camera)
                        .background(.black)
                        .accessibilityHidden(true)
                } else {
                    VStack(spacing: RollappStyle.gap) {
                        RollappGlyph(symbol: "camera").accessibilityHidden(true)
                        Text("Камера включится после нажатия «Записать»")
                    }
                    .multilineTextAlignment(.center)
                    .foregroundStyle(RollappStyle.muted)
                    .padding(16)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(RollappStyle.secondary)
                }
            }
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            if let recordingSince {
                TimelineView(.periodic(from: recordingSince, by: 1)) { context in
                    let seconds = min(60, max(0, Int(context.date.timeIntervalSince(recordingSince))))
                    Text(String(format: "%02d / 60 сек", seconds)).monospacedDigit()
                }
            } else if draft != nil {
                Text("Предпросмотр · опубликуются первые 60 секунд")
            } else {
                Text("Нажмите «Записать», когда будете готовы")
            }
        }
        .multilineTextAlignment(.center)
    }

    private var primaryTitle: String {
        if !composing { return "Добавить сторис" }
        if recording { return "Остановить" }
        switch work {
        case .authorizing, .starting: return "Открываем камеру…"
        case .finishing: return "Сохраняем запись…"
        case .importing: return "Открываем видео…"
        case .publishing: return "Публикуем…"
        case nil: return draft == nil ? "Записать" : "Опубликовать"
        }
    }

    private var footer: some View {
        HStack(spacing: RollappStyle.gap) {
            Button { dismiss() } label: {
                RollappControl(symbol: "xmark")
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Закрыть сторис")
            Button {
                if !composing {
                    playing?.player.pause()
                    playing = nil
                    error = nil
                    composing = true
                } else if recording {
                    stopCamera()
                } else if let draft {
                    publish(draft)
                } else {
                    authorizeCamera()
                }
            } label: {
                Text(primaryTitle).font(RollappStyle.font(18))
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .disabled(work != nil)
            if composing && !recording {
                if let draft {
                    Button {
                        draft.player.pause()
                        self.draft = nil
                        error = nil
                    } label: { RollappControl(symbol: "arrow.counterclockwise") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Перезаписать")
                    .disabled(work != nil)
                } else {
                    Menu {
                        Button("Из медиатеки") { showingPhotos = true }
                        Button("Из файлов") { showingFiles = true }
                    } label: { RollappControl(symbol: "square.and.arrow.up") }
                    .accessibilityLabel("Выбрать видео")
                    .disabled(work != nil)
                }
            }
            if !recording {
                Button {
                    openProfile()
                    dismiss()
                } label: { RollappControl(symbol: "gearshape") }
                .buttonStyle(.plain)
                .accessibilityLabel("Редактировать профиль")
                .disabled(work != nil)
            }
        }
    }

    private func authorizeCamera() {
        error = nil
        work = .authorizing
        preparation = Task {
            do {
                try await NativeStoryCamera.authorize()
                guard work == .authorizing else { return }
                approvedToStart = true
                startCameraIfReady()
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled else { return }
                work = nil
                self.error = error.localizedDescription
            }
        }
    }

    private func startCameraIfReady() {
        guard scenePhase == .active, approvedToStart, work == .authorizing else { return }
        approvedToStart = false
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
                ?? AVCaptureDevice.default(for: .video) else {
            work = nil
            error = NativeStoryError.camera.localizedDescription
            return
        }
        work = .starting
        camera = NativeStoryCamera(device: device) {
            guard camera != nil, work == .starting else { return }
            work = nil
            recordingSince = Date()
        } completed: { result in
            guard camera != nil else { return }
            camera = nil
            recordingSince = nil
            importVideo { try result.get() }
        }
        camera?.start()
    }

    private func stopCamera() {
        work = .finishing
        recordingSince = nil
        camera?.stop()
    }

    private func cancelPreparation() {
        preparation?.cancel()
        if work == .authorizing || work == .importing { work = nil }
        approvedToStart = false
    }

    private func importVideo(_ load: @escaping @MainActor () async throws -> NativeStoryFile?) {
        error = nil
        work = .importing
        preparation = Task {
            do {
                guard let file = try await load() else { throw NativeStoryError.invalidVideo }
                let playback = try await Playback(file: file)
                try Task.checkCancellation()
                draft = playback
                work = nil
            } catch is CancellationError {
                if !Task.isCancelled { work = nil }
            } catch {
                guard !Task.isCancelled else { return }
                work = nil
                self.error = error.localizedDescription
            }
        }
    }

    private func publish(_ draft: Playback) {
        draft.player.pause()
        work = .publishing
        error = nil
        Task {
            do {
                let file = try await draft.file.forUpload()
                try await store.publishStory(file, accountID: account.id)
                refresh()
                if work == .publishing { dismiss() }
            } catch {
                self.error = error.localizedDescription
                work = nil
            }
        }
    }
}

private struct NativeStoryPlayer: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.allowsPictureInPicturePlayback = false
        controller.player = player
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        if controller.player !== player { controller.player = player }
    }

    static func dismantleUIViewController(_ controller: AVPlayerViewController, coordinator: ()) {
        controller.player?.pause()
        controller.player = nil
    }
}
