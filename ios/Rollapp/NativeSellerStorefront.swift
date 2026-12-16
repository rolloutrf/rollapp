import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import UIKit

struct NativeBusinessItemDraft: Equatable {
    var title: String
    var description: String
    var brand: String
    var imageUrl: String
    var actionUrl: String
    var price: String
    var active: Bool

    init(_ item: NativeBusinessItem?) {
        title = item?.title ?? ""
        description = item?.description ?? ""
        brand = item?.brand ?? ""
        imageUrl = item?.imageUrl ?? ""
        actionUrl = item?.actionUrl ?? ""
        price = item?.price ?? ""
        active = item?.active ?? false
    }

    var valid: Bool {
        (1...160).contains(title.trimmed.utf16.count) && description.trimmed.utf16.count <= 4000 &&
            brand.trimmed.utf16.count <= 100 && price.trimmed.utf16.count <= 80 &&
            actionUrl.trimmed.utf16.count <= 2000 &&
            (actionUrl.trimmed.isEmpty || RollappURL.link(actionUrl, allowHTTP: true) != nil)
    }

    func payload(image: String? = nil) -> [String: Any] {
        ["title": title.trimmed, "description": description.trimmed, "brand": brand.trimmed,
         "imageUrl": image ?? imageUrl, "actionUrl": actionUrl.trimmed, "price": price.trimmed,
         "active": active]
    }
}

struct NativeStorefrontScope: Hashable {
    let accountID: String
    let space: WishSpace
    var endpoint: String { "/api/wishlist-business/" + space.rawValue }
    var isProduct: Bool { space == .products }
    var addTitle: String { isProduct ? "Добавить товар" : "Добавить позицию" }
    var editTitle: String { isProduct ? "Редактировать товар" : "Редактировать позицию" }

    func canManage(_ session: RollappStore.Session) -> Bool {
        guard case let .signedIn(account) = session else { return false }
        return account.id == accountID && account.manages(space)
    }
}

struct NativeStorefrontAvailability: PreferenceKey {
    static let defaultValue: NativeStorefrontScope? = nil
    static func reduce(value: inout NativeStorefrontScope?, nextValue: () -> NativeStorefrontScope?) {
        if let next = nextValue() { value = next }
    }
}

struct NativeSellerStorefront: View {
    @EnvironmentObject private var store: RollappStore
    let scope: NativeStorefrontScope
    let width: CGFloat
    let addRequest: UUID?
    let profileRevision: Int

    @State private var items: [NativeBusinessItem]?
    @State private var error: String?
    @State private var notice: String?
    @State private var revision = 0
    @State private var details: NativeBusinessItem?
    @State private var editor: Editor?
    @State private var editAfterClose: NativeBusinessItem?
    @State private var serial = UUID()

    private struct Refresh: Hashable { let revision: Int; let profile: Int }
    private struct Editor: Identifiable { let id = UUID(); let item: NativeBusinessItem? }

    var body: some View {
        VStack(spacing: 16) {
            if let items, !items.isEmpty {
                NativeBusinessItemGrid(items: items, space: scope.space, width: width, storefront: true, owner: true,
                    open: { details = $0 })
            } else if items != nil {
                RollappEmptyState(symbol: "shippingbox",
                    title: scope.isProduct ? "Добавьте первый товар" : "Добавьте первую позицию",
                    message: "Загрузите фото, укажите название и цену.")
                    .frame(maxWidth: .infinity)
            } else if error == nil {
                ProgressView("Загружаем товары…").frame(maxWidth: .infinity, minHeight: 100)
            }
            if let error {
                SocialLoadError(title: "Не удалось загрузить витрину", error: RollappAPIError.response(0, error)) {
                    revision += 1
                }
            }
            if let notice {
                Text(notice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-storefront-notice")
            }
        }
        .preference(key: NativeStorefrontAvailability.self, value: items != nil && scope.canManage(store.session) ? scope : nil)
        .task(id: Refresh(revision: revision, profile: profileRevision)) { await load() }
        .onChange(of: addRequest) { _, request in
            guard request != nil, scope.canManage(store.session), items != nil, editor == nil, details == nil else { return }
            editor = .init(item: nil)
        }
        .fullScreenCover(item: $details, onDismiss: {
            if let item = editAfterClose, scope.canManage(store.session) { editor = .init(item: item) }
            editAfterClose = nil
        }) { item in
            if item.sold == true {
                NativeBusinessItemDetails(item: item, space: scope.space)
            } else {
                NativeStorefrontDetails(scope: scope, item: item, edit: {
                    editAfterClose = item
                    details = nil
                }, seller: {
                    details = nil
                }, sent: { message in
                    notice = message
                    details = nil
                })
            }
        }
        .fullScreenCover(item: $editor) { target in
            NativeStorefrontEditor(scope: scope, item: target.item) { saved, message in
                if var current = items {
                    if let index = current.firstIndex(where: { $0.id == saved.id }) {
                        current[index] = saved
                    } else {
                        current.insert(saved, at: 0)
                    }
                    items = current
                }
                notice = message
                revision += 1
            }
        }
    }

    private func load() async {
        guard scope.canManage(store.session) else { return }
        let request = UUID()
        serial = request
        error = nil
        do {
            let data = try await store.nativeData(path: scope.endpoint + "/page", expectedAccountID: scope.accountID)
            try Task.checkCancellation()
            guard serial == request, scope.canManage(store.session) else { return }
            let result = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data)
            var seen = Set<String>()
            items = result.items.filter { item in
                guard let id = item.id?.nonempty else { return false }
                return seen.insert(id).inserted
            }
        } catch is CancellationError {
            return
        } catch {
            guard serial == request, !Task.isCancelled else { return }
            if case RollappAPIError.response(let status, _) = error, status == 403 || status == 404 {
                items = nil
            }
            self.error = error.localizedDescription
        }
    }
}

struct NativeStorefrontPanel<Content: View, Actions: View>: View {
    let title: String
    let subtitle: String
    let backLabel: String
    let prefix: String
    let busy: Bool
    let close: () -> Void
    var hasActions = true
    @ViewBuilder let content: (Bool, CGFloat) -> Content
    @ViewBuilder let actions: (Bool) -> Actions

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 {
                RollappMessagePanel(allowsBackgroundDismissal: !busy, wideWidth: 576, wideBackground: RollappStyle.card,
                    onClose: close) { width in panel(wide: true, width: width) }
            } else {
                panel(wide: false, width: geometry.size.width)
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .interactiveDismissDisabled(true)
        .presentationBackground(.clear)
        .foregroundStyle(RollappStyle.foreground)
        .accessibilityAction(.escape) { if !busy { close() } }
    }

    private func panel(wide: Bool, width: CGFloat) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(subtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    Text(title).font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier(prefix + "-heading")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if wide { back(wide: true) }
            }
            .padding(.horizontal, wide ? 24 : 16).padding(.vertical, 16)
            .contentShape(Rectangle())
            .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
                if wide && !busy && value.translation.width > 70 && abs(value.translation.height) < value.translation.width / 2 {
                    close()
                }
            })
            ScrollView {
                VStack(alignment: .leading, spacing: 24) { content(wide, width) }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, wide ? 24 : 16).padding(.vertical, 16)
            }
            .rollappTransparentScrollEdge(.vertical)
            .scrollDismissesKeyboard(.interactively)
            .accessibilityIdentifier(prefix + "-scroll")
            if !wide || hasActions {
                RollappSheetFooter {
                    if !wide { back(wide: false) }
                    actions(wide)
                }
            }
        }
    }

    private func back(wide: Bool) -> some View {
        Button(action: close) {
            RollappControl(symbol: wide ? "xmark" : "arrow.left", glass: true)
        }
        .buttonStyle(.plain)
        .keyboardShortcut(.cancelAction)
        .accessibilityLabel(wide ? backLabel : "Назад")
        .accessibilityIdentifier(prefix + "-back")
        .disabled(busy)
    }
}

private struct NativeStorefrontEditor: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let scope: NativeStorefrontScope
    let item: NativeBusinessItem?
    let saved: (NativeBusinessItem, String) -> Void

    @State private var draft: NativeBusinessItemDraft
    @State private var photo: NativePhotoDraft?
    @State private var selection: PhotosPickerItem?
    @State private var importing = false
    @State private var dropping = false
    @State private var reading = false
    @State private var phase: String?
    @State private var presentedPreview = false
    @State private var confirmExit = false
    @State private var errors: [String: String] = [:]
    @State private var savedImage: (id: UUID, address: String)?
    @State private var requestID = UUID().uuidString.lowercased()

    init(scope: NativeStorefrontScope, item: NativeBusinessItem?, saved: @escaping (NativeBusinessItem, String) -> Void) {
        self.scope = scope
        self.item = item
        self.saved = saved
        var initial = NativeBusinessItemDraft(item)
        if item == nil { initial.active = true }
        _draft = State(initialValue: initial)
    }

    private var dirty: Bool {
        var initial = NativeBusinessItemDraft(item)
        if item == nil { initial.active = true }
        return photo != nil || draft != initial
    }
    private var busy: Bool { phase != nil || reading }
    private var title: String { item?.id == nil ? scope.addTitle : scope.editTitle }
    private var primaryLabel: String {
        if draft.active, item?.active != true {
            return item?.publicationExpiresAt == nil ? "Опубликовать" : "Опубликовать снова"
        }
        return item == nil ? "Сохранить скрытым" : "Сохранить"
    }

    var body: some View {
        ScrollViewReader { scroll in
            editor
                .onChange(of: errors["save"]) { _, error in
                    if error != nil { scroll.scrollTo("native-storefront-save-error", anchor: .bottom) }
                }
        }
    }

    private var editor: some View {
        NativeStorefrontPanel(title: title, subtitle: "Витрина · " + scope.space.title, backLabel: "Закрыть редактор",
            prefix: "native-storefront-editor", busy: busy, close: requestClose) { wide, width in
            photoSection
            infoSection(wide: wide)
            VStack(alignment: .leading, spacing: 8) {
                Toggle("Опубликовать объявление", isOn: $draft.active)
                caption("Публикация действует 24 дня. Одновременно можно опубликовать до 24 объявлений.")
            }
            .disabled(busy)
            previewSection(width: width)
            if let issue = errors["save"] {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Не удалось завершить отправку").font(RollappStyle.font(16, weight: 600))
                    Text(issue + " Данные остались в форме. Попробуйте ещё раз.").font(RollappStyle.font(13))
                }
                .foregroundStyle(.red)
                .id("native-storefront-save-error")
                .accessibilityIdentifier("native-storefront-save-error")
            }
        } actions: { _ in
            Button(phase ?? primaryLabel) { Task { await save() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || store.isSaving || store.isRefreshing || !scope.canManage(store.session))
                .accessibilityIdentifier("native-storefront-editor-submit")
        }
        .alert("Выйти без сохранения?", isPresented: $confirmExit) {
            Button("Продолжить редактирование", role: .cancel) {}
            Button("Выйти", role: .destructive) { dismiss() }
        } message: { Text("Изменения в карточке будут потеряны.") }
        .onChange(of: draft.title) { errors["title"] = nil }
        .onChange(of: draft.actionUrl) { errors["link"] = nil }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.image], onCompletion: readFile)
        .task(id: selection) {
            guard let selection else { return }
            reading = true
            defer { if !Task.isCancelled { reading = false } }
            do {
                guard let data = try await selection.loadTransferable(type: Data.self) else { throw invalidPhoto }
                try Task.checkCancellation()
                try attach(data)
            } catch is CancellationError {
                return
            } catch {
                errors["photo"] = error.localizedDescription
            }
        }
    }

    private var photoSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            heading("Фото для обложки")
            caption("JPG, PNG или WebP до 8 МБ. Это фото будет видно в каталоге и на витрине.")
            VStack(spacing: 8) {
                if photo != nil || !draft.imageUrl.isEmpty {
                    GeometryReader { geometry in
                        Group {
                            if let photo { Image(uiImage: photo.preview).resizable().scaledToFit() }
                            else {
                                NativeRemoteImage(url: RollappURL.link(draft.imageUrl), contentMode: .fit) {
                                    Image(systemName: "photo").foregroundStyle(RollappStyle.muted)
                                }
                            }
                        }
                        .frame(width: geometry.size.width, height: geometry.size.height)
                    }
                    .aspectRatio(16.0 / 9, contentMode: .fit)
                    .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 12))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .accessibilityLabel("Предпросмотр обложки")
                }
                HStack(spacing: 8) {
                    PhotosPicker(selection: $selection, matching: .images, preferredItemEncoding: .current) {
                        Text(photo == nil && draft.imageUrl.isEmpty ? "Добавить фото" : "Заменить фото")
                    }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    if photo != nil || !draft.imageUrl.isEmpty {
                        Button { removePhoto() } label: {
                            RollappControl(symbol: "trash", destructive: true)
                        }
                        .buttonStyle(.plain).accessibilityLabel("Убрать фото")
                    }
                }
                Button("Выбрать из файлов") { importing = true }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
            }
            .padding(12)
            .overlay(RoundedRectangle(cornerRadius: 16)
                .strokeBorder(dropping ? RollappStyle.foreground : RollappStyle.border,
                              style: StrokeStyle(lineWidth: 1, dash: [5, 4])).allowsHitTesting(false))
            .onDrop(of: [.image], isTargeted: $dropping) { providers in
                guard !busy, providers.count == 1, let provider = providers.first,
                      let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true })
                else { return false }
                reading = true
                provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                    Task { @MainActor in
                        defer { reading = false }
                        do {
                            guard let data else { throw invalidPhoto }
                            try attach(data)
                        } catch { errors["photo"] = error.localizedDescription }
                    }
                }
                return true
            }
            issue("photo")
        }
        .disabled(busy)
    }

    private func infoSection(wide: Bool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            heading("Основная информация")
            VStack(alignment: .leading, spacing: 6) {
                label("Название")
                if scope.isProduct {
                    NativeProductTitleField(value: $draft.title, placeholder: "Кофемашина Dedica",
                                            identifier: "native-storefront-title", bordered: true, active: !busy && !confirmExit)
                } else {
                    input("Название", prompt: "Короткое название", text: $draft.title, id: "native-storefront-title")
                }
                issue("title")
            }
            if wide {
                HStack(alignment: .top, spacing: 16) {
                    brandField
                    priceField
                }
            } else {
                brandField
                priceField
            }
            VStack(alignment: .leading, spacing: 6) {
                label("Описание")
                TextField("Описание", text: $draft.description, prompt: Text("Расскажите, что важно знать покупателю"), axis: .vertical)
                    .font(RollappStyle.font(18)).lineLimit(4...9)
                    .padding(12).rollappWishInput()
                    .accessibilityIdentifier("native-storefront-description")
                caption("\(draft.description.utf16.count) / 4000").frame(maxWidth: .infinity, alignment: .trailing)
            }
            VStack(alignment: .leading, spacing: 6) {
                let title = scope.isProduct ? "Ссылка на товар" : "Ссылка на позицию"
                label(title)
                input(title, prompt: "https://…", text: $draft.actionUrl, id: "native-storefront-link")
                    .textInputAutocapitalization(.never).keyboardType(.URL)
                if errors["link"] != nil { issue("link") }
                else { caption("Необязательно. Адрес можно будет скопировать из карточки.") }
            }
        }
        .disabled(busy)
    }

    private var brandField: some View {
        VStack(alignment: .leading, spacing: 6) {
            label("Бренд")
            input("Бренд", prompt: "Если есть", text: $draft.brand, id: "native-storefront-brand")
        }
    }

    private var priceField: some View {
        VStack(alignment: .leading, spacing: 6) {
            label("Цена с валютой")
            input("Цена с валютой", prompt: "12 900 ₽", text: $draft.price, id: "native-storefront-price")
        }
    }

    private func input(_ title: String, prompt: String, text: Binding<String>, id: String) -> some View {
        TextField(title, text: text, prompt: Text(prompt)).font(RollappStyle.font(18))
            .rollappWishInput().accessibilityLabel(title).accessibilityIdentifier(id)
    }

    private func previewSection(width: CGFloat) -> some View {
        VStack(spacing: 12) {
            Button(presentedPreview ? "Свернуть предпросмотр" : "Предпросмотр") { presentedPreview.toggle() }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .accessibilityIdentifier("native-storefront-preview-toggle")
            if presentedPreview {
                RollappSnippet(title: draft.title.trimmed.nonempty ?? "Название", price: draft.price.trimmed.nonempty,
                    cover: RollappURL.link(draft.imageUrl), space: scope.space, width: width,
                    video: NativeWishMediaLink.isVideo(draft.actionUrl), attribution: draft.brand.trimmed.nonempty,
                    localCover: photo?.preview, open: {}) { EmptyView() }
                    .frame(maxWidth: 320)
                    .frame(maxWidth: .infinity)
                    .disabled(true)
                    .accessibilityIdentifier("native-storefront-preview-card")
            }
        }
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func label(_ text: String) -> some View { Text(text).font(RollappStyle.font(16, weight: 500)) }
    private func caption(_ text: String) -> some View { Text(text).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }

    @ViewBuilder private func issue(_ field: String) -> some View {
        if let message = errors[field] {
            Text(message).font(RollappStyle.font(13)).foregroundStyle(.red)
        }
    }

    private var invalidPhoto: RollappAPIError { .response(400, "Выберите фото размером до 8 МБ.") }

    private func attach(_ data: Data) throws {
        guard let selected = NativePhotoDraft(data: data) else { throw invalidPhoto }
        photo = selected
        savedImage = nil
        errors["photo"] = nil
        errors["save"] = nil
    }

    private func removePhoto() {
        selection = nil
        photo = nil
        savedImage = nil
        draft.imageUrl = ""
        errors["photo"] = nil
    }

    private func readFile(_ result: Result<URL, Error>) {
        guard !busy else { return }
        do {
            let url = try result.get()
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 32 * 1024 * 1024 { throw invalidPhoto }
            try attach(Data(contentsOf: url, options: .mappedIfSafe))
        } catch {
            errors["photo"] = error.localizedDescription
        }
    }

    private func requestClose() {
        guard !busy else { return }
        if dirty { confirmExit = true }
        else { dismiss() }
    }

    private func save() async {
        guard !busy, !confirmExit, scope.canManage(store.session) else { return }
        errors["title"] = draft.title.trimmed.isEmpty ? "Введите название." : nil
        errors["link"] = !draft.actionUrl.trimmed.isEmpty && RollappURL.link(draft.actionUrl, allowHTTP: true) == nil
            ? "Введите ссылку, которая начинается с https:// или http://." : nil
        guard draft.valid else {
            if errors["title"] == nil && errors["link"] == nil { errors["save"] = "Проверьте длину полей карточки." }
            return
        }

        defer { phase = nil }
        errors["save"] = nil
        do {
            if let photo, savedImage?.id != photo.id {
                phase = "Загружаем фото…"
                let uploaded = try await store.uploadImage(photo.file.data, mimeType: photo.file.mimeType, expectedAccountID: scope.accountID)
                guard uploaded.imageUrl.nonempty != nil else { throw RollappAPIError.invalidResponse }
                savedImage = (photo.id, uploaded.imageUrl)
            }
            phase = "Сохраняем…"
            let endpoint = scope.endpoint + "/items"
            let expected = draft.payload(image: savedImage?.address)
            let data: Data
            if let id = item?.id {
                guard NativeSharedWishlistRoute.isSegment(id) else { throw RollappAPIError.invalidResponse }
                var fields = expected
                if item?.publicationExpiresAt != nil, item?.active == false {
                    if draft.active { fields["republish"] = true }
                    else { fields["active"] = true }
                }
                data = try await store.nativeJSON(path: endpoint + "/" + id, method: "PATCH", object: fields, expectedAccountID: scope.accountID)
            } else {
                var fields = expected
                fields["requestId"] = requestID
                data = try await store.nativeJSON(path: endpoint, method: "POST", object: fields, expectedAccountID: scope.accountID)
            }
            struct Saved: Decodable { let item: NativeBusinessItem; let replayed: Bool? }
            let response = try JSONDecoder().decode(Saved.self, from: data)
            guard response.item.id?.nonempty != nil, response.item.id == item?.id || item == nil,
                  scope.canManage(store.session) else { throw RollappAPIError.invalidResponse }
            let name = scope.isProduct ? "Товар" : "Позиция"
            let stored = NativeBusinessItemDraft(response.item).payload()
            let message: String
            if response.replayed == true, !NSDictionary(dictionary: stored).isEqual(to: expected) {
                message = name + (scope.isProduct ? " уже добавлен. Последние правки можно внести в сохранённой карточке."
                    : " уже добавлена. Последние правки можно внести в сохранённой карточке.")
            } else {
                message = name + (scope.isProduct ? " сохранён" : " сохранена")
            }
            saved(response.item, message)
            dismiss()
        } catch is CancellationError {
            return
        } catch {
            errors["save"] = error.localizedDescription
        }
    }
}

struct NativeWishOfferButton: View {
    @EnvironmentObject private var store: RollappStore
    let scope: NativeStorefrontScope
    let target: NativeGuestWishRoute
    let sent: (String) -> Void
    @State private var items: [NativeBusinessItem] = []
    @State private var chosen: NativeBusinessItem?
    @State private var choosing = false
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(loading ? "Загружаем витрину…" : "Сделать предложение") { Task { await loadItems() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(loading || !scope.canManage(store.session))
            if let error { Text(error).font(RollappStyle.font(16)).foregroundStyle(.red) }
        }
        .confirmationDialog("Позиция с вашей витрины", isPresented: $choosing, titleVisibility: .visible) {
            ForEach(items) { item in Button(item.title) { chosen = item } }
            Button("Отмена", role: .cancel) {}
        }
        .fullScreenCover(item: $chosen) { item in
            NativeStorefrontDetails(scope: scope, item: item, target: target, sent: { message in
                chosen = nil
                sent(message)
            })
        }
    }

    private func loadItems() async {
        guard !loading, scope.canManage(store.session) else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            let data = try await store.nativeData(path: scope.endpoint + "/page", expectedAccountID: scope.accountID)
            guard scope.canManage(store.session), !Task.isCancelled else { return }
            items = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data).items.filter {
                $0.id?.nonempty != nil && $0.active == true && $0.sold != true
            }
            if items.isEmpty {
                error = "Сначала опубликуйте позицию на витрине."
            } else {
                choosing = true
            }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

private struct NativeStorefrontDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let scope: NativeStorefrontScope
    let item: NativeBusinessItem
    var target: NativeGuestWishRoute? = nil
    var edit: (() -> Void)? = nil
    var seller: (() -> Void)? = nil
    let sent: (String) -> Void

    private struct BuyerWish: Decodable, Identifiable { let id: String; let title: String; let description: String? }
    private struct WishesResponse: Decodable { let wishes: [BuyerWish] }
    private struct WishesRequest: Equatable { let buyer: String; let revision: Int }
    private struct Recommendation: Decodable { let sent: Bool; let alreadySent: Bool? }

    @State private var buyers: Result<[NativeOfferBuyer], Error>?
    @State private var buyer = ""
    @State private var wishID = ""
    @State private var buyerRetry = 0
    @State private var wishes: Result<[BuyerWish], Error>?
    @State private var wishesRetry = 0
    @State private var price = ""
    @State private var delivery = ""
    @State private var duration = 24
    @State private var request = BusinessOfferRequest()
    @State private var working = false
    @State private var copied = false
    @State private var error: String?

    private var isProduct: Bool {
        item.offerConfiguration.map { $0.itemType == "product" } ?? scope.isProduct
    }

    private var canSend: Bool {
        scope.canManage(store.session) && !working && !store.isSaving && !store.isRefreshing && item.active == true &&
            (target != nil || (try? buyers?.get().contains { $0.id == buyer }) == true) &&
            (wishID.isEmpty || (try? wishes?.get().contains { $0.id == wishID }) == true) &&
            Int(price).map { (1...1_000_000).contains($0) } == true &&
            (1...240).contains(delivery.trimmed.utf16.count)
    }

    var body: some View {
        NativeStorefrontPanel(title: item.title, subtitle: [item.brand?.nonempty ?? item.business?.name, scope.space.title]
            .compactMap { $0 }.joined(separator: " · "), backLabel: "Закрыть товар", prefix: "native-storefront-detail",
            busy: working, close: { dismiss() }) { _, _ in
            if let url = item.cover {
                NativeRemoteImage(url: url, contentMode: .fit) {
                    Image(systemName: "photo").foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, maxHeight: 384)
                .accessibilityLabel(item.title)
            }
            if let description = item.description?.nonempty {
                Text(description).font(RollappStyle.font(18)).lineSpacing(6).textSelection(.enabled)
            }
            if let price = item.price?.nonempty { Text(price).font(RollappStyle.font(18)) }
            if let seller, let business = item.business {
                Button("Страница продавца · " + business.name, action: seller)
                    .buttonStyle(.plain).font(RollappStyle.font(18)).underline()
                    .disabled(working)
            }
            if let link = RollappURL.link(item.actionUrl, allowHTTP: true) {
                Button(copied ? "Ссылка скопирована" : "Скопировать ссылку продавца") {
                    UIPasteboard.general.url = link
                    copied = true
                }
                .buttonStyle(RollappPageActionStyle(stretches: true))
            }
            if let expiresAt = item.publicationExpiresAt,
               let expiration = try? Date(expiresAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) {
                let label = item.active == true ? "Опубликовано до " : "Срок объявления истёк "
                Text(label + expiration.formatted(date: .abbreviated, time: .shortened))
                    .foregroundStyle(RollappStyle.muted)
            }
            if item.active == true { fields }
            if let error {
                Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
                    .accessibilityIdentifier("native-storefront-offer-error")
            }
        } actions: { _ in
            if item.active == true {
                Button(working ? "Отправляем…" : "Отправить предложение") { Task { await send() } }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(!canSend)
                    .accessibilityIdentifier("native-storefront-recommend")
            }
            if let edit {
                Button(action: edit) { RollappControl(symbol: "pencil") }
                    .buttonStyle(.plain)
                    .accessibilityLabel(scope.editTitle)
                    .accessibilityIdentifier("native-storefront-detail-edit")
                    .disabled(working || !scope.canManage(store.session))
            }
        }
        .task(id: buyerRetry) { await loadBuyers() }
        .task(id: WishesRequest(buyer: buyer, revision: wishesRetry)) { [buyer] in await loadWishes(buyer) }
        .onChange(of: buyer) { _, _ in wishID = "" }
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let target {
                Text(target.profile.name).font(RollappStyle.font(16, weight: 500))
                Text(target.wish.title).font(RollappStyle.font(18, weight: 600))
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Покупатель").font(RollappStyle.font(16, weight: 500))
                    switch buyers {
                    case nil:
                        ProgressView("Загружаем покупателей…")
                    case let .failure(error):
                        Text(error.localizedDescription).font(RollappStyle.font(13)).foregroundStyle(.red)
                        Button("Повторить") { buyerRetry += 1 }.buttonStyle(RollappPageActionStyle())
                    case let .success(people) where people.isEmpty:
                        Text("Пока нет покупателей, которые открыли доступ.").font(RollappStyle.font(18))
                    case let .success(people):
                        Picker("Покупатель", selection: $buyer) {
                            Text("Выберите покупателя").tag("")
                            ForEach(people) { person in Text("\(person.name) · @\(person.username)").tag(person.id) }
                        }
                        .pickerStyle(.menu).rollappWishInput()
                        .accessibilityIdentifier("native-storefront-buyer")
                    }
                }
                if !buyer.isEmpty { buyerWishes }
            }
            input(isProduct ? "Итоговая цена с доставкой в роллах" : "Итоговая цена в роллах", text: $price, id: "native-storefront-offer-price")
                .keyboardType(.numberPad)
            input(isProduct ? "Срок доставки" : "Срок исполнения", text: $delivery,
                  prompt: "Например, в течение 3 дней после оплаты", id: "native-storefront-offer-terms")
            VStack(alignment: .leading, spacing: 8) {
                Text("Срок действия цены").font(RollappStyle.font(16, weight: 500))
                Picker("Срок действия цены", selection: $duration) {
                    ForEach(NativePersonalOfferDuration.options, id: \.0) { value, name in
                        Text(name).tag(value)
                    }
                }
                .pickerStyle(.menu).rollappWishInput()
                .accessibilityIdentifier("native-storefront-offer-duration")
            }
        }
        .disabled(working)
    }

    private var buyerWishes: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Желание покупателя").font(RollappStyle.font(16, weight: 500))
            switch wishes {
            case nil:
                ProgressView("Загружаем желания…")
            case let .failure(error):
                Text(error.localizedDescription).font(RollappStyle.font(13)).foregroundStyle(.red)
                Button("Повторить") { wishesRetry += 1 }.buttonStyle(RollappPageActionStyle())
            case let .success(entries):
                if entries.isEmpty {
                    Text("Открытых желаний в этом разделе пока нет. Можно отправить общее предложение.")
                        .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                } else {
                    Picker("Желание покупателя", selection: $wishID) {
                        Text("Общее предложение").tag("")
                        ForEach(entries) { wish in Text(wish.title).tag(wish.id) }
                    }
                    .pickerStyle(.menu).rollappWishInput()
                    if let description = entries.first(where: { $0.id == wishID })?.description?.nonempty {
                        Text(description).font(RollappStyle.font(18))
                    }
                }
            }
        }
    }

    private func input(_ title: String, text: Binding<String>, prompt: String? = nil, id: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(RollappStyle.font(16, weight: 500))
            TextField(title, text: text, prompt: prompt.map { Text($0) })
                .font(RollappStyle.font(18)).rollappWishInput()
                .accessibilityLabel(title).accessibilityIdentifier(id)
        }
    }

    private func loadBuyers() async {
        buyers = nil
        guard target == nil, item.active == true, scope.canManage(store.session) else { return }
        do {
            let people = try await NativeOfferBuyer.load(scope: scope, store: store)
            buyers = .success(people)
            if !people.contains(where: { $0.id == buyer }) { buyer = "" }
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { buyers = .failure(error) }
        }
    }

    private func loadWishes(_ target: String) async {
        wishes = nil
        guard !target.isEmpty, NativeSharedWishlistRoute.isSegment(target), scope.canManage(store.session) else { return }
        do {
            let data = try await store.nativeData(path: scope.endpoint + "/buyers/" + target + "/wishes",
                                                  expectedAccountID: scope.accountID)
            try Task.checkCancellation()
            let entries = try JSONDecoder().decode(WishesResponse.self, from: data).wishes
            if buyer == target { wishes = .success(entries) }
        } catch {
            if buyer == target && !Task.isCancelled { wishes = .failure(error) }
        }
    }

    private func send() async {
        guard canSend, let price = Int(price), let id = item.id, NativeSharedWishlistRoute.isSegment(id) else { return }
        working = true
        error = nil
        defer { working = false }
        do {
            var terms: [String: Any] = ["recipientIds": [target?.profile.id ?? buyer], "priceRolls": price,
                                        "durationHours": duration, "fulfillmentTerms": delivery.trimmed]
            if let wish = target?.wish.id ?? wishID.nonempty { terms["wishId"] = wish }
            let body = try request.prepare(terms)
            let data = try await store.nativeJSON(path: scope.endpoint + "/items/" + id + "/targeted-offers", method: "POST",
                                                  object: body, expectedAccountID: scope.accountID)
            let result = try JSONDecoder().decode(Recommendation.self, from: data)
            guard result.sent, scope.canManage(store.session) else { throw RollappAPIError.invalidResponse }
            sent(result.alreadySent == true ? "Это предложение уже отправлено" : "Предложение отправлено")
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }
}
