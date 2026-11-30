import CoreLocation
import MapLibre
import SwiftUI

extension View {
    func rollappTransparentScrollEdge(_ edges: Edge.Set = .top) -> some View {
        GeometryReader { _ in
            if #available(iOS 26, *) { scrollEdgeEffectHidden(true, for: edges) }
            else { self }
        }
        .clipped()
    }
}

struct NativeMapPin: Identifiable, Equatable {
    let id: String
    let title: String
    let coordinate: CLLocationCoordinate2D
    let color: Color
    let symbol: String
    var imageURL: String?
    var usesAvatar = false

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id && lhs.title == rhs.title
            && lhs.coordinate.latitude == rhs.coordinate.latitude && lhs.coordinate.longitude == rhs.coordinate.longitude
            && lhs.color == rhs.color && lhs.symbol == rhs.symbol && lhs.imageURL == rhs.imageURL
            && lhs.usesAvatar == rhs.usesAvatar
    }
}

struct NativeMapPinView: View {
    let pin: NativeMapPin
    let selected: Bool

    var body: some View {
        ZStack {
            Circle().fill(pin.color)
            if pin.usesAvatar {
                AvatarImage(name: pin.title, avatarURL: pin.imageURL, size: 28)
            } else if let url = RollappURL.link(pin.imageURL) {
                NativeRemoteImage(url: url) { image }.frame(width: 28, height: 28).clipShape(Circle())
            } else { image }
        }
        .frame(width: 36, height: 36)
        .overlay(Circle().strokeBorder(.white, lineWidth: selected ? 3 : 1))
        .accessibilityHidden(true)
    }

    private var image: some View { Image(systemName: pin.symbol).foregroundStyle(.white) }
}

struct NativeMapCanvas: View {
    struct Focus {
        let id = UUID()
        let coordinate: CLLocationCoordinate2D
    }

    let pins: [NativeMapPin]
    let label: String
    var selectedID: String?
    var focus: Focus?
    var onSelect: (String) -> Void = { _ in }

    @State private var showAttribution = false
    @State private var failed = false
    @State private var reloadID = UUID()

    var body: some View {
        NativeVectorMap(pins: pins, label: label, selectedID: selectedID, focus: focus, onSelect: onSelect,
                        showAttribution: { showAttribution = true }, onLoad: { failed = !$0 })
            .id(reloadID)
            .background(RollappStyle.secondary)
            .overlay(alignment: .bottomLeading) {
                Button { showAttribution = true } label: {
                    Text("© OpenStreetMap · © OpenMapTiles · OpenFreeMap")
                        .font(RollappStyle.font(13))
                        .foregroundStyle(RollappStyle.foreground)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Источники карты")
                .accessibilityIdentifier("native-map-attribution")
                .padding(8)
                .padding(.trailing, 36)
            }
            .overlay(alignment: .top) {
                if failed {
                    Button("Повторить загрузку карты") { failed = false; reloadID = UUID() }
                        .buttonStyle(RollappPageActionStyle())
                        .padding(8)
                }
            }
            .sheet(isPresented: $showAttribution) { NativeMapAttribution() }
    }
}

private struct NativeMapAttribution: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    source("© OpenStreetMap contributors", "Данные карты доступны по лицензии Open Database License 1.0 (ODbL).",
                           "openstreetmap.org/copyright")
                    source("© OpenMapTiles", "Схема векторных слоёв карты.", "openmaptiles.org")
                    source("OpenFreeMap", "Подложка, стили и векторные тайлы.", "openfreemap.org")
                    source("MapLibre Native", "Нативный движок карты. Лицензия BSD 2-Clause входит в приложение.", "maplibre.org")
                }
                .padding(20)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle("Источники карты")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } }
            }
        }
    }

    private func source(_ title: String, _ credit: String, _ address: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
            Text(credit).font(RollappStyle.font(18))
            Text(verbatim: address).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).textSelection(.enabled)
        }
    }
}

private struct NativeVectorMap: UIViewRepresentable {
    private static let styleURL = URL(string: "https://tiles.openfreemap.org/styles/dark")!
    let pins: [NativeMapPin]
    let label: String
    let selectedID: String?
    let focus: NativeMapCanvas.Focus?
    let onSelect: (String) -> Void
    let showAttribution: () -> Void
    let onLoad: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> MLNMapView {
        MLNNetworkConfiguration.sharedManager.delegate = NativeMapSession.shared
        let view = RollappVectorMapView(frame: .zero, styleURL: Self.styleURL)
        view.delegate = context.coordinator
        view.showsUserLocation = false
        view.shouldRequestAuthorizationToUseLocationServices = false
        view.showsLogoView = false
        view.automaticallyAdjustsContentInset = false
        view.accessibilityLabel = label
        view.accessibilityIdentifier = "native-map-view"
        view.setCenter(.init(latitude: 55.7558, longitude: 37.6176), zoomLevel: 10, animated: false)
        view.presentAttribution = { [weak coordinator = context.coordinator] in
            coordinator?.owner.showAttribution()
        }
        view.attributionButton.accessibilityLabel = "Сведения об источниках карты"
        view.attributionButton.accessibilityHint = "Открывает сведения об источниках внутри Rollapp"
        return view
    }

    func updateUIView(_ view: MLNMapView, context: Context) {
        context.coordinator.owner = self
        context.coordinator.updatePins(view)
    }

    final class Coordinator: NSObject, MLNMapViewDelegate {
        var owner: NativeVectorMap
        private var annotations: [String: PinAnnotation] = [:]
        private var focusID: UUID?
        private var fitted = false
        private var loaded = false

        init(_ owner: NativeVectorMap) { self.owner = owner }

        func updatePins(_ view: MLNMapView) {
            let ids = Set(owner.pins.map(\.id))
            for id in Array(annotations.keys) where !ids.contains(id) {
                if let removed = annotations.removeValue(forKey: id) { view.removeAnnotation(removed) }
            }
            for pin in owner.pins {
                if let annotation = annotations[pin.id] {
                    if annotation.pin != pin { annotation.update(pin) }
                    if let marker = view.view(for: annotation) as? PinAnnotationView {
                        marker.apply(pin, selected: owner.selectedID == pin.id)
                    }
                } else {
                    let annotation = PinAnnotation(pin)
                    annotations[pin.id] = annotation
                    view.addAnnotation(annotation)
                }
            }
            updateCamera(view)
        }

        private func updateCamera(_ view: MLNMapView) {
            if let focus = owner.focus, focusID != focus.id {
                focusID = focus.id
                fitted = true
                view.setCenter(focus.coordinate, zoomLevel: 14.5, animated: loaded)
            } else if !fitted, view.bounds.width > 0, view.bounds.height > 0, !annotations.isEmpty {
                fitted = true
                if let first = annotations.values.first, annotations.count == 1 {
                    view.setCenter(first.coordinate, zoomLevel: 14, animated: false)
                } else {
                    view.showAnnotations(Array(annotations.values),
                                         edgePadding: .init(top: 48, left: 36, bottom: 48, right: 36),
                                         animated: false, completionHandler: nil)
                }
            }
        }

        func mapViewDidFinishLoadingMap(_ mapView: MLNMapView) {
            loaded = true
            updateCamera(mapView)
            owner.onLoad(true)
        }

        func mapViewDidFailLoadingMap(_ mapView: MLNMapView, withError error: Error) {
            updateCamera(mapView)
            owner.onLoad(false)
        }

        func mapView(_ mapView: MLNMapView, viewFor annotation: any MLNAnnotation) -> MLNAnnotationView? {
            guard let annotation = annotation as? PinAnnotation else { return nil }
            let marker = mapView.dequeueReusableAnnotationView(withIdentifier: "pin") as? PinAnnotationView
                ?? PinAnnotationView(reuseIdentifier: "pin")
            marker.activate = { [weak self] in self?.owner.onSelect(annotation.pin.id) }
            marker.apply(annotation.pin, selected: owner.selectedID == annotation.pin.id)
            return marker
        }

        func mapView(_ mapView: MLNMapView, didSelect annotation: any MLNAnnotation) {
            if let annotation = annotation as? PinAnnotation { owner.onSelect(annotation.pin.id) }
        }

        func mapView(_ mapView: MLNMapView, annotationCanShowCallout annotation: any MLNAnnotation) -> Bool { false }
    }
}

private final class RollappVectorMapView: MLNMapView {
    var presentAttribution: (() -> Void)?

    override func showAttribution(_ sender: Any) {
        if let press = sender as? UILongPressGestureRecognizer, press.state != .began { return }
        presentAttribution?()
    }
}

private final class PinAnnotation: MLNPointAnnotation {
    private(set) var pin: NativeMapPin

    init(_ pin: NativeMapPin) {
        self.pin = pin
        super.init()
        title = pin.title
        coordinate = pin.coordinate
    }

    required init?(coder: NSCoder) { return nil }

    func update(_ pin: NativeMapPin) {
        self.pin = pin
        if title != pin.title { title = pin.title }
        if coordinate.latitude != pin.coordinate.latitude || coordinate.longitude != pin.coordinate.longitude {
            coordinate = pin.coordinate
        }
    }
}

private final class PinAnnotationView: MLNAnnotationView {
    private var content: (UIView & UIContentView)?
    private var renderedPin: NativeMapPin?
    private var renderedSelection = false
    var activate: (() -> Void)?

    func apply(_ pin: NativeMapPin, selected: Bool) {
        guard renderedPin != pin || renderedSelection != selected else { return }
        renderedPin = pin
        renderedSelection = selected
        let size = RollappStyle.control
        bounds.size = CGSize(width: size, height: size)
        centerOffset = CGVector(dx: 0, dy: -size / 2)
        accessibilityLabel = pin.title
        accessibilityIdentifier = "native-map-marker-\(pin.id)"
        accessibilityTraits = selected ? [.button, .selected] : .button
        isAccessibilityElement = true

        let configuration = UIHostingConfiguration { NativeMapPinView(pin: pin, selected: selected) }.margins(.all, 0)
        if let content {
            content.configuration = configuration
        } else {
            let hosted = configuration.makeContentView()
            hosted.frame = bounds
            hosted.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            hosted.isUserInteractionEnabled = false
            hosted.accessibilityElementsHidden = true
            addSubview(hosted)
            content = hosted
        }
    }

    override func accessibilityActivate() -> Bool {
        guard let activate else { return false }
        activate()
        return true
    }
}

private final class NativeMapSession: NSObject, MLNNetworkConfigurationDelegate, URLSessionTaskDelegate {
    static let shared = NativeMapSession()

    private static let client: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.httpAdditionalHeaders = ["User-Agent": "Rollapp-iOS (rf.rollapp.ios)"]
        return URLSession(configuration: configuration, delegate: shared, delegateQueue: nil)
    }()

    func session(for configuration: MLNNetworkConfiguration) -> URLSession { Self.client }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
