import SwiftUI

struct NativeRollConfirmation<Header: View, Details: View, Actions: View>: View {
    let identifier: String
    let busy: Bool
    let close: () -> Void
    @ViewBuilder let header: () -> Header
    @ViewBuilder let details: () -> Details
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        GeometryReader { geometry in
            let compact = geometry.size.width < 640
            ZStack {
                Color.black.opacity(0.18).ignoresSafeArea().accessibilityHidden(true)
                ViewThatFits(in: .vertical) {
                    panel(compact: compact, scrollable: false)
                    panel(compact: compact, scrollable: true)
                }
                .padding(16)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .presentationBackground(.clear)
        .interactiveDismissDisabled(true)
        .foregroundStyle(RollappStyle.foreground)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { if !busy { close() } }
    }

    private func panel(compact: Bool, scrollable: Bool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: compact ? .center : .leading, spacing: 6, content: header)
                .multilineTextAlignment(compact ? .center : .leading)
                .frame(maxWidth: .infinity, alignment: compact ? .center : .leading)
            if scrollable {
                ScrollView(content: details).rollappTransparentScrollEdge(.vertical)
            } else {
                details()
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8, content: actions).fixedSize(horizontal: true, vertical: false)
                VStack(alignment: .trailing, spacing: 8, content: actions)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(16).frame(maxWidth: compact ? 320 : 384)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}
