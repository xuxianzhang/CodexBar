import AppKit
import CodexBarCore
import Observation
import SwiftUI

@MainActor
@Observable
final class ProviderDetailChartSelection {
    private(set) var point: ProviderDetailSection.Chart.Point

    init?(sections: [ProviderDetailSection]) {
        guard let chart = sections.compactMap(\.chart).first(where: { $0.points.contains { $0.detail != nil } }),
              let point = chart.points.last(where: { $0.detail != nil })
        else { return nil }
        self.point = point
    }

    func select(_ point: ProviderDetailSection.Chart.Point) {
        guard point.detail != nil else { return }
        self.point = point
    }
}

struct ProviderDetailChartMenuContent: View {
    let selection: ProviderDetailChartSelection
    let color: Color

    var body: some View {
        ScrollView {
            if let detail = self.selection.point.detail {
                ProviderDetailSectionsContent(sections: [detail], chartColor: self.color)
                    .padding(16)
            }
        }
        .environment(\.menuItemHighlighted, false)
        .id(self.selection.point.label)
    }

    @MainActor
    static func menu(selection: ProviderDetailChartSelection, color: Color, width: CGFloat) -> NSMenu {
        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.minimumWidth = width
        let hosting = NSHostingView(rootView: Self(selection: selection, color: color))
        hosting.frame = NSRect(x: 0, y: 0, width: width, height: 460)
        let item = NSMenuItem()
        item.title = ""
        item.isEnabled = true
        item.view = hosting
        menu.addItem(item)
        return menu
    }
}
