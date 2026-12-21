import SwiftUI
import UIKit

/// Offline illustrated edition of the web story. No remote scene or account data.
struct NativeReality: View {
    private struct Chapter: Decodable, Identifiable {
        let id: String
        let title: String
        let text: String
    }

    private static let chapters: [Chapter] = {
        guard let url = Bundle.main.url(forResource: "reality-story", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Chapter].self, from: data)) ?? []
    }()
    private static let poster = Bundle.main.path(forResource: "reference", ofType: "webp")
        .flatMap { UIImage(contentsOfFile: $0) }

    @Environment(\.dismiss) private var dismiss
    @State private var page = 0
    @State private var enlarged = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: RollappStyle.gap) {
                Button { dismiss() } label: { RollappControl(symbol: "arrow.left") }
                    .accessibilityLabel("Назад в приложение")
                    .keyboardShortcut(.cancelAction)
                Text("Природа реальности").font(RollappStyle.font(18, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
            }.padding(.horizontal, 16).padding(.top, 8)
            if let poster = Self.poster, !Self.chapters.isEmpty {
                GeometryReader { geo in
                    let wide = geo.size.width > geo.size.height * 1.25
                    let layout = wide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: 16))
                    layout {
                        Button { enlarged = true } label: {
                            Image(uiImage: poster).resizable().scaledToFit()
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                        .frame(maxWidth: wide ? geo.size.width * 0.5 : .infinity,
                               maxHeight: wide ? .infinity : geo.size.height * 0.46)
                        .accessibilityLabel("Увеличить иллюстрацию Дворцовой площади")
                        TabView(selection: $page) {
                            ForEach(Self.chapters.indices, id: \.self) { index in
                                chapter(Self.chapters[index]).tag(index)
                            }
                        }
                        .tabViewStyle(.page(indexDisplayMode: .never))
                    }
                }
                .padding(16)
                RollappSheetFooter(maximumWidth: RollappStyle.formWidth) {
                    Button { page -= 1 } label: { RollappControl(symbol: "chevron.left") }
                        .accessibilityLabel("Предыдущая глава").disabled(page == 0)
                    Menu {
                        ForEach(Self.chapters.indices, id: \.self) { index in
                            Button(Self.chapters[index].title) { page = index }
                        }
                    } label: {
                        Text("Глава \(page + 1) из \(Self.chapters.count)")
                            .font(RollappStyle.font(18))
                            .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                            .background(RollappStyle.card, in: Capsule())
                            .overlay(Capsule().strokeBorder(RollappStyle.border))
                    }
                    Button {
                        if page + 1 == Self.chapters.count { dismiss() }
                        else { page += 1 }
                    } label: {
                        RollappControl(symbol: page + 1 == Self.chapters.count ? "checkmark" : "chevron.right", prominent: true)
                    }
                    .accessibilityLabel(page + 1 == Self.chapters.count ? "Завершить" : "Следующая глава")
                }
                .fullScreenCover(isPresented: $enlarged) {
                    ZStack(alignment: .topTrailing) {
                        Color.black.ignoresSafeArea()
                        Image(uiImage: poster).resizable().scaledToFit()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .accessibilityLabel("Дворцовая площадь")
                        Button { enlarged = false } label: { RollappControl(symbol: "xmark") }
                            .accessibilityLabel("Закрыть иллюстрацию").padding(16)
                    }.buttonStyle(.plain)
                }
            } else {
                ContentUnavailableView("Не удалось открыть историю", systemImage: "book.closed")
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.background.ignoresSafeArea())
    }

    private func chapter(_ item: Chapter) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(item.title).font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                Text(item.text).font(RollappStyle.font(18)).lineSpacing(6)
            }
            .frame(maxWidth: RollappStyle.formWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}
