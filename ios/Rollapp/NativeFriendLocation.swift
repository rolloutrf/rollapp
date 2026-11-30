import CoreLocation
import SwiftUI

struct NativeFriendMapPreferences: Codable, Equatable {
    let shareLocation: Bool
    let nearbyNotifications: Bool

    var payload: [String: Bool] {
        ["shareLocation": shareLocation, "nearbyNotifications": shareLocation && nearbyNotifications]
    }
}

struct NativeFriendMapStatus: Decodable {
    let preferences: NativeFriendMapPreferences
    let notificationsConfigured: Bool
    let locationTtlMinutes: Int
}

@MainActor
final class NativeFriendLocation: NSObject, ObservableObject, @preconcurrency CLLocationManagerDelegate {
    @Published private(set) var status: NativeFriendMapStatus?
    @Published private(set) var authorization: CLAuthorizationStatus = .notDetermined
    @Published private(set) var failure: String?
    @Published private(set) var saving = false
    @Published private(set) var locationRevision = 0

    private let manager = CLLocationManager()
    private weak var store: RollappStore?
    private var accountID: String?
    private var foreground = false
    private var pollingLocation: Task<Void, Never>?
    private var postingLocation: Task<Void, Never>?
    private var reportingID = UUID()
    private(set) var preferenceRevision = 0
    private var lastSent: ContinuousClock.Instant?

    override init() {
        super.init()
        // Core Location delivers delegate calls on the manager's creation run loop.
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.delegate = self
        authorization = manager.authorizationStatus
    }

    var permissionError: String? {
        switch authorization {
        case .denied, .restricted: "Для Rollapp выключен доступ к геопозиции в настройках iOS."
        default: nil
        }
    }

    func observe(accountID: String?, foreground: Bool, store: RollappStore) async {
        if accountID != self.accountID {
            stopReporting()
            self.accountID = accountID
            status = nil
            saving = false
            preferenceRevision += 1
            failure = nil
            lastSent = nil
        }
        self.store = store
        self.foreground = foreground
        authorization = manager.authorizationStatus
        guard foreground, let accountID else { stopReporting(); return }

        // Recheck server consent before resuming after an inactive scene.
        while !Task.isCancelled {
            let requestedRevision = preferenceRevision
            do {
                let data = try await store.nativeData(path: "/api/friend-map/status", expectedAccountID: accountID)
                guard !Task.isCancelled, self.accountID == accountID else { return }
                accept(try JSONDecoder().decode(NativeFriendMapStatus.self, from: data),
                       accountID: accountID, revision: requestedRevision)
            } catch {
                guard !Task.isCancelled, self.accountID == accountID else { return }
                if case let RollappAPIError.response(code, _) = error, code == 404 || code == 503 {
                    status = nil
                    stopReporting()
                }
            }
            try? await Task.sleep(for: .seconds(300))
        }
    }

    func requestPermission() {
        guard foreground, status?.preferences.shareLocation == true, authorization == .notDetermined else { return }
        manager.requestWhenInUseAuthorization()
    }

    func accept(_ incoming: NativeFriendMapStatus, accountID: String, revision: Int) {
        guard self.accountID == accountID, revision == preferenceRevision, !saving else { return }
        status = incoming
        reconcileReporting()
    }

    func save(_ preferences: NativeFriendMapPreferences, fallback: NativeFriendMapStatus, accountID: String) async throws {
        guard self.accountID == accountID, let store, !saving else { throw CancellationError() }
        let previous = status?.preferences ?? fallback.preferences
        saving = true
        preferenceRevision += 1
        failure = nil
        stopReporting()
        defer {
            if self.accountID == accountID { saving = false; reconcileReporting() }
        }
        struct Result: Decodable { let preferences: NativeFriendMapPreferences }
        let data = try await store.nativeJSON(path: "/api/friend-map/preferences", method: "PATCH",
                                              object: preferences.payload, expectedAccountID: accountID)
        try Task.checkCancellation()
        guard self.accountID == accountID else { throw CancellationError() }
        let result = try JSONDecoder().decode(Result.self, from: data)
        status = .init(preferences: result.preferences, notificationsConfigured: fallback.notificationsConfigured,
                       locationTtlMinutes: fallback.locationTtlMinutes)
        locationRevision += 1
        if !previous.shareLocation && result.preferences.shareLocation { requestPermission() }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        authorization = manager.authorizationStatus
        failure = nil
        reconcileReporting()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let accountID, let store, canReport, postingLocation == nil,
              let location = locations.last, abs(location.timestamp.timeIntervalSinceNow) <= 20,
              location.horizontalAccuracy.isFinite, location.horizontalAccuracy >= 0,
              CLLocationCoordinate2DIsValid(location.coordinate) else { return }
        let now = ContinuousClock.now
        if let lastSent, now - lastSent < .seconds(25) { return }
        failure = nil
        lastSent = now
        let requestID = reportingID
        let body = ["longitude": location.coordinate.longitude, "latitude": location.coordinate.latitude,
                    "accuracyMeters": min(5000, location.horizontalAccuracy)]
        postingLocation = Task { [weak self] in
            guard let self else { return }
            defer { if reportingID == requestID { postingLocation = nil } }
            do {
                try await store.sendNativeFriendLocation(body, accountID: accountID)
                guard !Task.isCancelled, reportingID == requestID else { return }
                locationRevision += 1
            } catch {
                guard !Task.isCancelled, reportingID == requestID else { return }
                if case let RollappAPIError.response(code, _) = error {
                    if code == 429 { return }
                    if code == 403, let status {
                        self.status = .init(preferences: .init(shareLocation: false, nearbyNotifications: false),
                                            notificationsConfigured: status.notificationsConfigured,
                                            locationTtlMinutes: status.locationTtlMinutes)
                        preferenceRevision += 1
                        locationRevision += 1
                        stopReporting()
                    }
                }
                failure = error.localizedDescription
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard canReport else { return }
        failure = "Не удалось определить геопозицию. Проверьте GPS или сеть."
    }

    private var canReport: Bool {
        foreground && !saving && accountID != nil && status?.preferences.shareLocation == true &&
            (authorization == .authorizedWhenInUse || authorization == .authorizedAlways)
    }

    private func reconcileReporting() {
        guard canReport else { stopReporting(); return }
        guard pollingLocation == nil else { return }
        pollingLocation = Task { [weak self] in
            while !Task.isCancelled {
                self?.manager.requestLocation()
                try? await Task.sleep(for: .seconds(26))
            }
        }
    }

    private func stopReporting() {
        reportingID = UUID()
        pollingLocation?.cancel()
        pollingLocation = nil
        postingLocation?.cancel()
        postingLocation = nil
        manager.stopUpdatingLocation()
    }
}
