import SwiftUI
import UIKit
import WidgetKit

/// The home screen widgets' faces, small and medium. The widget (ios/Widget) shows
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
        let count = all ? "All done" : "\(done) of \(shown.games.count)"
        let run = shown.run >= 2 ? "\(shown.run) days in a row" : ""
        let weekday = date.formatted(.dateTime.weekday(.wide))
        Group {
            if wide {
                HStack(alignment: .center, spacing: 10) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(weekday) \(date.formatted(.dateTime.day()))")
                            .font(.system(size: 13)).foregroundStyle(colors.muted)
                        Spacer(minLength: 4)
                        Text(count).font(.system(size: 26, weight: .medium)).foregroundStyle(colors.accent)
                        if !all {
                            Text("played").font(.system(size: 26)).foregroundStyle(colors.ink)
                        }
                        Spacer(minLength: 4)
                        Text(run).font(.system(size: 13)).foregroundStyle(colors.muted)
                    }
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    WidgetGrid(games: shown.games, colors: colors, gap: 9, links: true)
                        .frame(width: 212)
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    Text(count).font(.system(size: 24, weight: .medium)).foregroundStyle(colors.accent)
                    Text(run.isEmpty ? weekday : run).font(.system(size: 13)).foregroundStyle(colors.muted)
                        .padding(.top, 3)
                    Spacer(minLength: 6)
                    WidgetGrid(games: shown.games, colors: colors, gap: 5, links: false)
                }
                .lineLimit(1).minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .accessibilityElement(children: wide ? .contain : .ignore)
        .accessibilityLabel([count, run].filter { !$0.isEmpty }.joined(separator: ", "))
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
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// The games in two rows, the first one longer when there's an odd number. A game
/// finished today fades, with a tick (or a cross, lost) on its corner.
struct WidgetGrid: View {
    let games: [WidgetState.Game]
    let colors: WidgetColors
    let gap: CGFloat
    let links: Bool

    var body: some View {
        let perRow = max(1, (games.count + 1) / 2)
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
