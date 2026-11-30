import CoreLocation
import SwiftUI

private struct NativeFriendMapCoordinate: Decodable {
    let value: CLLocationCoordinate2D

    init(from decoder: Decoder) throws {
        var values = try decoder.unkeyedContainer()
        let longitude = try values.decode(Double.self)
        let latitude = try values.decode(Double.self)
        let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        guard values.isAtEnd, CLLocationCoordinate2DIsValid(coordinate) else {
            throw RollappAPIError.invalidResponse
        }
        value = coordinate
    }
}

private struct NativeMapPoint: Identifiable {
    enum Kind: CaseIterable {
        case place, friend, owner

        var title: String {
            switch self {
            case .place: "Избранные места"
            case .friend: "Друзья"
            case .owner: "Вы"
            }
        }

        var color: Color {
            switch self {
            case .place: Color(red: 0.94, green: 0.37, blue: 0.31)
            case .friend: Color(red: 0.35, green: 0.40, blue: 0.95)
            case .owner: Color(red: 0.26, green: 0.74, blue: 0.51)
            }
        }

        var symbol: String {
            switch self {
            case .place: "mappin"
            case .friend: "person.fill"
            case .owner: "location.fill"
            }
        }
    }

    let id: String
    let kind: Kind
    let title: String
    var subtitle = ""
    var imageURL: String?
    let coordinate: CLLocationCoordinate2D
    var expiresAt: Date?

    var pin: NativeMapPin {
        .init(id: id, title: title, coordinate: coordinate, color: kind.color, symbol: kind.symbol,
              imageURL: imageURL, usesAvatar: kind == .friend)
    }
}

private struct NativeFriendMapSnapshot: Decodable {
    let notificationsConfigured: Bool
    let preferences: NativeFriendMapPreferences
    let selfLocation: Location?
    let friends: [Friend]
    let favoritePlaces: [Place]
    let unmappedFavoriteCount: Int
    let locationTtlMinutes: Int

    var status: NativeFriendMapStatus {
        .init(preferences: preferences, notificationsConfigured: notificationsConfigured,
              locationTtlMinutes: locationTtlMinutes)
    }

    struct Place: Decodable {
        let id: String
        let title: String
        let subtitle: String
        let imageUrl: String?
        let coordinates: NativeFriendMapCoordinate
    }

    struct Friend: Decodable {
        let id: String
        let name: String
        let username: String
        let avatarUrl: String?
        let coordinates: NativeFriendMapCoordinate
        let expiresAt: String
    }

    struct Location: Decodable {
        let coordinates: NativeFriendMapCoordinate
        let expiresAt: String
    }

    func points(includeLive: Bool, now: Date) -> [NativeMapPoint] {
        let places = favoritePlaces.map {
            NativeMapPoint(id: $0.id, kind: .place, title: $0.title, subtitle: $0.subtitle,
                           imageURL: $0.imageUrl, coordinate: $0.coordinates.value)
        }
        guard includeLive, preferences.shareLocation else { return places }
        let liveFriends = friends.compactMap { friend -> NativeMapPoint? in
            guard let expiration = Self.expiration(friend.expiresAt), expiration > now else { return nil }
            return .init(id: "friend:" + friend.id, kind: .friend, title: friend.name,
                         subtitle: "@\(friend.username) · обновлено недавно", imageURL: friend.avatarUrl,
                         coordinate: friend.coordinates.value, expiresAt: expiration)
        }
        let ownPoint: [NativeMapPoint]
        if let selfLocation, let expiration = Self.expiration(selfLocation.expiresAt), expiration > now {
            ownPoint = [.init(id: "self", kind: .owner, title: "Ваша геопозиция",
                              coordinate: selfLocation.coordinates.value, expiresAt: expiration)]
        } else { ownPoint = [] }
        return liveFriends + places + ownPoint
    }

    private static func expiration(_ value: String) -> Date? {
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value)) ??
            (try? Date.ISO8601FormatStyle().parse(value))
    }
}

struct NativeFriendMap: View {
    static let canvasID = "native-friend-map-canvas"

    @EnvironmentObject private var store: RollappStore
    @EnvironmentObject private var location: NativeFriendLocation
    @Environment(\.scenePhase) private var scenePhase
    let accountID: String
    let width: CGFloat
    let height: CGFloat
    let revealMap: () -> Void

    @State private var result: Result<NativeFriendMapSnapshot, Error>?
    @State private var error: String?
    @State private var revision = 0
    @State private var now = Date.now
    @State private var selectedID: String?
    @State private var mapFocus: NativeMapCanvas.Focus?

    private struct LoadKey: Equatable {
        let active: Bool
        let location: Int
        let revision: Int
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            switch result {
            case let .success(snapshot):
                let status = location.status ?? snapshot.status
                let points = snapshot.points(includeLive: scenePhase == .active && status.preferences.shareLocation, now: now)
                let expiration = points.compactMap(\.expiresAt).min()
                settings(status)
                map(points)
                legend
                if snapshot.unmappedFavoriteCount > 0 {
                    Text("Избранные места без подтверждённых координат: \(snapshot.unmappedFavoriteCount)")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                pointList(points.filter { $0.kind != .owner })
                    .task(id: expiration) {
                        guard let expiration else { return }
                        try? await Task.sleep(for: .seconds(max(0, expiration.timeIntervalSinceNow)))
                        if !Task.isCancelled { now = .now }
                    }
            case let .failure(failure):
                SocialLoadError(title: "Карта пока недоступна", error: failure) { revision += 1 }
            case nil:
                ProgressView("Загружаем карту…").frame(maxWidth: .infinity, minHeight: 120)
            }
        }
        .task(id: LoadKey(active: scenePhase == .active, location: location.locationRevision, revision: revision)) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .rollappError($error)
    }

    private func settings(_ status: NativeFriendMapStatus) -> some View {
        let prefs = status.preferences
        return VStack(alignment: .leading, spacing: 12) {
            Toggle(isOn: Binding(get: { prefs.shareLocation }, set: { newValue in
                save(.init(shareLocation: newValue, nearbyNotifications: newValue && prefs.nearbyNotifications), status: status)
            })) {
                settingLabel("Показывать меня взаимным друзьям", symbol: "location.circle",
                             caption: "Координаты видны только при взаимной подписке и исчезают через \(status.locationTtlMinutes) минут без обновления.")
            }
            .frame(minHeight: RollappStyle.control)
            .accessibilityIdentifier("native-friend-map-sharing")
            Toggle(isOn: Binding(get: { prefs.nearbyNotifications }, set: { newValue in
                save(.init(shareLocation: true, nearbyNotifications: newValue), status: status)
            })) {
                settingLabel("Оповещать, когда друг ближе километра", symbol: "bell.badge",
                             caption: "Оповещение приходит при входе друга в радиус.")
            }
            .frame(minHeight: RollappStyle.control)
            .accessibilityIdentifier("native-friend-map-notifications")
            .disabled(!status.notificationsConfigured || !prefs.shareLocation)
            if !status.notificationsConfigured {
                Text("Серверные оповещения ещё не подключены.").font(RollappStyle.font(13))
                    .foregroundStyle(RollappStyle.muted)
            }
            if prefs.shareLocation {
                if let message = location.permissionError ?? location.failure {
                    Text(message).font(RollappStyle.font(13)).foregroundStyle(.red)
                } else if location.authorization == .notDetermined {
                    Button("Разрешить геопозицию", action: location.requestPermission)
                        .buttonStyle(RollappPageActionStyle())
                }
            }
        }
        .padding(16)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .disabled(location.saving || store.isSaving || store.isRefreshing)
    }

    private func settingLabel(_ title: String, symbol: String, caption: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(title, systemImage: symbol).font(RollappStyle.font(18, weight: 600))
            Text(caption).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private func map(_ points: [NativeMapPoint]) -> some View {
        NativeMapCanvas(pins: points.map(\.pin), label: "Избранные места и друзья на карте",
                        selectedID: selectedID, focus: mapFocus) { id in
            selectedID = id
        }
        .frame(height: width <= 640 ? max(352, height * 0.58) : min(736, max(416, height * 0.66)))
        .clipShape(RoundedRectangle(cornerRadius: width <= 640 ? 16 : 20))
        .overlay(RoundedRectangle(cornerRadius: width <= 640 ? 16 : 20)
            .strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .id(Self.canvasID)
        .onChange(of: points.map(\.id), initial: true) { _, ids in
            if let selectedID, !ids.contains(selectedID) { self.selectedID = nil }
        }
    }

    private var legend: some View {
        HStack(spacing: 12) {
            ForEach(NativeMapPoint.Kind.allCases, id: \.self) { kind in
                HStack(spacing: 6) {
                    Circle().fill(kind.color).frame(width: 12, height: 12).accessibilityHidden(true)
                    Text(kind.title).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Обозначения карты")
    }

    @ViewBuilder private func pointList(_ points: [NativeMapPoint]) -> some View {
        if points.isEmpty {
            RollappEmptyState(symbol: "person.2", title: "На карте пока никого нет",
                              message: "Добавьте место в избранное или попросите взаимного друга включить геопозицию.",
                              compact: true)
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 254), spacing: 12)], spacing: 12) {
                ForEach(points) { point in
                    Button { showOnMap(point) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 12) {
                                if point.kind == .friend {
                                    AvatarImage(name: point.title, avatarURL: point.imageURL, size: 40)
                                } else {
                                    NativeMapPinView(pin: point.pin, selected: selectedID == point.id)
                                        .frame(width: 40, height: 40)
                                }
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(point.title).font(RollappStyle.font(18, weight: 600))
                                    if !point.subtitle.isEmpty {
                                        Text(point.subtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            if point.kind == .place {
                                Text("Показать на карте").font(RollappStyle.font(13))
                            }
                        }
                        .padding(16)
                        .frame(minHeight: RollappStyle.control)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16)
                            .strokeBorder(selectedID == point.id ? RollappStyle.primary : RollappStyle.border))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selectedID == point.id ? .isSelected : [])
                    .accessibilityIdentifier("native-map-item-\(point.id)")
                }
            }
            .accessibilityLabel("Объекты на карте")
        }
    }

    private func showOnMap(_ point: NativeMapPoint) {
        selectedID = point.id
        mapFocus = .init(coordinate: point.coordinate)
        withAnimation { revealMap() }
    }

    private func save(_ preferences: NativeFriendMapPreferences, status: NativeFriendMapStatus) {
        Task {
            do { try await location.save(preferences, fallback: status, accountID: accountID) }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }

    private func load() async {
        let generation = location.preferenceRevision
        do {
            let data = try await store.nativeData(path: "/api/friend-map", expectedAccountID: accountID)
            try Task.checkCancellation()
            guard generation == location.preferenceRevision, !location.saving else { return }
            let snapshot = try JSONDecoder().decode(NativeFriendMapSnapshot.self, from: data)
            location.accept(snapshot.status, accountID: accountID, revision: generation)
            result = .success(snapshot)
        } catch {
            guard !Task.isCancelled else { return }
            switch error {
            case RollappAPIError.signedOut, RollappAPIError.response(404, _), RollappAPIError.response(503, _):
                result = .failure(error)
            default:
                if case .success = result { break }
                result = .failure(error)
            }
        }
        now = .now
    }
}
