import PhotosUI
import SwiftUI
import UIKit

struct NativeWishMetadata: Decodable {
    let title: String?
    let description: String?
    let imageUrl: String?
    let price: Double?
    let currency: String?
    let previewFallback: Bool?
}

struct NativeWishFormRoute: Identifiable {
    let id = UUID()
    let wish: RollappWish?
    let space: WishSpace
    var list: WishListInfo? = nil
    var assistantDraft: NativeAssistantWishDraft? = nil
}

extension View {
    func rollappWishInput() -> some View {
        padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    func rollappWishEditor(item: Binding<NativeWishFormRoute?>, didSave: @escaping (RollappWish) -> Void = { _ in },
                           didDelete: @escaping (String) -> Void = { _ in }, onDismiss: @escaping () -> Void = {}) -> some View {
        accessibilityHidden(item.wrappedValue != nil)
            .overlay {
                if let route = item.wrappedValue {
                    NativeWishEditor(route: route, close: { item.wrappedValue = nil }, didSave: didSave, didDelete: didDelete)
                        .id(route.id)
                }
            }
            .onChange(of: item.wrappedValue?.id) { previous, next in
                if previous != nil && next == nil { onDismiss() }
            }
    }
}

private struct NativeWishEditor: View {
    @EnvironmentObject private var store: RollappStore
    let route: NativeWishFormRoute
    let close: () -> Void
    let didSave: (RollappWish) -> Void
    let didDelete: (String) -> Void

    @State private var title: String
    @State private var description: String
    @State private var url: String
    @State private var price: String
    @State private var currency: String
    @State private var imageAddress: String?
    @State private var fundraiser: String
    @State private var vehicleMake: String
    @State private var vehicleModel: String
    @State private var eventDate: String
    @State private var privateWish: Bool
    @State private var multiple: Bool
    @State private var space: WishSpace
    @State private var selectedLists: Set<String>
    @State private var participants: [NativeWishParticipant]
    @State private var manuallyEdited: Set<MetadataField>
    @State private var photo: NativePhotoDraft?
    @State private var photoPick: PhotosPickerItem?
    @State private var submittedPhoto: (UUID, NativeProseImageAsset)?
    @State private var loadingPhoto = false
    @State private var saving = false
    @State private var deleting = false
    @State private var creatingList = false
    @State private var confirmDelete = false
    @State private var error: String?
    @State private var imageError: String?
    @State private var metadataRequest: UUID?
    @State private var metadataNote: String?
    @State private var resolvedAssistantList = false
    @FocusState private var focusedField: String?
    @AccessibilityFocusState private var newListFocused: Bool
    @AccessibilityFocusState private var deleteFocused: Bool

    private enum MetadataField { case title, description, price, currency, image, vehicleMake, vehicleModel }
    private static let currencies: [(String, String)] = [("RUB", "₽"), ("USD", "$"), ("EUR", "€"), ("KZT", "₸"), ("BYN", "Br")]

    init(route: NativeWishFormRoute, close: @escaping () -> Void, didSave: @escaping (RollappWish) -> Void,
         didDelete: @escaping (String) -> Void) {
        self.route = route
        self.close = close
        self.didSave = didSave
        self.didDelete = didDelete
        let wish = route.wish
        let draft = route.assistantDraft
        _title = State(initialValue: wish?.title ?? draft?.title ?? "")
        _description = State(initialValue: wish?.description ?? draft?.description ?? "")
        _url = State(initialValue: wish?.url ?? draft?.url ?? "")
        _price = State(initialValue: (wish?.price ?? draft?.price).map { String($0) } ?? "")
        let code = wish?.currency ?? draft?.currency
        _currency = State(initialValue: Self.currencies.first { $0.0 == code }?.0 ?? "RUB")
        _imageAddress = State(initialValue: wish?.imageUrl)
        _fundraiser = State(initialValue: wish?.fundraisingUrl ?? "")
        _vehicleMake = State(initialValue: wish?.vehicleMake ?? "")
        _vehicleModel = State(initialValue: wish?.vehicleModel ?? "")
        _eventDate = State(initialValue: wish?.eventDate ?? "")
        _privateWish = State(initialValue: wish?.privacy == "private")
        _multiple = State(initialValue: wish?.allowMultiple ?? false)
        _space = State(initialValue: wish?.category ?? route.list?.category ?? route.space)
        _selectedLists = State(initialValue: Set(wish?.listIds ?? route.list.map { [$0.id] } ?? []))
        _participants = State(initialValue: wish?.participants ?? [])
        var protected = Set<MetadataField>()
        if draft?.title.nonempty != nil { protected.insert(.title) }
        if draft?.description.nonempty != nil { protected.insert(.description) }
        if draft?.price != nil { protected.formUnion([.price, .currency]) }
        if let address = draft?.imageUrl?.nonempty, address.utf16.count <= 2_000,
           RollappURL.link(address, allowHTTP: true) != nil {
            _imageAddress = State(initialValue: address)
            protected.insert(.image)
        }
        _manuallyEdited = State(initialValue: protected)
    }

    private var accountID: String? {
        if case let .signedIn(account) = store.session { return account.id }
        return nil
    }
    private var editing: Bool { route.wish != nil }
    private var busy: Bool { saving || deleting || loadingPhoto || store.isSaving || store.isRefreshing }
    private var allLists: [WishListInfo] { (store.board?.lists ?? []).filter { !$0.isGeneral } }
    private var visibleLists: [WishListInfo] { allLists.filter { $0.category == space } }
    private var showsDate: Bool {
        space == .events || route.wish?.eventDate?.nonempty != nil ||
            allLists.contains { selectedLists.contains($0.id) && $0.category == .events }
    }
    private var inputAmount: Double? { Double(price.trimmed.replacingOccurrences(of: ",", with: ".")) }
    private var saveLabel: String { editing ? "Обновить" : "Загадать желание" }

    var body: some View {
        GeometryReader { viewport in
            let wide = viewport.size.width >= 768
            RollappMessagePanel(allowsBackgroundDismissal: !busy && !creatingList && !confirmDelete,
                wideWidth: 576, wideBackground: RollappStyle.card, onClose: requestClose) { _ in
                VStack(spacing: 0) {
                    heading(wide: wide)
                        .padding([.top, .horizontal], 16)
                        .padding(.bottom, 8)
                        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
                            let travel = wide ? value.translation.width : value.translation.height
                            let cross = wide ? value.translation.height : value.translation.width
                            if travel > 70 && abs(cross) < travel / 2 { requestClose() }
                        })
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            imageField
                            titleField
                            if let accountID {
                                NativeWishParticipants(participants: $participants, space: space, accountID: accountID,
                                                       disabled: busy, focusedField: $focusedField)
                                if space == .transport {
                                    NativeWishVehicleFields(make: editedVehicleMake, model: tracked($vehicleModel, .vehicleModel),
                                                            accountID: accountID, disabled: busy, focus: $focusedField)
                                }
                            }
                            linkField
                            if space == .products {
                                textField("Ссылка на сбор", placeholder: "https://…", text: $fundraiser, id: "fundraiser", keyboard: .URL)
                            }
                            descriptionField
                            priceField
                            if showsDate {
                                VStack(alignment: .leading, spacing: 8) {
                                    fieldLabel("Дата события")
                                    NativePlanningDateField(label: "Дата события", identifier: "native-wish-date",
                                        value: $eventDate, clearable: true, disabled: busy)
                                }
                            }
                            if route.wish == nil && route.list == nil {
                                Picker("Раздел", selection: $space) {
                                    ForEach(WishSpace.allCases) { Text($0.title).tag($0) }
                                }
                                .font(RollappStyle.font(18)).frame(minHeight: RollappStyle.control)
                            }
                            toggle("Секретное желание", value: $privateWish, symbol: "eye.slash", id: "private")
                            toggle("Многократное бронирование", value: $multiple, symbol: "lock", id: "multiple")
                            listFields
                        }
                        .padding(16)
                    }
                    .rollappTransparentScrollEdge(.vertical)
                    .scrollDismissesKeyboard(.interactively)
                    .accessibilityIdentifier("native-wish-form-scroll")
                    .environment(\.rollappTemporalFieldLayout, .init(compact: !wide, viewport: viewport.frame(in: .global)))
                    if let error {
                        Text(error).font(RollappStyle.font(16)).foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                    }
                    footer(wide: wide)
                }
                .disabled(saving || deleting)
            }
        }
        .preferredColorScheme(.dark)
        .accessibilityAction(.escape, requestClose)
        .fullScreenCover(isPresented: $creatingList, onDismiss: { newListFocused = true }) {
            WishListForm(list: nil, space: space, expectedAccountID: accountID) { saved in
                selectedLists.insert(saved.id)
            }
        }
        .alert("Удалить желание?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) { deleteFocused = true }
            Button("Удалить желание", role: .destructive) { Task { await remove() } }
        } message: { Text(route.wish?.title ?? "") }
        .task(id: photoPick) { await loadPhoto() }
        .task(id: url) {
            guard !editing else { return }
            metadataRequest = nil
            metadataNote = nil
            let address = url.trimmed
            guard RollappURL.link(address, allowHTTP: true) != nil else { return }
            do {
                try await Task.sleep(for: .milliseconds(600))
                await recognize()
            } catch {}
        }
        .onChange(of: store.board?.lists.map(\.id), initial: true) { _, _ in resolveAssistantList() }
        .onChange(of: error) { _, message in
            if let message { UIAccessibility.post(notification: .announcement, argument: message) }
        }
    }

    private func heading(wide: Bool) -> some View {
        HStack(alignment: .top, spacing: RollappStyle.gap) {
            VStack(alignment: .leading, spacing: 4) {
                Text(route.wish.map { "Редактирование желания «\($0.title)»" } ?? "Добавить желание")
                    .font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-wish-form-title")
                Text(editing ? "Обновите информацию, изображение и списки желания." :
                               "Добавьте изображение и заполните основную информацию.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if wide {
                Button(action: requestClose) { RollappControl(symbol: "xmark", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Закрыть форму желания")
                    .accessibilityIdentifier("native-wish-form-close")
                    .keyboardShortcut(.cancelAction)
                    .disabled(busy)
            }
        }
    }

    private var imageField: some View {
        let cover = RollappURL.link(imageAddress?.nonempty ?? route.wish?.previewImageUrl)
        let hasImage = photo != nil || cover != nil
        let emptyLabel = loadingPhoto ? "Загружаем изображение…" : "Добавить изображение"
        return VStack(alignment: .leading, spacing: 8) {
            PhotosPicker(selection: $photoPick, matching: .images) {
                if hasImage {
                    Rectangle().fill(RollappStyle.card).aspectRatio(4.0 / 3, contentMode: .fit)
                        .overlay {
                            GeometryReader { frame in
                                if let photo {
                                    Image(uiImage: photo.preview).resizable().scaledToFill()
                                        .frame(width: frame.size.width, height: frame.size.height)
                                } else if let cover {
                                    WishCover(url: cover, symbol: space.symbol, ratio: 4.0 / 3, corner: 12)
                                }
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .contentShape(Rectangle())
                } else {
                    VStack(spacing: 4) {
                        RollappGlyph(symbol: "photo")
                            .frame(width: 32, height: 32)
                            .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 10))
                        Text(emptyLabel)
                            .font(RollappStyle.font(14, weight: 600))
                        Text("JPG, PNG или WEBP · до 8 МБ")
                            .font(RollappStyle.font(13))
                            .foregroundStyle(RollappStyle.muted)
                    }
                    .multilineTextAlignment(.center)
                    .padding(16)
                    .frame(maxWidth: .infinity, minHeight: 128)
                    .background(RollappStyle.card.opacity(0.3), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
                    .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(hasImage ? "Сменить фотографию желания" : emptyLabel)
            .accessibilityHint(hasImage ? "" : "JPG, PNG или WEBP · до 8 МБ")
            .accessibilityIdentifier("native-wish-image")
            .disabled(busy)
            if let imageError { Text(imageError).font(RollappStyle.font(13)).foregroundStyle(.red) }
        }
    }

    private var linkField: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: RollappStyle.gap) {
                fieldLabel(space == .places ? "Ссылка из Яндекс Карт" : space == .food ? "Ссылка на продукт" : "Ссылка")
                Spacer(minLength: 0)
                Button(metadataRequest == nil ? "Заполнить по ссылке" : "Заполняем…") {
                    Task { await recognize() }
                }
                .font(RollappStyle.font(13, weight: 600))
                .frame(minHeight: RollappStyle.control)
                .disabled(url.trimmed.isEmpty || metadataRequest != nil || busy)
                .accessibilityIdentifier("native-wish-recognize")
            }
            rawField("Ссылка", placeholder: space == .transport ? "https://auto.ru/cars/used/sale/…" : "https://…",
                     text: $url, id: "url", keyboard: .URL)
            if let metadataNote {
                Text(metadataNote).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-wish-metadata")
            }
        }
    }

    private var descriptionField: some View {
        TextField("Опишите желание", text: tracked($description, .description), axis: .vertical)
            .focused($focusedField, equals: "description")
            .lineLimit(3...6)
            .font(RollappStyle.font(18))
            .accessibilityLabel("Описание желания").accessibilityIdentifier("native-wish-description")
            .padding(12)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }

    private var priceField: some View {
        VStack(alignment: .leading, spacing: 8) {
            fieldLabel("Цена")
            HStack(spacing: RollappStyle.gap) {
                rawField("Цена", placeholder: "0", text: tracked($price, .price), id: "price", keyboard: .decimalPad)
                Menu {
                    ForEach(Self.currencies, id: \.0) { code, symbol in
                        Button(symbol + " " + code) { tracked($currency, .currency).wrappedValue = code }
                    }
                } label: {
                    Text(Self.currencies.first { $0.0 == currency }?.1 ?? currency)
                        .font(RollappStyle.font(18))
                        .frame(width: 84, height: RollappStyle.control)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Валюта")
                .accessibilityValue(currency)
            }
        }
    }

    private var listFields: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            HStack {
                fieldLabel("Списки")
                Spacer(minLength: 0)
                Button("Новый список") {
                    focusedField = nil
                    creatingList = true
                }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityFocused($newListFocused)
                    .accessibilityIdentifier("native-wish-new-list")
                    .disabled(busy)
            }
            if visibleLists.isEmpty {
                Text("В этом пространстве пока нет списков.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
            } else {
                ForEach(visibleLists) { list in
                    toggle(list.title, value: .init(get: { selectedLists.contains(list.id) }, set: { selected in
                        if selected { selectedLists.insert(list.id) } else { selectedLists.remove(list.id) }
                    }), symbol: nil, id: "list-" + list.id)
                }
            }
        }
    }

    private func toggle(_ label: String, value: Binding<Bool>, symbol: String?, id: String) -> some View {
        Toggle(isOn: value) {
            HStack(spacing: 12) {
                if let symbol { RollappGlyph(symbol: symbol).accessibilityHidden(true) }
                Text(label).font(RollappStyle.font(18))
            }
        }
        .tint(RollappStyle.muted)
        .frame(minHeight: RollappStyle.control)
        .accessibilityIdentifier("native-wish-" + id)
    }

    private func fieldLabel(_ label: String) -> some View { Text(label).font(RollappStyle.font(16, weight: 600)) }

    @ViewBuilder private var titleField: some View {
        let value = tracked($title, .title)
        if space == .products {
            VStack(alignment: .leading, spacing: 8) {
                fieldLabel("Название")
                NativeProductTitleField(value: value, placeholder: "Название желания", identifier: "native-wish-title",
                                        bordered: true, active: !busy && !creatingList && !confirmDelete)
            }
        } else {
            textField("Название", placeholder: "Название желания", text: value, id: "title")
        }
    }

    private var editedVehicleMake: Binding<String> {
        .init(get: { vehicleMake }, set: { make in
            guard vehicleMake != make else { return }
            manuallyEdited.formUnion([.vehicleMake, .vehicleModel])
            vehicleMake = make
            vehicleModel = ""
        })
    }

    private func textField(_ label: String, placeholder: String, text: Binding<String>, id: String,
                           keyboard: UIKeyboardType = .default) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            fieldLabel(label)
            rawField(label, placeholder: placeholder, text: text, id: id, keyboard: keyboard)
        }
    }

    private func rawField(_ label: String, placeholder: String, text: Binding<String>, id: String,
                          keyboard: UIKeyboardType) -> some View {
        TextField(placeholder, text: text)
            .focused($focusedField, equals: id)
            .font(RollappStyle.font(18)).keyboardType(keyboard)
            .textInputAutocapitalization(keyboard == .URL ? .never : .sentences)
            .autocorrectionDisabled(keyboard == .URL)
            .accessibilityLabel(label).accessibilityIdentifier("native-wish-" + id)
            .rollappWishInput()
    }

    private func footer(wide: Bool) -> some View {
        RollappSheetFooter {
            if !wide {
                Button(action: requestClose) { RollappControl(symbol: "arrow.left", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Назад").accessibilityIdentifier("native-wish-back")
                    .keyboardShortcut(.cancelAction)
                    .disabled(busy)
            }
            Button(saveLabel) { Task { await save() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityIdentifier("native-wish-save")
                .disabled(busy || title.trimmed.isEmpty)
            if editing {
                Button(role: .destructive) {
                    focusedField = nil
                    confirmDelete = true
                } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Удалить желание").accessibilityIdentifier("native-wish-delete")
                .accessibilityFocused($deleteFocused)
                .disabled(busy)
            }
        }
    }

    private func tracked(_ binding: Binding<String>, _ field: MetadataField) -> Binding<String> {
        .init(get: { binding.wrappedValue }, set: { value in
            manuallyEdited.insert(field)
            binding.wrappedValue = value
        })
    }

    private func resolveAssistantList() {
        guard !resolvedAssistantList, store.board != nil,
              let name = route.assistantDraft?.listName?.nonempty else { return }
        resolvedAssistantList = true
        let matches = allLists.filter { $0.title.trimmed.localizedCaseInsensitiveCompare(name) == .orderedSame }
        if matches.count == 1, let match = matches.first {
            space = match.category
            selectedLists.insert(match.id)
        }
    }

    private func requestClose() {
        if !busy && !creatingList && !confirmDelete { close() }
    }

    private func loadPhoto() async {
        guard let photoPick else { return }
        imageError = nil
        loadingPhoto = true
        defer { loadingPhoto = false; self.photoPick = nil }
        do {
            guard let data = try await photoPick.loadTransferable(type: Data.self), let draft = NativePhotoDraft(data: data) else {
                imageError = "Выберите изображение размером до 8 МБ."
                return
            }
            try Task.checkCancellation()
            manuallyEdited.insert(.image)
            photo = draft
        } catch is CancellationError {
            return
        } catch {
            imageError = "Не удалось открыть изображение."
        }
    }

    private func recognize() async {
        let address = url.trimmed
        guard !busy, let accountID else { return }
        guard RollappURL.link(address, allowHTTP: true) != nil else {
            metadataNote = "Нужна полная ссылка, начинающаяся с http:// или https://."
            return
        }
        let request = UUID()
        let selection = space
        metadataRequest = request
        metadataNote = nil
        defer { if metadataRequest == request { metadataRequest = nil } }
        do {
            let metadata: NativeWishMetadata?
            do { metadata = try await store.wishMetadata(address: address, accountID: accountID) }
            catch where selection == .transport { metadata = nil }
            guard metadataRequest == request, address == url.trimmed, space == selection, !Task.isCancelled else { return }
            let vehicle = selection == .transport
                ? try? await store.matchWishVehicle(address: address, metadata: metadata, accountID: accountID) : nil
            guard metadataRequest == request, address == url.trimmed, space == selection, !Task.isCancelled else { return }
            if !manuallyEdited.contains(.title), let value = metadata?.title?.nonempty { title = String(value.prefix(160)) }
            if !manuallyEdited.contains(.description), let value = metadata?.description?.nonempty { description = String(value.prefix(1000)) }
            if !manuallyEdited.contains(.price), let value = metadata?.price, (0...999999999).contains(value) { price = String(value) }
            if !manuallyEdited.contains(.currency), let value = metadata?.currency?.uppercased(),
               Self.currencies.contains(where: { $0.0 == value }) { currency = value }
            if !manuallyEdited.contains(.image), metadata?.previewFallback != true,
               let value = metadata?.imageUrl?.nonempty, value.utf16.count <= 2_000, RollappURL.link(value) != nil { imageAddress = value }
            if let make = vehicle?.make.nonempty {
                if !manuallyEdited.contains(.vehicleMake) && !manuallyEdited.contains(.vehicleModel) {
                    vehicleMake = make
                    vehicleModel = vehicle?.model.nonempty ?? ""
                }
                let label = [make, vehicle?.model.nonempty].compactMap { $0 }.joined(separator: " ")
                metadataNote = "Объявление прочитано: \(label). Проверьте марку и модель."
            } else if selection == .transport {
                metadataNote = "Не удалось определить марку и модель. Выберите их в форме."
            } else {
                metadataNote = metadata?.previewFallback == true ? "Заполните недостающие данные карточки вручную." : "Проверьте данные карточки."
            }
        } catch is CancellationError {
            return
        } catch {
            if metadataRequest == request && address == url.trimmed && space == selection { metadataNote = error.localizedDescription }
        }
    }

    private func makeDraft() throws -> WishDraft {
        let title = title.trimmed
        let description = description.trimmed
        let url = url.trimmed
        let fundraiser = fundraiser.trimmed
        guard (1...160).contains(title.utf16.count), description.utf16.count <= 1000,
              url.utf16.count <= 2000, fundraiser.utf16.count <= 2000,
              vehicleMake.trimmed.utf16.count <= 120, vehicleModel.trimmed.utf16.count <= 120 else {
            throw RollappAPIError.response(400, "Проверьте длину полей желания.")
        }
        guard url.isEmpty || url == route.wish?.url || RollappURL.link(url, allowHTTP: true) != nil,
              fundraiser.isEmpty || fundraiser == route.wish?.fundraisingUrl || RollappURL.link(fundraiser, allowHTTP: true) != nil else {
            throw RollappAPIError.response(400, "Введите ссылку, начиная с https:// или http://.")
        }
        guard price.trimmed.isEmpty || inputAmount.map({ (0...999999999).contains($0) }) == true else {
            throw RollappAPIError.response(400, "Проверьте цену.")
        }
        let originalIDs = Set(route.wish?.listIds ?? [])
        let general = Set((store.board?.lists ?? []).filter(\.isGeneral).map(\.id))
        let nextIDs = selectedLists.subtracting(general)
        var draft = WishDraft(title: title, description: description, url: url, price: inputAmount,
            currency: currency, privacy: privateWish ? "private" : "inherit", space: editing ? nil : space.rawValue,
            listIds: !editing || selectedLists != originalIDs ? nextIDs.sorted() : nil,
            imageUrl: imageAddress == route.wish?.imageUrl ? nil : imageAddress)
        draft.fundraisingUrl = fundraiser == (route.wish?.fundraisingUrl ?? "") ? nil : fundraiser
        draft.vehicleMake = vehicleMake.trimmed == (route.wish?.vehicleMake ?? "") ? nil : vehicleMake.trimmed
        draft.vehicleModel = vehicleModel.trimmed == (route.wish?.vehicleModel ?? "") ? nil : vehicleModel.trimmed
        draft.allowMultiple = multiple == (route.wish?.allowMultiple ?? false) ? nil : multiple
        draft.eventDate = eventDate.nonempty
        draft.updatesEventDate = eventDate != (route.wish?.eventDate ?? "")
        let ids = Set(participants.map(\.id))
        if editing {
            let previous = Set((route.wish?.participants ?? []).map(\.id))
            if previous != ids {
                draft.participantChanges = .init(add: ids.subtracting(previous).sorted(), remove: previous.subtracting(ids).sorted())
            }
        } else {
            draft.participantIds = ids.sorted()
        }
        return draft
    }

    private func save() async {
        guard !busy, let accountID else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            var draft = try makeDraft()
            let asset: NativeProseImageAsset?
            if let photo {
                if let submittedPhoto, submittedPhoto.0 == photo.id { asset = submittedPhoto.1 }
                else {
                    let staged = try await store.stageImage(photo.file, expectedAccountID: accountID)
                    submittedPhoto = (photo.id, staged)
                    asset = staged
                }
                draft.imageUrl = asset?.address
            } else { asset = nil }
            let saved = try await store.saveWish(draft, id: route.wish?.id, expectedAccountID: accountID)
            if let asset, saved.imageUrl != asset.address { await asset.release() }
            guard self.accountID == accountID else { return }
            didSave(saved)
            close()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove() async {
        guard !busy, let id = route.wish?.id, let accountID else { return }
        deleting = true
        error = nil
        defer { deleting = false }
        do {
            try await store.deleteWish(id, expectedAccountID: accountID)
            guard self.accountID == accountID else { return }
            didDelete(id)
            close()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
            deleteFocused = true
        }
    }
}

private struct NativeWishParticipants: View {
    @EnvironmentObject private var store: RollappStore
    @Binding var participants: [NativeWishParticipant]
    let space: WishSpace
    let accountID: String
    let disabled: Bool
    let focusedField: FocusState<String?>.Binding
    @State private var showing = false
    @State private var search = ""
    @State private var results: Result<[RollappPerson], Error>?
    @AccessibilityFocusState private var addFocused: Bool

    private var term: String { search.trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "@")).lowercased() }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Совместное желание".uppercased()).font(RollappStyle.font(13, weight: 600)).tracking(1)
            Text("После сохранения участники увидят эту карточку в пространстве «\(space.title)» на своей доске.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            ForEach(participants) { person in
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(person.name).font(RollappStyle.font(18))
                        Text("@" + person.username).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                    Spacer(minLength: 0)
                    Button(role: .destructive) {
                        participants.removeAll { $0.id == person.id }
                        addFocused = true
                    } label: {
                        RollappControl(symbol: "xmark", destructive: true)
                    }
                    .buttonStyle(.plain).accessibilityLabel("Убрать участника " + person.name)
                }
                .padding(.horizontal, 12)
                .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 14))
            }
            Button("Добавить участника") {
                showing.toggle()
                if !showing { search = ""; results = nil }
            }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityFocused($addFocused)
            .disabled(participants.count >= 20)
            if showing {
                TextField("Имя или @username", text: $search)
                    .focused(focusedField, equals: "participant")
                    .font(RollappStyle.font(18)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityIdentifier("native-wish-participant-search")
                    .padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                if term.count >= 2 { searchResults }
            }
        }
        .disabled(disabled)
        .task(id: term) { await lookup() }
    }

    @ViewBuilder private var searchResults: some View {
        switch results {
        case let .success(people):
            let selected = Set(participants.map(\.id))
            let matches = people.filter { $0.id != accountID && !selected.contains($0.id) }
            if matches.isEmpty { Text("Никого не нашли").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
            ForEach(matches.prefix(8)) { person in
                Button(person.name + " @" + person.username) {
                    guard participants.count < 20 else { return }
                    participants.append(.init(id: person.id, name: person.name, username: person.username))
                    search = ""
                    showing = false
                    addFocused = true
                }
                .buttonStyle(RollappPageActionStyle(stretches: true))
            }
        case let .failure(error): Text(error.localizedDescription).font(RollappStyle.font(13)).foregroundStyle(.red)
        case nil: ProgressView("Ищем пользователей…")
        }
    }

    private func lookup() async {
        results = nil
        let term = term
        guard showing, (2...80).contains(term.count) else { return }
        do {
            try await Task.sleep(for: .milliseconds(250))
            let people = try await store.people(scope: .discover, search: term, expectedAccountID: accountID)
            guard !Task.isCancelled, self.term == term else { return }
            results = .success(people.sorted { ($0.username == term ? 0 : 1) < ($1.username == term ? 0 : 1) })
        } catch is CancellationError {
            return
        } catch {
            if self.term == term { results = .failure(error) }
        }
    }
}
