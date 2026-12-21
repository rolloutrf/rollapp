import SwiftUI

extension RollappStyle {
    static var fieldLabel: Font { font(14, weight: 500) }
    static var fieldHint: Font { font(14) }
}

extension View {
    func rollappFieldSurface(invalid: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .circular)
        return background(Color.white.opacity(0.045), in: shape)
            .overlay(shape.strokeBorder(invalid ? RollappStyle.destructive : RollappStyle.border).allowsHitTesting(false))
    }

    func rollappFormInput(multiline: Bool = false) -> some View {
        font(RollappStyle.font(18))
            .padding(.horizontal, 16)
            .padding(.vertical, multiline ? 10 : 0)
            .frame(minHeight: multiline ? 96 : RollappStyle.control, alignment: multiline ? .topLeading : .center)
            .rollappFieldSurface()
    }
}

struct NativeCollectionFormSurface<Fields: View, Actions: View>: View {
    let title: String
    let subtitle: String?
    let busy: Bool
    let closeLabel: String
    let close: () -> Void
    var identifierPrefix = "education"
    var backStep: (() -> Void)? = nil
    var showsHeading = true
    var showsWideFooter = true
    var panelWidth = RollappStyle.formWidth
    var compactSheet = false
    @ViewBuilder let fields: () -> Fields
    @ViewBuilder let actions: (Bool) -> Actions

    private static var inset: CGFloat { 16 }

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 {
                RollappMessagePanel(allowsBackgroundDismissal: !busy, wideWidth: panelWidth,
                                    wideBackground: RollappStyle.card) { _ in
                    VStack(spacing: 0) {
                        HStack(alignment: .top, spacing: RollappStyle.gap) {
                            if showsHeading {
                                heading(wide: true, compactHeight: geometry.size.height < 420)
                                    .padding(.top, 8)
                            } else {
                                Spacer(minLength: 0)
                            }
                            closeButton(wide: true)
                        }
                        .padding(.leading, Self.inset)
                        .padding([.trailing, .top], 8)
                        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
                            if !busy, value.translation.width > 75,
                               abs(value.translation.height) < value.translation.width / 2 { close() }
                        })
                        bodyScroll(wide: true, viewport: geometry.frame(in: .global))
                        if showsWideFooter { footer(wide: true) }
                    }
                }
            } else if compactSheet {
                RollappMessagePanel(allowsBackgroundDismissal: !busy, onClose: close) { _ in
                    VStack(spacing: 0) {
                        bodyScroll(wide: false, viewport: geometry.frame(in: .global))
                        footer(wide: false)
                    }
                }
            } else {
                bodyScroll(wide: false, viewport: geometry.frame(in: .global))
                    .safeAreaInset(edge: .bottom, spacing: 0) { footer(wide: false) }
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .presentationBackground(.clear)
        .interactiveDismissDisabled(busy)
        .foregroundStyle(RollappStyle.foreground)
        .font(RollappStyle.font(18))
    }

    private func heading(wide: Bool, compactHeight: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(RollappStyle.font(wide ? 18 : 24, weight: 600))
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier(identifierPrefix + "-form-title")
            if let subtitle {
                if compactHeight {
                    Text(subtitle).frame(height: 0).clipped().accessibilityHidden(false)
                } else {
                    Text(subtitle).font(RollappStyle.fieldHint).foregroundStyle(RollappStyle.muted)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func bodyScroll(wide: Bool, viewport: CGRect) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !wide && showsHeading { heading(wide: false) }
                fields().environment(\.rollappTemporalFieldLayout, .init(compact: !wide, viewport: viewport))
            }
            .frame(maxWidth: panelWidth, alignment: .leading)
            .padding(Self.inset)
            .frame(maxWidth: .infinity)
        }
        .rollappTransparentScrollEdge(.vertical)
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier(identifierPrefix + "-form-scroll")
    }

    private func footer(wide: Bool) -> some View {
        RollappSheetFooter {
            if !wide { closeButton(wide: false) }
            actions(wide)
        }
    }

    private func closeButton(wide: Bool) -> some View {
        Button(action: backStep ?? close) {
            RollappControl(symbol: wide && backStep == nil ? "xmark" : "arrow.left")
        }
        .buttonStyle(.plain)
        .accessibilityLabel(wide && backStep == nil ? closeLabel : "Назад")
        .accessibilityIdentifier(identifierPrefix + "-form-close")
        .keyboardShortcut(.cancelAction)
        .disabled(busy)
    }
}

/// Shared with profile sections opened from the dock, links or settings.
struct RollappSectionChrome: ViewModifier {
    let title: String
    let close: () -> Void

    private var back: some View {
        Button(action: close) { RollappControl(symbol: "arrow.left") }
            .buttonStyle(.plain)
            .accessibilityLabel("Назад")
            .keyboardShortcut(.cancelAction)
    }

    func body(content: Content) -> some View {
        GeometryReader { geometry in
            let compact = geometry.size.width < 768
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .safeAreaInset(edge: .top, spacing: 0) {
                    HStack(spacing: RollappStyle.gap) {
                        if !compact { back }
                        Text(title)
                            .font(RollappStyle.font(compact ? 24 : 18, weight: 600))
                            .accessibilityAddTraits(.isHeader)
                        Spacer(minLength: 0)
                    }
                    .frame(maxWidth: 720, minHeight: 32, alignment: .leading)
                    .padding(16)
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if compact {
                        RollappSheetFooter {
                            back
                            Spacer(minLength: 0)
                        }
                    }
                }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .toolbar(.hidden, for: .navigationBar)
    }
}
