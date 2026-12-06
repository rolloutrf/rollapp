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
    let id: String
    let title: String
    var subtitle = ""
    var imageURL: String?
    let coordinate: CLLocationCoordinate2D
    let expiresAt: Date

    var pin: NativeMapPin {
        .init(id: id, title: title, coordinate: coordinate,
              color: Color(red: 0.35, green: 0.40, blue: 0.95), symbol: "person.fill",
              imageURL: imageURL, usesAvatar: true)
    }
}

private struct NativeFriendMapSnapshot: Decodable {
    let notificationsConfigured: Bool
    let preferences: NativeFriendMapPreferences
    let friends: [Friend]
    let locationTtlMinutes: Int

    var status: NativeFriendMapStatus {
        .init(preferences: preferences, notificationsConfigured: notificationsConfigured,
              locationTtlMinutes: locationTtlMinutes)
    }

    struct Friend: Decodable {
        let id: String
        let name: String
        let username: String
        let avatarUrl: String?
        let coordinates: NativeFriendMapCoordinate
        let expiresAt: String
    }

    func points(includeLive: Bool, now: Date) -> [NativeMapPoint] {
        guard includeLive, preferences.shareLocation else { return [] }
        return friends.compactMap { friend in
            guard let expiration = Self.expiration(friend.expiresAt), expiration > now else { return nil }
            return .init(id: "friend:" + friend.id, title: friend.name,
                         subtitle: "@\(friend.username) · обновлено недавно", imageURL: friend.avatarUrl,
                         coordinate: friend.coordinates.value, expiresAt: expiration)
        }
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
                let expiration = points.map(\.expiresAt).min()
                settings(status)
                map(points)
                pointList(points)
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
        NativeMapCanvas(pins: points.map(\.pin), label: "Друзья на карте",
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

    @ViewBuilder private func pointList(_ points: [NativeMapPoint]) -> some View {
        if points.isEmpty {
            RollappEmptyState(symbol: "person.2", title: "На карте пока никого нет",
                              message: "Попросите взаимного друга включить геопозицию.",
                              compact: true)
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 254), spacing: 12)], spacing: 12) {
                ForEach(points) { point in
                    Button { showOnMap(point) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 12) {
                                AvatarImage(name: point.title, avatarURL: point.imageURL, size: 40)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(point.title).font(RollappStyle.font(18, weight: 600))
                                    if !point.subtitle.isEmpty {
                                        Text(point.subtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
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
            .accessibilityLabel("Друзья на карте")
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
