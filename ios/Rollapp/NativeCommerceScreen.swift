import MapKit
import SwiftUI

private struct NativeStoreCat: Identifiable, Codable, Hashable {
    let id: String
    let name: String
    let mood: String
    let imagePath: String

    var title: String { "\(name) кот\(mood.isEmpty ? "" : " — \(mood)")" }
    var imageURL: URL { RollappURL.page(imagePath) }

    static let all: [Self] = [
        .init(id: "red", name: "Красный", mood: "Злой", imagePath: "store/cats/red-angry.webp"),
        .init(id: "white", name: "Белый", mood: "Милаха", imagePath: "store/cats/white-cute.webp"),
        .init(id: "blue", name: "Синий", mood: "Уставший", imagePath: "store/cats/blue-tired.webp"),
        .init(id: "pink", name: "Розовый", mood: "Влюблён", imagePath: "store/cats/pink-in-love.webp"),
        .init(id: "black", name: "Чёрный", mood: "Крутой", imagePath: "store/cats/black-cool.webp"),
        .init(id: "gold", name: "Золотой", mood: "", imagePath: "store/cats/gold.png"),
    ]
}

private struct NativeCDEKCity: Identifiable, Codable, Hashable {
    let code: String
    let name: String
    let region: String
    let label: String
    var id: String { code }
}

private struct NativeCDEKCoordinates: Codable, Hashable {
    let latitude: Double
    let longitude: Double
}

private struct NativeCDEKPoint: Identifiable, Codable, Hashable {
    let code: String
    let cityCode: String
    let city: String
    let region: String
    let address: String
    let fullAddress: String
    let workTime: String
    let note: String
    let metro: String
    let coordinates: NativeCDEKCoordinates?
    var id: String { code }
}

private struct NativeCitiesResponse: Decodable { let cities: [NativeCDEKCity] }
private struct NativePointsResponse: Decodable {
    let points: [NativeCDEKPoint]
    let total: Int
    let nextOffset: Int?
}

private struct NativeCatPurchaseIntent: Codable {
    let cat: NativeStoreCat
    let point: NativeCDEKPoint
    let idempotencyKey: String
    let expectedPrice: Int
}

private struct NativeCatPurchaseResult {
    let id: String
    let status: String
    let amount: Int
    let point: NativeCDEKPoint
}

struct NativeStoreScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @State private var checkout: NativeStoreCat?
    @State private var pending: NativeCatPurchaseIntent?
    @State private var ordersOpen = false
    @State private var notice: String?

    private var accountID: String {
        if case let .signedIn(account) = store.session { return account.id }
        return "signed-out"
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        if let pending {
                            HStack(spacing: 12) {
                                Image(systemName: "clock.arrow.circlepath").font(.system(size: 22))
                                VStack(alignment: .leading, spacing: 3) {
                                    Text("Покупка ожидает проверки").font(RollappStyle.font(17, weight: 650))
                                    Text("\(pending.cat.title) · \(pending.expectedPrice) роллов")
                                        .font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
                                }
                                Spacer()
                                Button("Проверить") { checkout = pending.cat }
                            }
                            .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
                            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
                        }
                        if let notice {
                            Label(notice, systemImage: "checkmark.circle.fill")
                                .font(RollappStyle.font(16, weight: 600)).foregroundStyle(.green)
                        }
                        LazyVGrid(columns: RollappStyle.wishColumns(geometry.size.width),
                                  spacing: geometry.size.width <= 640 ? 32 : 48) {
                            ForEach(NativeStoreCat.all) { cat in
                                VStack(alignment: .leading, spacing: 10) {
                                    ZStack(alignment: .bottomTrailing) {
                                        WishCover(url: cat.imageURL, symbol: "cat", ratio: 236.0 / 286,
                                                  corner: geometry.size.width <= 820 ? 15 : 20)
                                        Button { checkout = cat } label: {
                                            Image(systemName: "circle.hexagongrid.fill")
                                                .font(.system(size: 20)).frame(width: 48, height: 48)
                                                .foregroundStyle(.white).background(.black, in: Circle())
                                        }
                                        .accessibilityLabel("Купить «\(cat.title)» за 1000 роллов")
                                        .padding(10)
                                    }
                                    Text(cat.title).font(RollappStyle.font(18, weight: 500)).lineLimit(2)
                                    Label("1 000", systemImage: "circle.hexagongrid")
                                        .font(RollappStyle.font(16, weight: 600)).foregroundStyle(RollappStyle.muted)
                                }
                            }
                        }
                    }
                    .frame(maxWidth: 1024, alignment: .leading)
                    .padding(RollappStyle.inset(geometry.size.width)).frame(maxWidth: .infinity)
                }
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Магазин")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Заказы", systemImage: "shippingbox") { ordersOpen = true }
                }
            }
        }
        .preferredColorScheme(.dark)
        .onAppear { pending = Self.restore(accountID) }
        .sheet(isPresented: $ordersOpen) { NativeOrdersScreen() }
        .sheet(item: $checkout) { cat in
            NativeCatCheckoutScreen(cat: cat, restored: pending?.cat.id == cat.id ? pending : nil,
                                    accountID: accountID) { result in
                pending = nil
                notice = result.status == "refunded" ? "Роллы уже возвращены." : "«\(cat.title)» куплен за \(result.amount) роллов."
                checkout = nil
            }
        }
    }

    fileprivate static func storageKey(_ accountID: String) -> String { "rollapp.native.pending-cat-purchase.\(accountID)" }

    private static func restore(_ accountID: String) -> NativeCatPurchaseIntent? {
        guard let data = UserDefaults.standard.data(forKey: storageKey(accountID)),
              let intent = try? JSONDecoder().decode(NativeCatPurchaseIntent.self, from: data),
              NativeStoreCat.all.contains(where: { $0.id == intent.cat.id }), intent.expectedPrice == 1000 else { return nil }
        return intent
    }
}

private struct NativeCatCheckoutScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let cat: NativeStoreCat
    let restored: NativeCatPurchaseIntent?
    let accountID: String
    let completed: (NativeCatPurchaseResult) -> Void

    @State private var cities: [NativeCDEKCity] = []
    @State private var cityCode = ""
    @State private var search = ""
    @State private var points: [NativeCDEKPoint] = []
    @State private var total = 0
    @State private var offset = 0
    @State private var nextOffset: Int?
    @State private var point: NativeCDEKPoint?
    @State private var review = false
    @State private var loadingCities = true
    @State private var searching = false
    @State private var verification: String?
    @State private var result: NativeCatPurchaseResult?
    @State private var error: String?

    init(cat: NativeStoreCat, restored: NativeCatPurchaseIntent?, accountID: String,
         completed: @escaping (NativeCatPurchaseResult) -> Void) {
        self.cat = cat; self.restored = restored; self.accountID = accountID; self.completed = completed
        _point = State(initialValue: restored?.point)
        _cityCode = State(initialValue: restored?.point.cityCode ?? "")
        _review = State(initialValue: restored != nil)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    HStack(spacing: 14) {
                        NativeRemoteImage(url: cat.imageURL) { Image(systemName: "cat").font(.system(size: 30)) }
                            .frame(width: 72, height: 72).clipShape(RoundedRectangle(cornerRadius: 14))
                        VStack(alignment: .leading, spacing: 5) {
                            Text(cat.title).font(RollappStyle.font(18, weight: 650))
                            Label("1 000 роллов", systemImage: "circle.hexagongrid")
                                .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                        }
                    }
                    if let result { success(result) }
                    else if review, let point { confirmation(point) }
                    else { picker }
                }
                .frame(maxWidth: 720, alignment: .leading).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle(result != nil ? "Кот куплен" : review ? "Подтверждение" : "Пункт CDEK")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") { dismiss() }.disabled(store.isSaving)
                }
            }
        }
        .preferredColorScheme(.dark)
        .task { await loadCities() }
        .rollappError($error)
    }

    private var picker: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Шаг 1 из 2 · Выберите пункт выдачи").font(RollappStyle.font(18, weight: 600))
            if loadingCities { ProgressView("Загружаем города…") }
            else {
                Picker("Город", selection: $cityCode) {
                    Text("Выберите город").tag("")
                    ForEach(cities) { Text($0.label).tag($0.code) }
                }
                .pickerStyle(.menu).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .onChange(of: cityCode) { _, _ in points = []; point = nil; offset = 0 }
            }
            commerceField("Адрес пункта выдачи", text: $search, prompt: "Улица и номер дома")
                .disabled(cityCode.isEmpty)
            Button("Найти пункты", systemImage: "magnifyingglass") { Task { await findPoints(offset: 0) } }
                .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
                .disabled(cityCode.isEmpty || searching)
            if searching { ProgressView("Ищем пункты CDEK…") }
            else if !points.isEmpty {
                Text("Найдено пунктов: \(total)").font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
                ForEach(points) { item in
                    Button { point = item } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: point?.code == item.code ? "checkmark.circle.fill" : "circle")
                                .font(.system(size: 22)).frame(width: 32, height: 48)
                            pointDetails(item)
                        }
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                    }.buttonStyle(.plain)
                }
                HStack {
                    Button("Предыдущие") { Task { await findPoints(offset: max(0, offset - 3)) } }.disabled(offset == 0)
                    Spacer()
                    Button("Следующие") { if let nextOffset { Task { await findPoints(offset: nextOffset) } } }
                        .disabled(nextOffset == nil)
                }.frame(minHeight: 48)
            }
            if let point {
                nativePointMap(point)
                Button("Продолжить") { review = true }.buttonStyle(.borderedProminent)
                    .frame(maxWidth: .infinity, minHeight: 48)
            }
        }
    }

    private func confirmation(_ point: NativeCDEKPoint) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Шаг 2 из 2 · Проверьте покупку").font(RollappStyle.font(18, weight: 600))
            pointDetails(point).padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
            nativePointMap(point)
            Text("После подтверждения с кошелька спишется 1 000 роллов.")
                .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            if let verification {
                Label(verification, systemImage: "info.circle").font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            }
            if restored != nil || verification != nil {
                Button("Проверить покупку", systemImage: "arrow.clockwise") { Task { await check() } }
                    .buttonStyle(.borderedProminent).frame(maxWidth: .infinity, minHeight: 48)
                Button("Повторить оплату", systemImage: "circle.hexagongrid") { Task { await purchase(point) } }
                    .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
            } else {
                Button("Купить за 1 000", systemImage: "circle.hexagongrid") { Task { await purchase(point) } }
                    .buttonStyle(.borderedProminent).frame(maxWidth: .infinity, minHeight: 48)
            }
            Button("Изменить пункт") { review = false }.buttonStyle(.bordered)
                .frame(maxWidth: .infinity, minHeight: 48).disabled(store.isSaving)
        }
    }

    private func success(_ result: NativeCatPurchaseResult) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Label(result.status == "refunded" ? "Роллы возвращены" : "Покупка оформлена",
                  systemImage: result.status == "refunded" ? "arrow.uturn.backward.circle.fill" : "checkmark.circle.fill")
                .font(RollappStyle.font(24, weight: 680)).foregroundStyle(.green)
            pointDetails(result.point).padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
            Text("Заказ № \(result.id)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Button("Готово") { completed(result) }.buttonStyle(.borderedProminent)
                .frame(maxWidth: .infinity, minHeight: 48)
        }
    }

    @ViewBuilder private func nativePointMap(_ point: NativeCDEKPoint) -> some View {
        if let coordinates = point.coordinates {
            let coordinate = CLLocationCoordinate2D(latitude: coordinates.latitude, longitude: coordinates.longitude)
            Map(initialPosition: .region(.init(center: coordinate,
                                                span: .init(latitudeDelta: 0.015, longitudeDelta: 0.015)))) {
                Marker("CDEK \(point.code)", coordinate: coordinate)
            }
            .frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 16))
            .accessibilityLabel("Карта пункта CDEK: \(point.city), \(point.address)")
        }
    }

    private func pointDetails(_ point: NativeCDEKPoint) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("\(point.city), \(point.address)").font(RollappStyle.font(17, weight: 600))
            Text("\(point.region) · CDEK \(point.code)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if !point.workTime.isEmpty { Text(point.workTime).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
            if !point.metro.isEmpty { Text("Метро: \(point.metro)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
        }
    }

    private func loadCities() async {
        loadingCities = true
        defer { loadingCities = false }
        do {
            let data = try await store.nativeData(path: "/api/delivery/cdek/cities")
            cities = try JSONDecoder().decode(NativeCitiesResponse.self, from: data).cities
        } catch { self.error = error.localizedDescription }
    }

    private func findPoints(offset: Int) async {
        guard !cityCode.isEmpty else { return }
        searching = true
        defer { searching = false }
        do {
            var allowed = CharacterSet.alphanumerics; allowed.insert(charactersIn: "-._~")
            let query = search.trimmed.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
            let city = cityCode.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
            let data = try await store.nativeData(path: "/api/delivery/cdek/points?cityCode=\(city)&q=\(query)&offset=\(offset)&limit=3")
            let response = try JSONDecoder().decode(NativePointsResponse.self, from: data)
            points = response.points; total = response.total; nextOffset = response.nextOffset; self.offset = offset
            if !points.contains(where: { $0.code == point?.code }) { point = nil }
        } catch { self.error = error.localizedDescription }
    }

    private func purchase(_ point: NativeCDEKPoint) async {
        // После неясного сетевого результата повтор обязан сохранить тот же
        // idempotency key: сервер мог уже принять оплату до разрыва связи.
        let intent = restored ?? Self.restoredIntent(accountID) ?? NativeCatPurchaseIntent(
            cat: cat,
            point: point,
            idempotencyKey: UUID().uuidString.lowercased(),
            expectedPrice: 1000
        )
        do {
            try persist(intent)
            let data = try await store.nativeJSON(path: "/api/rolls/purchases", method: "POST", object: [
                "productId": "cat:\(intent.cat.id)", "idempotencyKey": intent.idempotencyKey,
                "pickupPointCode": intent.point.code, "expectedPrice": intent.expectedPrice,
            ])
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let purchase = root["purchase"] as? [String: Any],
                  let id = purchase["id"] as? String else { throw RollappAPIError.invalidResponse }
            clear()
            result = .init(id: id, status: purchase["status"] as? String ?? "placed",
                           amount: (purchase["amount"] as? NSNumber)?.intValue ?? intent.expectedPrice,
                           point: intent.point)
        } catch {
            verification = "Ответ об оплате пока не подтверждён. Проверьте заказ перед повтором."
            self.error = error.localizedDescription
        }
    }

    private func check() async {
        guard let intent = restored ?? Self.restoredIntent(accountID) else {
            verification = "Сохранённый запрос не найден."
            return
        }
        do {
            let data = try await store.nativeData(path: "/api/rolls/purchases/\(intent.idempotencyKey)")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            guard let purchase = root["purchase"] as? [String: Any] else {
                verification = "Заказ пока не найден. Можно повторить оплату с тем же номером запроса."
                return
            }
            let delivery = purchase["delivery"] as? [String: Any]
            let savedPoint = delivery?["point"] as? [String: Any]
            guard purchase["productId"] as? String == "cat:\(intent.cat.id)",
                  (purchase["amount"] as? NSNumber)?.intValue == intent.expectedPrice,
                  savedPoint?["code"] as? String == intent.point.code,
                  let id = purchase["id"] as? String else {
                verification = "Номер запроса занят другой покупкой. Не повторяйте оплату."
                return
            }
            clear()
            result = .init(id: id, status: purchase["status"] as? String ?? "placed",
                           amount: intent.expectedPrice, point: intent.point)
        } catch { self.error = error.localizedDescription }
    }

    private func persist(_ intent: NativeCatPurchaseIntent) throws {
        UserDefaults.standard.set(try JSONEncoder().encode(intent), forKey: NativeStoreScreen.storageKey(accountID))
    }
    private func clear() { UserDefaults.standard.removeObject(forKey: NativeStoreScreen.storageKey(accountID)); verification = nil }
    private static func restoredIntent(_ accountID: String) -> NativeCatPurchaseIntent? {
        guard let data = UserDefaults.standard.data(forKey: NativeStoreScreen.storageKey(accountID)) else { return nil }
        return try? JSONDecoder().decode(NativeCatPurchaseIntent.self, from: data)
    }
}

private struct NativeOrder: Identifiable {
    let id: String
    let productID: String
    let title: String
    let amount: Int
    let createdAt: String
    let status: String
    let point: NativeCDEKPoint?
    let personalOffer: Bool
    let settlement: NativeOrderSettlement?
}

private struct NativeOrderSettlement {
    let role: String
    let participant: String
    let source: String
    let reviewUntil: String
    let actions: [String]
    let events: [NativeOrderEvent]
}

private struct NativeOrderEvent: Identifiable {
    let id = UUID()
    let action: String
    let note: String
    let createdAt: String
}

private struct NativeReceiptRoute: Identifiable { let id: String }
private struct NativeOrderActionRoute: Identifiable { let id = UUID(); let order: NativeOrder; let action: String }

struct NativeOrdersScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @State private var orders: [NativeOrder] = []
    @State private var loading = true
    @State private var error: String?
    @State private var refund: NativeOrder?
    @State private var receipt: NativeReceiptRoute?
    @State private var action: NativeOrderActionRoute?

    var body: some View {
        NavigationStack {
            Group {
                if loading { ProgressView("Загружаем заказы…") }
                else if orders.isEmpty {
                    ContentUnavailableView("Заказов пока нет", systemImage: "shippingbox",
                                           description: Text("Здесь будут ваши покупки и продажи за роллы."))
                } else {
                    ScrollView {
                        LazyVStack(spacing: 16) { ForEach(orders) { orderCard($0) } }
                            .frame(maxWidth: 760).padding(16).frame(maxWidth: .infinity)
                    }.refreshable { await load() }
                }
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Заказы").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
        .task { await load() }
        .sheet(item: $receipt) { NativeReceiptScreen(recordID: $0.id) }
        .sheet(item: $action) { route in
            NativeOrderActionScreen(order: route.order, action: route.action) { Task { await load() }; action = nil }
        }
        .confirmationDialog("Вернуть товар?", isPresented: Binding(get: { refund != nil }, set: { if !$0 { refund = nil } }),
                            titleVisibility: .visible) {
            Button("Вернуть", role: .destructive) { Task { await refundOrder() } }
            Button("Отмена", role: .cancel) { refund = nil }
        } message: { Text(refund.map { "\($0.amount) роллов вернутся в исходный источник оплаты." } ?? "") }
        .rollappError($error)
    }

    private func orderCard(_ order: NativeOrder) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            orderHeader(order)
            Text(order.title).font(RollappStyle.font(22, weight: 650))
            if let settlement = order.settlement {
                Text("\(settlement.role == "buyer" ? "Продавец" : "Покупатель"): \(settlement.participant)")
                    .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            }
            HStack {
                Label(order.amount.formatted(), systemImage: "circle.hexagongrid")
                    .font(RollappStyle.font(18, weight: 650))
                Spacer()
                Text(Self.dateText(order.createdAt)).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            orderDelivery(order)
            orderEvents(order)
            orderActionButtons(order)
            HStack(spacing: 8) {
                if order.settlement == nil && order.status != "refunded" && !order.personalOffer {
                    Button("Вернуть") { refund = order }.buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
                }
                Button("Квитанция") { receipt = .init(id: order.id) }
                    .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
            }
        }
        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border))
    }

    private func orderHeader(_ order: NativeOrder) -> some View {
        HStack {
            Text("№ \(order.id.prefix(8).uppercased())")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Spacer()
            Text(Self.statusLabel(order.status)).font(RollappStyle.font(13, weight: 650))
                .padding(.horizontal, 10).frame(minHeight: 28)
                .background(RollappStyle.secondary, in: Capsule())
        }
    }

    @ViewBuilder private func orderDelivery(_ order: NativeOrder) -> some View {
        if let point = order.point {
            Label {
                VStack(alignment: .leading) {
                    Text("CDEK · \(point.city)").font(RollappStyle.font(16, weight: 600))
                    Text("\(point.address) · \(point.code)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            } icon: { Image(systemName: "mappin.and.ellipse") }
        }
    }

    @ViewBuilder private func orderEvents(_ order: NativeOrder) -> some View {
        if let settlement = order.settlement, !settlement.events.isEmpty {
            DisclosureGroup("История заказа") {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(settlement.events) { event in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(Self.eventLabel(event.action)).font(RollappStyle.font(15, weight: 600))
                            if !event.note.isEmpty {
                                Text(event.note).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
                            }
                            Text(Self.dateText(event.createdAt)).font(RollappStyle.font(12)).foregroundStyle(RollappStyle.muted)
                        }
                        .padding(.leading, 12)
                        .overlay(alignment: .leading) { Rectangle().fill(RollappStyle.border).frame(width: 1) }
                    }
                }.padding(.top, 8)
            }.tint(RollappStyle.foreground)
        }
    }

    @ViewBuilder private func orderActionButtons(_ order: NativeOrder) -> some View {
        if let settlement = order.settlement, !settlement.actions.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(settlement.actions, id: \.self) { name in
                        if ["fulfill", "accept", "claim"].contains(name) {
                            Button(Self.actionLabel(name)) { action = .init(order: order, action: name) }
                                .buttonStyle(.borderedProminent).frame(minHeight: 48)
                        } else {
                            Button(Self.actionLabel(name)) { action = .init(order: order, action: name) }
                                .buttonStyle(.bordered).frame(minHeight: 48)
                        }
                    }
                }
            }.scrollIndicators(.hidden)
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let data = try await store.nativeData(path: "/api/rolls/orders")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = root["orders"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            orders = rows.compactMap(Self.parseOrder)
        } catch { self.error = error.localizedDescription }
    }

    private func refundOrder() async {
        guard let target = refund, commerceValidID(target.id) else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/rolls/orders/\(target.id)/refund", method: "POST", object: [:])
            refund = nil; await load()
        } catch { self.error = error.localizedDescription }
    }

    private static func parseOrder(_ row: [String: Any]) -> NativeOrder? {
        guard let id = row["id"] as? String else { return nil }
        let delivery = row["delivery"] as? [String: Any]
        let point = (delivery?["point"] as? [String: Any]).flatMap(parsePoint)
        let rawSettlement = row["settlement"] as? [String: Any]
        let settlement = rawSettlement.map { item in
            NativeOrderSettlement(role: item["role"] as? String ?? "", participant: item["participant"] as? String ?? "",
                source: item["source"] as? String ?? "", reviewUntil: item["reviewUntil"] as? String ?? "",
                actions: item["actions"] as? [String] ?? [],
                events: (item["events"] as? [[String: Any]] ?? []).map { .init(action: $0["action"] as? String ?? "",
                    note: $0["note"] as? String ?? "", createdAt: $0["createdAt"] as? String ?? "") })
        }
        return .init(id: id, productID: row["productId"] as? String ?? "", title: row["productTitle"] as? String ?? "Заказ",
                     amount: (row["amount"] as? NSNumber)?.intValue ?? 0, createdAt: row["createdAt"] as? String ?? "",
                     status: row["status"] as? String ?? "placed", point: point,
                     personalOffer: delivery?["personalOfferId"] != nil, settlement: settlement)
    }

    private static func parsePoint(_ row: [String: Any]) -> NativeCDEKPoint? {
        guard let code = row["code"] as? String, let city = row["city"] as? String,
              let address = row["address"] as? String else { return nil }
        let rawCoordinates = row["coordinates"] as? [String: Any]
        let coordinates = rawCoordinates.flatMap { raw -> NativeCDEKCoordinates? in
            guard let latitude = (raw["latitude"] as? NSNumber)?.doubleValue,
                  let longitude = (raw["longitude"] as? NSNumber)?.doubleValue else { return nil }
            return .init(latitude: latitude, longitude: longitude)
        }
        return .init(code: code, cityCode: row["cityCode"] as? String ?? "", city: city,
                     region: row["region"] as? String ?? "", address: address,
                     fullAddress: row["fullAddress"] as? String ?? "\(city), \(address)",
                     workTime: row["workTime"] as? String ?? "", note: row["note"] as? String ?? "",
                     metro: row["metro"] as? String ?? "", coordinates: coordinates)
    }

    fileprivate static func actionLabel(_ value: String) -> String {
        ["cancel": "Отменить заказ", "fulfill": "Отметить исполнение", "accept": "Подтвердить получение",
         "dispute": "Открыть спор", "claim": "Получить роллы", "refund": "Вернуть роллы"][value] ?? value
    }
    private static func statusLabel(_ value: String) -> String {
        ["placed": "Оформлен", "reserved": "В резерве", "fulfilled": "На проверке", "disputed": "Открыт спор",
         "released": "Расчёт завершён", "refunded": "Роллы возвращены"][value] ?? value
    }
    private static func eventLabel(_ value: String) -> String {
        ["cancel": "Покупатель отменил заказ", "fulfill": "Продавец сообщил об исполнении",
         "accept": "Покупатель подтвердил получение", "dispute": "Покупатель открыл спор",
         "claim": "Продавец получил роллы", "refund": "Продавец вернул роллы"][value] ?? value
    }
    private static func dateText(_ value: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: value) else { return value }
        return date.formatted(.dateTime.day().month(.wide).year().hour().minute().locale(Locale(identifier: "ru_RU")))
    }
}

private struct NativeOrderActionScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let order: NativeOrder
    let action: String
    let completed: () -> Void
    @State private var note = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("\(order.amount) роллов · заказ № \(order.id.prefix(8).uppercased())")
                    if action == "fulfill" || action == "dispute" {
                        TextEditor(text: $note).frame(minHeight: 140)
                    }
                } footer: {
                    Text(action == "dispute" ? "Причина спора обязательна." : "Действие изменит состояние заказа и движение роллов.")
                }
            }
            .scrollContentBackground(.hidden).background(RollappStyle.background)
            .navigationTitle(NativeOrdersScreen.actionLabel(action)).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Назад") { dismiss() }.disabled(store.isSaving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Подтвердить") { Task { await submit() } }
                        .disabled(store.isSaving || (action == "dispute" && note.trimmed.isEmpty) || note.count > 1000)
                }
            }
        }
        .preferredColorScheme(.dark).rollappError($error)
    }

    private func submit() async {
        guard commerceValidID(order.id) else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/rolls/orders/\(order.id)/actions", method: "POST",
                                           object: ["action": action, "note": note.trimmed, "expectedAmount": order.amount])
            completed()
        } catch { self.error = error.localizedDescription }
    }
}

private struct NativeReceiptScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let recordID: String
    @State private var amount = ""
    @State private var fields: [(String, String)] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if loading { ProgressView("Загружаем квитанцию…") }
                    else {
                        Text(amount).font(RollappStyle.font(38, weight: 720)).monospacedDigit()
                        ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(field.0).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                Text(field.1).font(RollappStyle.font(18)).textSelection(.enabled)
                            }
                        }
                    }
                }.frame(maxWidth: 620, alignment: .leading).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Квитанция Rollapp").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } } }
        }
        .preferredColorScheme(.dark).task { await load() }.rollappError($error)
    }

    private func load() async {
        guard commerceValidID(recordID) else { return }
        do {
            let data = try await store.nativeData(path: "/api/rolls/receipts/order/\(recordID)")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let receipt = root["receipt"] as? [String: Any] else { throw RollappAPIError.invalidResponse }
            amount = "\(commerceString(receipt["amount"])) роллов"
            let labels: [(String, String)] = [
                ("id", "Номер"), ("kind", "Операция"), ("status", "Статус"), ("createdAt", "Дата и время"),
                ("direction", "Движение"), ("subject", "Назначение"), ("source", "Источник оплаты"),
                ("paidWith", "Оплачено"), ("orderId", "Номер заказа"), ("closedAt", "Дата расчёта"),
            ]
            fields = labels.compactMap { key, label in
                commerceString(receipt[key]).nonempty.map { (label, $0) }
            }
            if let participant = receipt["participant"] as? [String: Any] {
                let value = [participant["name"] as? String, (participant["username"] as? String).map { "@\($0)" }]
                    .compactMap { $0 }.joined(separator: " · ")
                if !value.isEmpty { fields.insert(("Участник", value), at: min(5, fields.count)) }
            }
            loading = false
        } catch { loading = false; self.error = error.localizedDescription }
    }
}

private func commerceValidID(_ value: String) -> Bool {
    value.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil
}

private func commerceString(_ value: Any?) -> String {
    if let value = value as? String { return value }
    if let value = value as? NSNumber { return value.stringValue }
    return ""
}

private func commerceField(_ label: String, text: Binding<String>, prompt: String = "") -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextField(prompt, text: text).font(RollappStyle.font(18))
            .padding(.horizontal, 14).frame(minHeight: 48)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}
