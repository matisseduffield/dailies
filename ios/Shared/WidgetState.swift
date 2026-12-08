import Foundation

/// What the home screen widgets show (ios/Widget), as the page last sent it: worked out
/// in web/clock.js (Clock.widget) whenever a page is left or the home screen is drawn.
/// The app keeps it where the widget can read it, in the app group both share.
struct WidgetState: Codable, Equatable {
    struct Game: Codable, Equatable, Identifiable {
        let id: String
        let name: String
        /// open, done or lost.
        let state: String
        var finished: Bool { state != "open" }
    }

    /// The page's today, yyyy-MM-dd.
    let day: String
    let games: [Game]
    /// The last day with a game finished, and the days in a row up to it.
    let last: String
    let run: Int

    static let group = "group.com.matisseduffield.ladder"
    private static let key = "widget"

    static func load() -> WidgetState? {
        guard let data = UserDefaults(suiteName: group)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(WidgetState.self, from: data)
    }

    /// Keeps what the page sent. True when it differs from what was kept.
    static func save(_ msg: [String: Any]) -> Bool {
        var fields = msg
        fields.removeValue(forKey: "type")
        guard let raw = try? JSONSerialization.data(withJSONObject: fields),
              let state = try? JSONDecoder().decode(WidgetState.self, from: raw),
              state.games.allSatisfy({ $0.id.range(of: "^[a-z]+$", options: .regularExpression) != nil }),
              let data = try? JSONEncoder().encode(state),
              let defaults = UserDefaults(suiteName: group) else { return false }
        if defaults.data(forKey: key) == data { return false }
        defaults.set(data, forKey: key)
        return true
    }

    static func dayKey(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// As it stands on `date`: past the day it was sent for, every game is still to
    /// play, and the run counts while today or yesterday was played.
    func on(_ date: Date) -> (games: [Game], run: Int) {
        let today = WidgetState.dayKey(date)
        let yesterday = WidgetState.dayKey(Calendar.current.date(byAdding: .day, value: -1, to: date) ?? date)
        let shown = day == today ? games : games.map { Game(id: $0.id, name: $0.name, state: "open") }
        return (shown, last == today || last == yesterday ? run : 0)
    }

    /// For the widget gallery, and before the app has sent anything.
    static let sample = WidgetState(
        day: dayKey(Date()),
        games: [
            ("slugle", "Slugle", "done"), ("hunch", "Hunch", "done"), ("sorted", "Sorted", "lost"),
            ("reach", "Reach", "open"), ("cluey", "Cluey", "done"), ("mend", "Mend", "open"),
            ("dated", "Dated", "open"), ("overland", "Overland", "open"), ("splice", "Splice", "open"),
            ("shunt", "Shunt", "open"),
        ].map { Game(id: $0.0, name: $0.1, state: $0.2) },
        last: dayKey(Date()),
        run: 5
    )
}
