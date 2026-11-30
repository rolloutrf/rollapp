import SwiftUI

// These five values match the journal and selected-tile palette in shared/modules/profile/profile-mood.js.
enum NativeProfileMood: Int, CaseIterable, Decodable {
    case veryLow = 1, low, neutral, good, great

    var title: String {
        switch self {
        case .veryLow: "Очень плохо"
        case .low: "Плохо"
        case .neutral: "Нейтрально"
        case .good: "Хорошо"
        case .great: "Отлично"
        }
    }

    var color: Color {
        let rgb: UInt32
        switch self {
        case .veryLow: rgb = 0xd86e9c
        case .low: rgb = 0x7799ed
        case .neutral: rgb = 0x929cae
        case .good: rgb = 0x42bf9d
        case .great: rgb = 0xf2b84e
        }
        return Color(red: Double((rgb >> 16) & 255) / 255,
                     green: Double((rgb >> 8) & 255) / 255,
                     blue: Double(rgb & 255) / 255)
    }
}

struct NativeMoodJournal: Decodable {
    struct Entry: Decodable, Identifiable {
        let id: String
        let level: NativeProfileMood
        let recordedAt: String

        var recordedDate: Date? {
            (try? Date(recordedAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
                ?? (try? Date(recordedAt, strategy: .iso8601))
        }
    }

    let level: Int?
    let publicMood: Int?
    var entries: [Entry]
    var nextBefore: String?

    mutating func append(page: Self) {
        var seen = Set(entries.map(\.id))
        entries.append(contentsOf: page.entries.filter { seen.insert($0.id).inserted })
        nextBefore = page.nextBefore == nextBefore ? nil : page.nextBefore
    }
}

struct NativeProfileMoodScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let accountID: String

    private enum Operation { case load, save, earlier }
    private struct Failure {
        let operation: Operation
        let message: String
    }
    private struct Submission {
        let mood: NativeProfileMood
        let id = UUID()
    }

    @State private var journal: NativeMoodJournal?
    @State private var choice: NativeProfileMood?
    @State private var pending: Submission?
    @State private var operation: Operation?
    @State private var failure: Failure?
    @State private var request: Task<Void, Never>?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let journal {
                    scale
                    Divider()
                    history(journal)
                } else if let failure {
                    VStack(alignment: .leading, spacing: 8) {
                        errorMessage(failure.message)
                        Button("Повторить") { start(.load) }
                            .buttonStyle(RollappPageActionStyle())
                    }
                } else {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text("Загружаем настроение…").font(RollappStyle.font(18))
                    }
                }
            }
            .frame(maxWidth: 688, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationBarBackButtonHidden()
        .toolbar(.hidden, for: .navigationBar)
        .interactiveDismissDisabled(operation == .save)
        .onAppear {
            if journal == nil, failure == nil { start(.load) }
        }
        .onDisappear {
            request?.cancel()
            request = nil
            operation = nil
        }
    }

    private var header: some View {
        Text("Настроение")
            .font(RollappStyle.font(24, weight: 600))
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: 688, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 8)
            .frame(maxWidth: .infinity)
    }

    private var scale: some View {
        VStack(alignment: .leading, spacing: 4) {
            title("Как вы сейчас?")
                .padding(.bottom, 12)
            HStack(spacing: 0) {
                ForEach(NativeProfileMood.allCases, id: \.self) { mood in
                    Button {
                        choice = mood
                        if failure?.operation == .save { failure = nil }
                    } label: {
                        ZStack {
                            Circle().fill(RollappStyle.background).frame(width: 24, height: 24)
                            Circle().fill(mood.color).frame(width: 16, height: 16)
                            if choice == mood {
                                Circle().strokeBorder(mood.color, lineWidth: 2).frame(width: 28, height: 28)
                            }
                        }
                        .frame(width: RollappStyle.control, height: RollappStyle.control)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(mood.title)
                    .accessibilityAddTraits(choice == mood ? .isSelected : [])
                    .frame(maxWidth: .infinity)
                }
            }
            .background {
                GeometryReader { geometry in
                    LinearGradient(colors: NativeProfileMood.allCases.map(\.color), startPoint: .leading, endPoint: .trailing)
                        .frame(width: geometry.size.width * 0.8, height: 2)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .accessibilityHidden(true)
            }
            .disabled(operation != nil)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Шкала настроения")

            HStack(spacing: 8) {
                Text(NativeProfileMood.veryLow.title).frame(maxWidth: .infinity, alignment: .leading)
                if let choice, choice != .veryLow, choice != .great {
                    Text(choice.title).foregroundStyle(RollappStyle.foreground)
                }
                Text(NativeProfileMood.great.title).frame(maxWidth: .infinity, alignment: .trailing)
            }
            .font(RollappStyle.font(13))
            .foregroundStyle(RollappStyle.muted)
            .accessibilityHidden(true)
            if let failure, failure.operation == .save {
                errorMessage(failure.message).padding(.top, 8)
            }
        }
    }

    private func history(_ journal: NativeMoodJournal) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            title("Журнал настроения")
            if journal.entries.isEmpty {
                Text("Здесь появятся ваши отметки с датой и временем.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            } else {
                LazyVStack(spacing: 0) {
                    ForEach(journal.entries) { entry in
                        if entry.id != journal.entries.first?.id { Divider().accessibilityHidden(true) }
                        historyRow(entry)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Отметки настроения")
            }
            if journal.nextBefore != nil {
                Button(operation == .earlier ? "Загружаем…" : "Показать предыдущие") { start(.earlier) }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .disabled(operation != nil)
            }
            if let failure, failure.operation == .earlier { errorMessage(failure.message) }
        }
    }

    private func historyRow(_ entry: NativeMoodJournal.Entry) -> some View {
        let mood = HStack(spacing: 8) {
            Circle().fill(entry.level.color).frame(width: 10, height: 10).accessibilityHidden(true)
            Text(entry.level.title).font(RollappStyle.font(18))
        }
        let date = Text(entry.recordedDate?.formatted(.dateTime.day().month(.abbreviated).year().hour().minute()
            .locale(Locale(identifier: "ru_RU"))) ?? entry.recordedAt)
            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { mood; Spacer(minLength: 0); date }
            VStack(alignment: .leading, spacing: 4) { mood; date }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: operation != .save) }
                .buttonStyle(.plain)
                .accessibilityLabel("Назад")
                .disabled(operation == .save)
            Button(operation == .save ? "Сохраняем…" : "Сохранить настроение") { start(.save) }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(journal == nil || choice == nil || operation != nil || store.isRefreshing || store.isSaving)
        }
        .frame(maxWidth: 688)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
    }

    private func title(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func errorMessage(_ message: String) -> some View {
        Text(message).font(RollappStyle.font(16)).foregroundStyle(.red)
    }

    private func start(_ next: Operation) {
        guard operation == nil else { return }
        let cursor = journal?.nextBefore
        if next == .earlier, cursor == nil { return }
        if next == .save {
            guard journal != nil, let choice else { return }
            if pending?.mood != choice { pending = Submission(mood: choice) }
        }
        let submission = pending
        operation = next
        failure = nil
        request = Task {
            defer {
                if !Task.isCancelled {
                    operation = nil
                    request = nil
                }
            }
            do {
                if next == .save, let submission {
                    let saved = try await store.saveNativeProfileMood(submission.mood, requestID: submission.id, accountID: accountID)
                    try Task.checkCancellation()
                    journal = saved
                    pending = nil
                    choice = nil
                    AccessibilityNotification.Announcement("Отметка добавлена в журнал").post()
                } else {
                    let page = try await store.nativeProfileMood(before: next == .earlier ? cursor : nil, accountID: accountID)
                    try Task.checkCancellation()
                    if next == .earlier { journal?.append(page: page) } else { journal = page }
                }
            } catch is CancellationError {
                return
            } catch {
                if !Task.isCancelled { failure = Failure(operation: next, message: error.localizedDescription) }
            }
        }
    }
}
