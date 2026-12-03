import SwiftUI
import UniformTypeIdentifiers

struct NativePlanningCanvasScreen: View {
    @StateObject private var board: NativePlanningCanvasBoard
    let planner: RollappPlanningNavigation?
    let close: () -> Void

    init(accountID: String, canvasID: String?, planner: RollappPlanningNavigation, close: @escaping () -> Void) {
        _board = StateObject(wrappedValue: NativePlanningCanvasBoard(
            sync: NativePlanningCanvasSync(accountID: accountID, canvasID: canvasID)))
        self.planner = planner
        self.close = close
    }

    var body: some View {
        NativeCanvasWorkspace(sync: board.sync, board: board, planner: planner, close: close)
    }
}

private struct NativeCanvasWorkspace: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var sync: NativePlanningCanvasSync
    @ObservedObject var board: NativePlanningCanvasBoard
    let planner: RollappPlanningNavigation?
    let close: () -> Void
    @FocusState private var editing: Bool
    @State private var clear = false
    @State private var showConflict = false
    @State private var importing = false
    @State private var exporting = false
    @State private var exportFile: NativeCanvasFile?
    @State private var fileError: String?
    @State private var leaving = false

    var body: some View {
        withFiles(withDialogs(observe(canvasLayout)))
    }

    private var canvasLayout: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            ZStack {
                NativeCanvasGraph(board: board)
                NativeCanvasInput(board: board)
                editingCard
                chrome(size: geometry.size, wide: wide)
            }
            .overlay(alignment: .bottom) {
                if let planner, board.editor == nil, case let .signedIn(account) = store.session {
                    RollappActionDock(account: account, width: geometry.size.width, planner: planner,
                                      beforeOpening: { board.cancelDrag(); board.endPinch() },
                                      openPlanning: { section in leave { planner.select(section) } }) {
                        backButton
                        if wide { Spacer(minLength: 0) }
                        else { canvasScope }
                    } add: { EmptyView() }
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .clipped()
            .onGeometryChange(for: CGSize.self, of: { $0.size }) { size in
                let firstLayout = board.viewport.size == .zero
                board.viewport.size = size
                if firstLayout, sync.document != nil { board.fitView() }
                if let editor = board.editor,
                   let node = board.document.nodes.first(where: { $0.id == editor.id }) {
                    board.viewport.center = CGPoint(x: node.frame.midX, y: node.frame.midY)
                }
            }
        }
    }

    private func chrome(size: CGSize, wide: Bool) -> some View {
        VStack(spacing: 8) {
            if planner != nil, wide, board.editor == nil, case let .signedIn(account) = store.session {
                RollappPlanningHeader(account: account, width: size.width,
                                      destination: NativePlanningFlow.Destination.canvas(id: sync.canvasID).url, beforeLeaving: leave) {
                    canvasScope
                }
            }
            heading(wide: wide)
            if sync.document != nil, board.editor == nil, !wide { phoneTools }
            if sync.document != nil, board.editor == nil { contextControls }
            if sync.document == nil {
                centered { loadState }
            } else if board.document.nodes.isEmpty {
                centered { welcome(wide: wide) }
            } else {
                Spacer(minLength: 0)
            }
            if wide, size.height > 520, board.editor == nil, !board.document.nodes.isEmpty { miniMap }
            if sync.document != nil { syncActions }
            if planner == nil || board.editor != nil {
                footer(wide: wide)
            } else {
                if sync.document != nil {
                    HStack(spacing: RollappStyle.gap) { zoomControls(wide: wide) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, RollappStyle.chromeInset(size.width))
                }
                Color.clear.frame(height: RollappDockMetrics.rowInset - RollappStyle.gap)
                    .allowsHitTesting(false)
            }
        }
        .padding(.top, planner != nil && wide && board.editor == nil ? 0 : RollappStyle.gap)
        .padding(.bottom, RollappStyle.gap)
    }

    private var canvasScope: some View {
        RollappPlanningScopeLabel(title: sync.title ?? "Холст", symbol: "point.3.connected.trianglepath.dotted")
            .accessibilityLabel("Холст планирования")
    }

    private func centered<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        ViewThatFits(in: .vertical) {
            content().fixedSize(horizontal: false, vertical: true)
            ScrollView { content() }.scrollIndicators(.hidden)
        }
        .padding(.horizontal, 16)
        .frame(maxHeight: .infinity)
    }

    private func observe(_ content: some View) -> some View {
        content.preferredColorScheme(.dark)
        .task { await sync.start(store: store) }
        .onDisappear {
            board.finishEdit()
            sync.stop()
        }
        .onChange(of: sync.remoteGeneration) { old, _ in board.resetForAccountVersion(fit: old == 0) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await sync.refresh(explicit: true) } }
            else {
                board.cancelDrag()
                board.endPinch()
                board.finishEdit()
                sync.flush()
            }
        }
        .onChange(of: board.editor?.id) { _, id in editing = id != nil }
    }

    private func withDialogs(_ content: some View) -> some View {
        content.alert("Очистить весь холст?", isPresented: $clear) {
            Button("Отмена", role: .cancel) {}
            Button("Очистить", role: .destructive) { board.replace(with: .init()) }
        } message: {
            Text("Все узлы и связи исчезнут. Сразу после очистки действие можно отменить.")
        }
        .confirmationDialog("Какую версию холста оставить?", isPresented: $showConflict, titleVisibility: .visible) {
            Button("Скачать JSON", action: export)
            Button("Открыть из аккаунта") { sync.useAccountCanvas() }
            Button("Сохранить эту версию", role: .destructive) { sync.keepLocalCanvas() }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Холст изменился на другом устройстве. Можно скачать текущую версию в JSON перед выбором.")
        }
    }

    private func withFiles(_ content: some View) -> some View {
        content.fileImporter(isPresented: $importing, allowedContentTypes: [.json], onCompletion: handleImport)
        .fileExporter(isPresented: $exporting, document: exportFile, contentType: .json,
                      defaultFilename: "rollapp-canvas-\(Date.now.ISO8601Format().prefix(10))") { result in
            if case let .failure(error) = result { fileError = error.localizedDescription }
        }
        .rollappError($fileError)
    }

    private func heading(wide: Bool) -> some View {
        Group {
            if wide, sync.document != nil, board.editor == nil {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        identity.fixedSize(horizontal: true, vertical: false)
                        Spacer(minLength: 12)
                        toolButtons(wide: true)
                        Spacer(minLength: 0)
                    }
                    VStack(spacing: 8) {
                        identity
                        toolButtons(wide: true)
                    }
                }
            } else {
                identity
            }
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, alignment: wide ? .leading : .center)
    }

    private var identity: some View {
        HStack(spacing: 8) {
            RollappGlyph(symbol: "point.3.connected.trianglepath.dotted")
                .frame(width: 40, height: 40)
                .background(RollappStyle.card, in: Circle())
                .overlay(Circle().strokeBorder(RollappStyle.border))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text("Холст идей").font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                Text(sync.status.label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("planning.canvas.sync")
            }
        }
    }

    private var phoneTools: some View {
        ScrollView(.horizontal) {
            toolButtons(wide: false).padding(.horizontal, 8)
                .frame(minWidth: board.viewport.size.width, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .frame(height: RollappStyle.control)
    }

    private func toolButtons(wide: Bool) -> some View {
        HStack(spacing: wide ? 8 : 4) {
            control("cursorarrow", "Выделение", selected: board.tool == .select) { board.selectTool(.select) }
            control("hand.raised", "Перемещение холста", selected: board.tool == .pan) { board.selectTool(.pan) }
            control("point.3.connected.trianglepath.dotted", "Добавить идею") { board.add(.idea) }
            control("note.text", "Добавить стикер") { board.add(.sticky) }
            control("textformat", "Добавить текст") { board.add(.text) }
            control("link", "Соединить узлы", selected: board.connection != nil, action: board.startConnection)
            if wide {
                control("arrow.uturn.backward", "Отменить", disabled: board.past.isEmpty, action: board.undo)
                control("arrow.uturn.forward", "Повторить", disabled: board.future.isEmpty, action: board.redo)
            }
            Menu {
                Text(sync.status.label)
                if !wide {
                    Button("Отменить", systemImage: "arrow.uturn.backward", action: board.undo).disabled(board.past.isEmpty)
                    Button("Повторить", systemImage: "arrow.uturn.forward", action: board.redo).disabled(board.future.isEmpty)
                }
                if !board.selectedNodes.isEmpty { Button("Дублировать", systemImage: "plus.square.on.square", action: board.duplicate) }
                Button("Экспортировать JSON", systemImage: "square.and.arrow.up", action: export)
                Button("Импортировать JSON", systemImage: "square.and.arrow.down") { importing = true }
                Divider()
                Button("Шаблон майндмэпа", systemImage: "arrow.counterclockwise", action: board.startTemplate)
                Button("Очистить холст", systemImage: "trash", role: .destructive) { clear = true }
                    .disabled(board.document.nodes.isEmpty)
            } label: {
                RollappControl(symbol: "ellipsis", glass: true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Другие действия")
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Инструменты холста")
    }

    @ViewBuilder private var contextControls: some View {
        if let connection = board.connection {
            HStack(spacing: 8) {
                Text(connection == .pick ? "Выберите первый узел" : "Теперь выберите второй узел")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Button("Отмена") { board.connection = nil }.buttonStyle(RollappPageActionStyle())
            }
        } else if !board.selectedNodes.isEmpty || board.selectedEdge != nil {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    if !board.selectedNodes.isEmpty {
                        Text(board.selectedNodes.count == 1 ? "Цвет" : "Выбрано: \(board.selectedNodes.count)")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        ForEach(NativePlanningCanvasDocument.Tone.allCases, id: \.self) { tone in
                            let selected = board.document.nodes.filter { board.selectedNodes.contains($0.id) }
                                .allSatisfy { $0.color == tone }
                            Button { board.changeTone(tone) } label: {
                                ZStack {
                                    Circle().fill(tone.swatch).frame(width: 22, height: 22)
                                    if selected { Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(.black) }
                                }
                                .frame(width: 32, height: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(tone.title)
                            .accessibilityAddTraits(selected ? [.isSelected] : [])
                        }
                    }
                    control("trash", "Удалить выделение", action: board.deleteSelection)
                }
                .padding(.horizontal, 16)
                .frame(minWidth: board.viewport.size.width)
            }
            .scrollIndicators(.hidden)
            .frame(height: RollappStyle.control)
            .accessibilityLabel("Оформление выделения")
        }
    }

    private func footer(wide: Bool) -> some View {
        HStack(spacing: 8) {
            backButton
            Spacer(minLength: 0)
            if board.editor != nil {
                Button("Отмена", action: board.cancelEdit).buttonStyle(RollappPageActionStyle())
                Button("Готово", action: board.finishEdit).buttonStyle(RollappPageActionStyle(filled: true))
            } else if sync.document != nil {
                zoomControls(wide: wide)
            }
        }
        .padding(.horizontal, 16)
    }

    private var backButton: some View {
        control("chevron.left", "Назад", disabled: leaving) { leave(close) }
    }

    @ViewBuilder private func zoomControls(wide: Bool) -> some View {
        if wide { control("minus.magnifyingglass", "Уменьшить") { board.zoom(0.8) } }
        Button("\(Int((board.viewport.scale * 100).rounded()))%") { board.setZoom(1) }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityLabel("Масштаб \(Int((board.viewport.scale * 100).rounded())) процентов. Установить 100 процентов")
        if wide { control("plus.magnifyingglass", "Увеличить") { board.zoom(1.25) } }
        control("viewfinder", "Показать всё", action: board.fitView)
    }

    private func leave(_ action: @escaping () -> Void) {
        guard !leaving else { return }
        leaving = true
        board.finishEdit()
        Task {
            await sync.saveBeforeDismiss()
            action()
        }
    }

    private var editingCard: some View {
        Group {
            if let editor = board.editor, let node = board.document.nodes.first(where: { $0.id == editor.id }) {
                let frame = board.viewport.screen(node.frame)
                let width = min(frame.width, max(125, board.viewport.size.width - 24))
                TextEditor(text: Binding(get: { board.editor?.text ?? "" }, set: { board.editor?.text = $0 }))
                    .font(RollappStyle.font(max(16, 18 * board.viewport.scale), weight: node.kind == .sticky ? 500 : 600))
                    .foregroundStyle(RollappStyle.foreground)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(width: width, height: max(62, frame.height))
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(node.color.swatch, lineWidth: 2))
                    .position(x: frame.midX, y: frame.midY)
                    .focused($editing)
                    .accessibilityLabel(node.kind.title)
                    .accessibilityIdentifier("planning.canvas.node.editor")
                    .onKeyPress(.escape) { board.cancelEdit(); return .handled }
                    .onKeyPress(keys: [.return], phases: .down) { press in
                        guard press.modifiers.contains(.command) else { return .ignored }
                        board.finishEdit()
                        return .handled
                    }
            } else if board.connection == nil,
                      board.selectedNodes.count == 1, let id = board.selectedNodes.first,
                      let node = board.document.nodes.first(where: { $0.id == id && $0.kind == .idea }) {
                let frame = board.viewport.screen(node.frame)
                ForEach(NativePlanningCanvasDocument.Direction.allCases, id: \.self) { direction in
                    let offset = direction.offset
                    Button { board.addBranch(from: node, direction: direction) } label: {
                        Image(systemName: "plus").font(.system(size: 15, weight: .semibold))
                            .frame(width: 30, height: 30)
                            .background(RollappStyle.card, in: Circle())
                            .overlay(Circle().strokeBorder(RollappStyle.border))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .position(x: frame.midX + offset.dx * (frame.width / 2 + 12),
                              y: frame.midY + offset.dy * (frame.height / 2 + 12))
                    .accessibilityLabel(direction.branchLabel)
                }
            }
        }
    }

    private func welcome(wide: Bool) -> some View {
        VStack(spacing: 16) {
            RollappGlyph(symbol: "point.3.connected.trianglepath.dotted").frame(width: wide ? 64 : 54, height: wide ? 64 : 54)
                .foregroundStyle(NativePlanningCanvasDocument.Tone.violet.swatch)
                .background(NativePlanningCanvasDocument.Tone.violet.swatch.opacity(0.18), in: RoundedRectangle(cornerRadius: 18))
                .accessibilityHidden(true)
            Text("Разложите идею по полочкам").font(RollappStyle.font(wide ? 30 : 24, weight: 600)).accessibilityAddTraits(.isHeader)
            Text("Создайте майндмэп, соединяйте мысли и свободно двигайтесь по бесконечному холсту.")
                .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { welcomeActions }
                VStack(spacing: 8) { welcomeActions }
            }
            if wide {
                Text("Два пальца — масштаб · двойное касание — текст")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .multilineTextAlignment(.center)
        .padding(wide ? 34 : 24)
        .frame(maxWidth: 540)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: wide ? 30 : 24))
        .overlay(RoundedRectangle(cornerRadius: wide ? 30 : 24).strokeBorder(RollappStyle.border))
    }

    @ViewBuilder private var welcomeActions: some View {
        Button("Начать с майндмэпа", action: board.startTemplate).buttonStyle(RollappPageActionStyle(filled: true))
        Button("Пустая идея") { board.add(.idea) }.buttonStyle(RollappPageActionStyle())
    }

    @ViewBuilder private var loadState: some View {
        switch sync.status {
        case .failed(let message):
            VStack(spacing: 16) {
                Text(message).font(RollappStyle.font(18)).multilineTextAlignment(.center)
                Button("Повторить") { Task { await sync.retry() } }.buttonStyle(RollappPageActionStyle(filled: true))
            }.padding(.horizontal, 24)
        default:
            ProgressView().accessibilityLabel("Открываем холст")
        }
    }

    @ViewBuilder private var syncActions: some View {
        switch sync.status {
        case .failed(let message):
            VStack(spacing: 8) {
                Text(message).font(RollappStyle.font(13)).multilineTextAlignment(.center)
                Button("Повторить синхронизацию") { Task { await sync.retry() } }.buttonStyle(RollappPageActionStyle())
            }.padding(.horizontal, 16)
        case .conflict:
            Button("Выбрать версию") { showConflict = true }.buttonStyle(RollappPageActionStyle())
        default: EmptyView()
        }
    }

    private var miniMap: some View {
        NativeCanvasMinimap(board: board)
            .frame(width: 160, height: 105)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.horizontal, 16)
    }

    private func control(_ symbol: String, _ name: String, selected: Bool = false, disabled: Bool = false,
                         action: @escaping () -> Void) -> some View {
        Button(action: action) {
            RollappControl(symbol: symbol, prominent: selected, glass: !disabled)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .disabled(disabled)
    }

    private func export() {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        do {
            exportFile = NativeCanvasFile(data: try encoder.encode(board.document))
            exporting = true
        } catch { fileError = error.localizedDescription }
    }

    private func handleImport(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let granted = url.startAccessingSecurityScopedResource()
            defer { if granted { url.stopAccessingSecurityScopedResource() } }
            if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 4_000_000 {
                throw NativePlanningCanvasDocument.InvalidDocument.size
            }
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            board.replace(with: try NativePlanningCanvasDocument.imported(data))
        } catch { fileError = error.localizedDescription }
    }
}

private struct NativeCanvasFile: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    let data: Data

    init(data: Data) { self.data = data }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.data = data
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

private extension NativePlanningCanvasDocument.Tone {
    var swatch: SwiftUI.Color {
        switch self {
        case .violet: Color(red: 139 / 255, green: 92 / 255, blue: 246 / 255)
        case .blue: Color(red: 96 / 255, green: 165 / 255, blue: 250 / 255)
        case .mint: Color(red: 52 / 255, green: 211 / 255, blue: 153 / 255)
        case .amber: Color(red: 251 / 255, green: 191 / 255, blue: 36 / 255)
        case .rose: Color(red: 251 / 255, green: 113 / 255, blue: 133 / 255)
        case .slate: Color(red: 148 / 255, green: 163 / 255, blue: 184 / 255)
        }
    }
}

private extension NativePlanningCanvasDocument.Direction {
    var branchLabel: String {
        switch self {
        case .right: "Добавить ветку справа"
        case .bottom: "Добавить ветку снизу"
        case .left: "Добавить ветку слева"
        case .top: "Добавить ветку сверху"
        }
    }
}

struct NativeCanvasGraph: View {
    @ObservedObject var board: NativePlanningCanvasBoard

    var body: some View {
        let document = board.document
        let viewport = board.viewport
        ZStack {
            Canvas { context, size in
                drawGrid(context, size: size, viewport: viewport)
                let nodes = Dictionary(uniqueKeysWithValues: document.nodes.map { ($0.id, $0) })
                for edge in document.edges {
                    guard let from = nodes[edge.from], let to = nodes[edge.to] else { continue }
                    let selected = edge.id == board.selectedEdge
                    let curve = NativePlanningCanvasDocument.Curve(from: from.frame, to: to.frame)
                    let color = RollappStyle.foreground.opacity(selected ? 0.95 : 0.43)
                    context.stroke(Self.path(curve, viewport: viewport), with: .color(color), lineWidth: selected ? 3.5 : 2)
                    context.fill(Self.arrow(curve, viewport: viewport), with: .color(color))
                }
            }.accessibilityHidden(true)
            ForEach(document.nodes) { node in
                let frame = viewport.screen(node.frame)
                if frame.intersects(CGRect(origin: .zero, size: viewport.size)) {
                    nodeCard(node, selected: board.selectedNodes.contains(node.id))
                        .frame(width: node.frame.width, height: node.frame.height)
                        .scaleEffect(viewport.scale)
                        .position(x: frame.midX, y: frame.midY)
                        .accessibilityHidden(board.editor?.id == node.id)
                }
            }
            if let lasso = board.lasso {
                RoundedRectangle(cornerRadius: 8).fill(RollappStyle.foreground.opacity(0.12))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(RollappStyle.foreground))
                    .frame(width: lasso.width, height: lasso.height)
                    .position(x: lasso.midX, y: lasso.midY)
                    .accessibilityHidden(true)
            }
        }
        .allowsHitTesting(false)
    }

    private func nodeCard(_ node: NativePlanningCanvasDocument.Node, selected: Bool) -> some View {
        let radius: CGFloat = node.kind == .sticky ? 10 : 22
        let shape = RoundedRectangle(cornerRadius: radius)
        return HStack(spacing: 0) {
            if node.kind != .text { Capsule().fill(node.color.swatch).frame(width: 7, height: 44).padding(.leading, 12) }
            Text(node.text.isEmpty ? node.kind.placeholder : node.text)
                .font(RollappStyle.font(node.kind == .text ? 20 : 18, weight: node.kind == .sticky ? 500 : 600))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, node.kind == .text ? 14 : 18)
        }
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: node.kind == .sticky ? .topLeading : .leading)
        .background {
            if node.kind != .text {
                shape.fill(RollappStyle.card).overlay(shape.fill(node.color.swatch.opacity(node.kind == .sticky ? 0.16 : 0.10)))
            } else if selected { shape.fill(RollappStyle.background.opacity(0.8)) }
        }
        .overlay(alignment: .bottomTrailing) {
            if node.kind == .sticky {
                UnevenRoundedRectangle(topLeadingRadius: 12, bottomTrailingRadius: 10)
                    .fill(node.color.swatch.opacity(0.18)).frame(width: 26, height: 26)
            }
        }
        .overlay(shape.strokeBorder(selected ? RollappStyle.foreground.opacity(0.85) : node.kind == .text ? .clear : node.color.swatch.opacity(0.38),
                                    lineWidth: selected ? 2 : 1))
        .clipShape(shape)
        .shadow(color: .black.opacity(node.kind == .text ? 0 : 0.16), radius: 7, y: 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(node.text.isEmpty ? node.kind.placeholder : node.text)
        .accessibilityIdentifier("planning.canvas.node.\(node.id)")
        .accessibilityAddTraits(selected ? [.isSelected, .isButton] : [.isButton])
        .accessibilityAction { board.select(node.id) }
        .accessibilityAction(named: "Редактировать текст") { board.beginEdit(node.id) }
        .accessibilityAction(named: "Изменить выделение") { board.select(node.id, extending: true) }
    }

    private func drawGrid(_ context: GraphicsContext, size: CGSize, viewport: NativeCanvasViewport) {
        let gap = 20 * viewport.scale
        let spacing = gap < 7 ? gap * 2 : gap
        let origin = viewport.screen(.zero as CGPoint)
        var dots = Path()
        for x in stride(from: origin.x.truncatingRemainder(dividingBy: spacing), to: size.width, by: spacing) {
            for y in stride(from: origin.y.truncatingRemainder(dividingBy: spacing), to: size.height, by: spacing) {
                dots.addEllipse(in: CGRect(x: x, y: y, width: 1.6, height: 1.6))
            }
        }
        context.fill(dots, with: .color(RollappStyle.foreground.opacity(0.16)))
    }

    static func edge(at point: CGPoint, document: NativePlanningCanvasDocument, viewport: NativeCanvasViewport) -> String? {
        let nodes = Dictionary(uniqueKeysWithValues: document.nodes.map { ($0.id, $0) })
        return document.edges.last { edge in
            guard let from = nodes[edge.from], let to = nodes[edge.to] else { return false }
            let curve = NativePlanningCanvasDocument.Curve(from: from.frame, to: to.frame)
            let hit = path(curve, viewport: viewport).cgPath.copy(strokingWithWidth: 18, lineCap: .round, lineJoin: .round, miterLimit: 1)
            return hit.contains(point)
        }?.id
    }

    private static func path(_ curve: NativePlanningCanvasDocument.Curve, viewport: NativeCanvasViewport) -> Path {
        Path { path in
            path.move(to: viewport.screen(curve.start))
            path.addCurve(to: viewport.screen(curve.end), control1: viewport.screen(curve.firstControl),
                          control2: viewport.screen(curve.secondControl))
        }
    }

    private static func arrow(_ curve: NativePlanningCanvasDocument.Curve, viewport: NativeCanvasViewport) -> Path {
        let end = viewport.screen(curve.end)
        let control = viewport.screen(curve.secondControl)
        let angle = atan2(end.y - control.y, end.x - control.x)
        return Path { path in
            path.move(to: end)
            path.addLine(to: CGPoint(x: end.x - 9 * cos(angle - 0.44), y: end.y - 9 * sin(angle - 0.44)))
            path.addLine(to: CGPoint(x: end.x - 9 * cos(angle + 0.44), y: end.y - 9 * sin(angle + 0.44)))
            path.closeSubpath()
        }
    }
}

private struct NativeCanvasMinimap: View {
    @ObservedObject var board: NativePlanningCanvasBoard

    var body: some View {
        GeometryReader { geometry in
            let map = mapViewport(size: geometry.size)
            let origin = board.viewport.world(.zero)
            let visible = CGRect(origin: origin, size: CGSize(width: board.viewport.size.width / board.viewport.scale,
                                                              height: board.viewport.size.height / board.viewport.scale))
            Canvas { context, _ in
                for node in board.document.nodes {
                    context.fill(Path(roundedRect: map.screen(node.frame), cornerRadius: 2), with: .color(node.color.swatch.opacity(0.65)))
                }
                context.stroke(Path(map.screen(visible)), with: .color(RollappStyle.foreground.opacity(0.7)), lineWidth: 1)
            }
            .contentShape(Rectangle())
            .gesture(SpatialTapGesture().onEnded { board.viewport.center = map.world($0.location) })
            .gesture(DragGesture(minimumDistance: 2).onChanged { board.viewport.center = map.world($0.location) })
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Мини-карта")
            .accessibilityAction(named: "Показать всё") { board.fitView() }
        }
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func mapViewport(size: CGSize) -> NativeCanvasViewport {
        var map = NativeCanvasViewport(size: size)
        if let bounds = board.document.bounds {
            map.center = CGPoint(x: bounds.midX, y: bounds.midY)
            map.scale = min((size.width - 18) / bounds.width, (size.height - 18) / bounds.height)
        }
        return map
    }
}
