#if DEBUG
import SwiftUI

/// Debug builds only: `-widgetShots` draws the home screen widget's faces to pictures in
/// Documents (light and dark, small and medium) for the simulator run (ios/shots.sh) to keep.
@MainActor
enum WidgetShots {
    static func runIfAsked() {
        guard ProcessInfo.processInfo.arguments.contains("-widgetShots"),
              let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let date = Date()
        let allDone = WidgetState(day: WidgetState.dayKey(date),
                                  games: WidgetState.sample.games.map { .init(id: $0.id, name: $0.name, state: $0.id == "sorted" ? "lost" : "done") },
                                  last: WidgetState.dayKey(date), run: 12)
        let cases: [(String, WidgetState?)] = [("today", .sample), ("all", allDone), ("new", nil)]
        for (name, state) in cases {
            for dark in [false, true] {
                for wide in [false, true] {
                    let colors = WidgetColors(dark: dark)
                    let face = WidgetFace(state: state, date: date, wide: wide)
                        .padding(16)
                        .frame(width: wide ? 364 : 170, height: 170)
                        .background(colors.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .padding(24)
                        .background(dark ? Color(hex: 0x1B2333) : Color(hex: 0xC9D6EA))
                        .environment(\.colorScheme, dark ? .dark : .light)
                    let renderer = ImageRenderer(content: face)
                    renderer.scale = 3
                    if let png = renderer.uiImage?.pngData() {
                        try? png.write(to: docs.appendingPathComponent("widget-\(name)-\(wide ? "medium" : "small")-\(dark ? "dark" : "light").png"))
                    }
                }
            }
        }
    }
}
#endif
