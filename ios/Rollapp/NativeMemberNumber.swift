import SwiftUI

struct NativeMemberNumberReceipt: Decodable {
    let number: String?
    let receiptHash: String?
    let chainStatus: String?
    let chainTransaction: String?

    static func validated(_ number: String?) -> String? {
        guard let number, number.utf8.count == 5,
              number.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        return number
    }

    var tonStatus: String {
        switch chainStatus {
        case "confirmed": "подтверждено"
        case "failed": "требуется проверка"
        default: "ожидает подтверждения"
        }
    }
}

struct NativeMemberNumberBoard: View {
    static let digitCount = 5
    let number: String?
    var frame = 0
    var settledDigits = ""
    var framed = false
    @State private var measuredWidth: CGFloat = 320

    var body: some View {
        let inset = framed ? min(16, max(8, measuredWidth * 0.02)) : 0
        let gap = min(10, max(4, measuredWidth * 0.0125))
        let characters = Array(number ?? settledDigits)
        HStack(spacing: gap) {
            ForEach(0..<Self.digitCount, id: \.self) { index in
                let digit = index < characters.count ? String(characters[index])
                    : frame == 0 ? "–" : String((frame + index * 3) % 10)
                NativeMemberNumberCell(digit: digit, fontSize: max(1, (measuredWidth - 2 * inset) * 0.13),
                                       moving: number == nil && frame > 0, delay: index * 5)
                    .aspectRatio(4.0 / 5.0, contentMode: .fit)
            }
        }
        .padding(inset)
        .frame(maxWidth: framed ? 544 : .infinity)
        .background {
            if framed {
                RoundedRectangle(cornerRadius: 14)
                    .fill(.linearGradient(colors: [memberColor(0x292724), memberColor(0x141312)],
                                          startPoint: .top, endPoint: .bottom))
                    .strokeBorder(memberColor(0x44403a))
                    .shadow(color: .black.opacity(0.2), radius: 12, y: 8)
            }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { measuredWidth = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(number.map { "Ваш номер — #\($0)" } ?? "")
        .accessibilityAddTraits(.isImage)
        .accessibilityHidden(number == nil)
        .accessibilityIdentifier("native-member-number-board")
    }
}

private struct NativeMemberNumberCell: View {
    let digit: String
    let fontSize: CGFloat
    let moving: Bool
    let delay: Int
    @State private var shown: String?
    @State private var previous: String?
    @State private var upperAngle: Double = 0
    @State private var lowerAngle: Double = 90
    @State private var turn = false

    var body: some View {
        GeometryReader { geometry in
            let size = geometry.size
            let current = shown ?? digit
            ZStack {
                memberColor(0x0d0c0b)
                face(current, top: true, size: size)
                face(turn ? previous ?? current : current, top: false, size: size)
                if turn, let previous {
                    face(current, top: false, size: size, angle: lowerAngle)
                    face(previous, top: true, size: size, angle: upperAngle)
                }
                HStack {
                    hinge
                    Spacer()
                    hinge
                }
                .padding(.horizontal, 1)
            }
        }
        .clipShape(.rect(cornerRadius: 6))
        .shadow(color: .black.opacity(0.5), radius: 2, y: 2)
        .task(id: digit) {
            guard moving, let old = shown, old != digit else {
                shown = digit
                turn = false
                return
            }
            previous = old
            shown = digit
            upperAngle = 0
            lowerAngle = 90
            turn = true
            do {
                try await Task.sleep(for: .milliseconds(delay))
                withAnimation(.easeIn(duration: 0.055)) { upperAngle = -90 }
                try await Task.sleep(for: .milliseconds(55))
                withAnimation(.easeOut(duration: 0.07)) { lowerAngle = 0 }
                try await Task.sleep(for: .milliseconds(70))
                turn = false
            } catch {}
        }
    }

    private func face(_ value: String, top: Bool, size: CGSize, angle: Double = 0) -> some View {
        let colors = top ? [memberColor(0x393530), memberColor(0x2c2824)]
            : [memberColor(0x302b26), memberColor(0x3a352f)]
        let half = max(0, size.height / 2 - 0.5)
        return ZStack {
            LinearGradient(colors: colors, startPoint: .top, endPoint: .bottom)
            Text(value)
                .font(RollappStyle.font(fontSize, weight: 700).monospacedDigit())
                .foregroundStyle(memberColor(0xfff4e5))
                .fixedSize()
                .offset(y: (top ? 1 : -1) * size.height / 4)
        }
        .frame(width: size.width, height: half)
        .clipped()
        .rotation3DEffect(.degrees(angle), axis: (1, 0, 0),
                          anchor: top ? .bottom : .top, perspective: 0.5)
        .frame(width: size.width, height: size.height, alignment: top ? .top : .bottom)
    }

    private var hinge: some View {
        RoundedRectangle(cornerRadius: 1)
            .fill(.linearGradient(colors: [memberColor(0xbd9e77), memberColor(0x68513d),
                                           memberColor(0x29211a), memberColor(0x9b7b57)],
                                  startPoint: .top, endPoint: .bottom))
            .frame(width: 3, height: 6)
    }
}

struct NativeMemberNumberScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reducedMotion
    let accountID: String
    var backLabel = "Назад"
    let onHome: () -> Void

    private struct Draw {
        var frame = 0
        var settled = 0
        var result: NativeMemberNumberReceipt?
    }

    @State private var draw: Draw?
    @State private var receipt: NativeMemberNumberReceipt?
    @State private var failure: String?
    @State private var celebration: Date?

    private var account: RollappAccount? {
        guard case let .signedIn(account) = store.session,
              account.id == accountID, account.accountType == "personal" else { return nil }
        return account
    }

    private var number: String? {
        guard draw == nil else { return nil }
        return receipt?.number ?? NativeMemberNumberReceipt.validated(account?.memberNumber)
    }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ScrollView {
                if let account {
                    VStack(spacing: 24) {
                        RollappProfileHero(account: account, width: width, openProfile: nil) { EmptyView() }
                            .padding(.top, 24)
                        NativeMemberNumberBoard(number: number, frame: draw?.frame ?? 0,
                                                settledDigits: String((draw?.result?.number ?? "").prefix(draw?.settled ?? 0)),
                                                framed: true)
                        if let receipt, number != nil, let hash = receipt.receiptHash {
                            receiptDetails(receipt, hash: hash)
                        }
                        if number == nil {
                            Button(draw == nil ? "Получить номер" : "Подбираем номер…") {
                                draw = Draw()
                                failure = nil
                                Task { await requestNumber() }
                            }
                            .buttonStyle(RollappPageActionStyle(filled: true))
                            .disabled(draw != nil || store.isSaving || store.isRefreshing)
                            .accessibilityIdentifier("native-member-number-draw")
                        }
                        if let failure {
                            Text(failure).font(RollappStyle.font(18)).foregroundStyle(.red)
                                .accessibilityIdentifier("native-member-number-error")
                        }
                        Button("Перейти в Rollapp", action: onHome)
                            .buttonStyle(RollappPageActionStyle())
                            .accessibilityIdentifier("native-member-number-home")
                    }
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: RollappStyle.pageWidth)
                    .padding(.horizontal, RollappStyle.inset(width))
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity)
                }
            }
            .rollappTransparentScrollEdge()
            .safeAreaInset(edge: .top, spacing: 0) {
                Button { dismiss() } label: { RollappControl(symbol: "chevron.left") }
                    .buttonStyle(.plain)
                    .accessibilityLabel(backLabel)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, RollappStyle.chromeInset(width))
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .overlay {
            if !reducedMotion, let celebration {
                NativeMemberNumberConfetti(startedAt: celebration)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                    .task(id: celebration) {
                        do { try await Task.sleep(for: .seconds(2)); self.celebration = nil } catch {}
                    }
            }
        }
        .task(id: number) { await observeReceipt() }
        .task(id: draw != nil) { await animateDraw() }
        .onChange(of: reducedMotion) { _, reduced in
            if reduced, let result = draw?.result { reveal(result, celebrate: false) }
        }
    }

    private func receiptDetails(_ receipt: NativeMemberNumberReceipt, hash: String) -> some View {
        VStack(spacing: RollappStyle.gap) {
            Text("SHA-256 записи: ") + Text(hash).monospaced()
            Text("TON: \(receipt.tonStatus)")
            if let transaction = receipt.chainTransaction {
                Text("Транзакция: ") + Text(transaction).monospaced()
            }
        }
        .font(RollappStyle.font(13))
        .textSelection(.enabled)
        .frame(maxWidth: 544)
    }

    private func observeReceipt() async {
        guard account != nil else { return }
        repeat {
            if let current = try? await store.nativeMemberNumber(accountID: accountID),
               !Task.isCancelled, draw == nil, current.number != nil {
                receipt = current
            }
            guard number != nil else { return }
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
        } while !Task.isCancelled
    }

    private func requestNumber() async {
        do {
            let result = try await store.drawNativeMemberNumber(accountID: accountID)
            if reducedMotion { reveal(result, celebrate: false) }
            else { draw?.result = result }
        } catch is CancellationError {
            draw = nil
        } catch {
            if let recovered = try? await store.nativeMemberNumber(accountID: accountID), recovered.number != nil {
                reveal(recovered, celebrate: false)
            } else {
                draw = nil
                failure = error.localizedDescription
            }
        }
    }

    private func animateDraw() async {
        while draw != nil, !Task.isCancelled {
            do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
            guard var current = draw else { return }
            if let result = current.result,
               reducedMotion || current.settled == NativeMemberNumberBoard.digitCount {
                reveal(result, celebrate: !reducedMotion)
                return
            }
            guard !reducedMotion else { continue }
            if current.result != nil, current.frame >= 7 { current.settled += 1 }
            current.frame += 1
            draw = current
        }
    }

    private func reveal(_ result: NativeMemberNumberReceipt, celebrate: Bool) {
        receipt = result
        draw = nil
        if celebrate { celebration = .now }
        if let number = result.number { AccessibilityNotification.Announcement("Ваш номер — #\(number)").post() }
    }
}

private struct NativeMemberNumberConfetti: View {
    let startedAt: Date
    private let palette = [0xffc12d, 0xff6940, 0xff499f, 0x4debc1, 0x48b9ff, 0xb48aff, 0xfff2c0]

    var body: some View {
        TimelineView(.animation) { timeline in
            Canvas { context, size in
                let elapsed = timeline.date.timeIntervalSince(startedAt)
                for index in 0..<84 {
                    let duration = 2 * (0.65 + Double(index % 9) * 0.025)
                    let progress = (elapsed - Double(index / 2) * 0.006) / duration
                    guard (0...1).contains(progress) else { continue }
                    let direction: CGFloat = index.isMultiple(of: 2) ? 1 : -1
                    let edge = direction > 0 ? 0 : size.width
                    let distance = CGFloat(24 + index * 17 % 57) * 0.01 * size.width
                    let rise = CGFloat(19 + index * 23 % 51) * 0.01 * size.height
                    let fall = CGFloat(12 + index * 29 % 26) * 0.01 * size.height
                    let length = CGFloat(5 + index * 7 % 5)
                    let lift = -rise * sin(.pi * progress) + fall * progress * progress
                    let rect = CGRect(x: -length / 2, y: -length / 2, width: length,
                                      height: index.isMultiple(of: 3) ? length : length * 1.6)
                    var shard = context
                    shard.opacity = max(0, min(1, progress / 0.08, (1 - progress) / 0.24))
                    shard.translateBy(x: edge + direction * distance * progress, y: size.height * 0.72 + lift)
                    shard.rotate(by: .degrees(direction * Double(200 + index * 37 % 470) * progress))
                    shard.fill(index.isMultiple(of: 3) ? Path(ellipseIn: rect) : Path(roundedRect: rect, cornerRadius: 1),
                               with: .color(memberColor(palette[index % palette.count])))
                }
            }
        }
    }
}

private func memberColor(_ rgb: Int) -> Color {
    Color(red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255,
          blue: Double(rgb & 255) / 255)
}
