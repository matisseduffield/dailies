import SwiftUI
import UIKit
import WidgetKit

/// The home screen widgets' faces, small and medium: the games, then how many are
/// done and the streak along the bottom. The widget (ios/Widget) shows
/// them; a debug build of the app can also draw them to pictures to look at.
struct WidgetFace: View {
    let state: WidgetState?
    let date: Date
    let wide: Bool
    @Environment(\.colorScheme) private var scheme

    private var colors: WidgetColors { WidgetColors(dark: scheme == .dark) }

    var body: some View {
        let shown = (state ?? WidgetState.fresh).on(date)
        let done = shown.games.filter(\.finished).count
        let all = !shown.games.isEmpty && done == shown.games.count
        VStack(spacing: 0) {
            // Small: four to a row. Medium: two rows of five.
            WidgetGrid(games: shown.games, colors: colors, gap: wide ? 12 : 6,
                       columns: wide ? max(1, (shown.games.count + 1) / 2) : 4, links: wide)
                .frame(width: wide ? 273 : nil)
            Spacer(minLength: 4)
            // How many are done, and the streak with its flame.
            HStack(alignment: .center, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    if all {
                        Text("All done").foregroundStyle(colors.accent)
                    } else {
                        Text("\(done)").foregroundStyle(colors.accent)
                        Text(" of \(shown.games.count)").foregroundStyle(colors.muted)
                        if wide { Text(" played").font(.system(size: 14)).foregroundStyle(colors.muted) }
                    }
                }
                Spacer(minLength: 6)
                if shown.run > 0 {
                    HStack(spacing: 3) {
                        Flame(color: colors.fire).frame(width: wide ? 17 : 20, height: wide ? 17 : 20)
                        Text(wide ? "\(shown.run) day streak" : "\(shown.run)")
                            .font(.system(size: wide ? 15 : 21, weight: .semibold))
                            .foregroundStyle(colors.fire)
                    }
                }
            }
            .font(.system(size: wide ? 17 : 21))
            .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: wide ? .contain : .ignore)
        .accessibilityLabel([all ? "All done" : "\(done) of \(shown.games.count) played", shown.run > 0 ? "\(shown.run) day streak" : ""].filter { !$0.isEmpty }.joined(separator: ", "))
    }
}

struct WidgetColors {
    let dark: Bool
    var card: Color { dark ? Color(hex: 0x1E1E20) : .white }
    var ink: Color { dark ? Color(hex: 0xEAEAEA) : Color(hex: 0x17181B) }
    var muted: Color { dark ? Color(hex: 0xA0A0A3) : Color(hex: 0x5F6168) }
    var accent: Color { dark ? Color(hex: 0x85A2FF) : Color(hex: 0x2C53C4) }
    var pos: Color { dark ? Color(hex: 0x5FC890) : Color(hex: 0x1D7548) }
    var neg: Color { dark ? Color(hex: 0xF08476) : Color(hex: 0xB0392D) }
    var fire: Color { dark ? Color(hex: 0xFF7A35) : Color(hex: 0xF2611D) }
    var fireSoft: Color { dark ? Color(hex: 0x3A2519) : Color(hex: 0xFDEBDD) }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// The games, `columns` to a row, a short last row keeping its columns. A game
/// finished today fades, with a tick (or a cross, lost) on its corner.
struct WidgetGrid: View {
    let games: [WidgetState.Game]
    let colors: WidgetColors
    let gap: CGFloat
    let columns: Int
    let links: Bool

    var body: some View {
        let perRow = max(1, columns)
        let rows = stride(from: 0, to: games.count, by: perRow).map { Array(games[$0..<min($0 + perRow, games.count)]) }
        VStack(alignment: .leading, spacing: gap) {
            ForEach(rows.indices, id: \.self) { r in
                HStack(spacing: gap) {
                    ForEach(rows[r]) { game in cell(game) }
                    // A short row keeps its columns.
                    ForEach(0..<(perRow - rows[r].count), id: \.self) { _ in Color.clear.aspectRatio(1, contentMode: .fit) }
                }
            }
        }
    }

    @ViewBuilder private func cell(_ game: WidgetState.Game) -> some View {
        let face = WidgetIcon(game: game, colors: colors)
            .accessibilityLabel(game.name + (game.state == "done" ? ", played" : game.state == "lost" ? ", lost" : ", to play"))
        if links, let url = URL(string: "dailies-widget://game/\(game.id)") {
            Link(destination: url) { face }
        } else {
            face
        }
    }
}

struct WidgetIcon: View {
    let game: WidgetState.Game
    let colors: WidgetColors

    var body: some View {
        Group {
            if UIImage(named: game.id) != nil {
                Image(game.id).resizable().interpolation(.high)
            } else {
                // A game newer than this copy of the app: a plain square until it updates.
                RoundedRectangle(cornerRadius: 6, style: .continuous).fill(colors.muted.opacity(0.3))
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .opacity(game.finished ? 0.28 : 1)
        .overlay {
            if game.finished {
                GeometryReader { g in
                    let s = g.size.width * 0.5
                    ZStack {
                        Circle().fill(colors.card)
                        Circle().fill(game.state == "lost" ? colors.neg : colors.pos).padding(s * 0.1)
                        Image(systemName: game.state == "lost" ? "xmark" : "checkmark")
                            .font(.system(size: s * 0.4, weight: .heavy))
                            .foregroundStyle(colors.card)
                    }
                    .frame(width: s, height: s)
                    .position(x: g.size.width - s / 2 + s * 0.15, y: g.size.height - s / 2 + s * 0.15)
                }
            }
        }
    }
}

extension WidgetState {
    /// Before the app has sent anything: every game still to play.
    static var fresh: WidgetState {
        WidgetState(day: "", games: sample.games.map { Game(id: $0.id, name: $0.name, state: "open") }, last: "", run: 0)
    }
}

/// The streak's flame: the same shape as the Android widget's (widget_flame.xml), on a 24 by 24 grid.
struct Flame: View {
    let color: Color

    var body: some View {
        ZStack {
            FlameShape(inner: false).fill(color)
            FlameShape(inner: true).fill(Color(hex: 0xFFD034))
        }
        .aspectRatio(1, contentMode: .fit)
    }
}

private struct FlameShape: Shape {
    let inner: Bool

    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        if inner {
            path.move(to: p(12, 21.5))
            path.addCurve(to: p(9, 18.5), control1: p(10.34, 21.5), control2: p(9, 20.16))
            path.addCurve(to: p(11.5, 13.9), control1: p(9, 16.6), control2: p(10.6, 15.5))
            path.addCurve(to: p(15, 18.5), control1: p(12.4, 15.3), control2: p(15, 16.5))
            path.addCurve(to: p(12, 21.5), control1: p(15, 20.16), control2: p(13.66, 21.5))
        } else {
            path.move(to: p(12.6, 1.6))
            path.addCurve(to: p(9.9, 8.5), control1: p(13.1, 4.7), control2: p(11.6, 6.6))
            path.addCurve(to: p(6, 16), control1: p(8, 10.6), control2: p(6, 12.8))
            path.addCurve(to: p(12, 22), control1: p(6, 19.31), control2: p(8.69, 22))
            path.addCurve(to: p(18, 16), control1: p(15.31, 22), control2: p(18, 19.31))
            path.addCurve(to: p(15.8, 10.3), control1: p(18, 13.6), control2: p(17, 11.7))
            path.addCurve(to: p(13.8, 13.5), control1: p(15.6, 11.7), control2: p(14.9, 12.9))
            path.addCurve(to: p(12.6, 1.6), control1: p(14.4, 9.7), control2: p(13.4, 4.9))
        }
        path.closeSubpath()
        return path
    }
}
