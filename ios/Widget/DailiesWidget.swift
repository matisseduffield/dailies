import SwiftUI
import WidgetKit

/// Today's games on the home screen, which are done, and the days in a row
/// (ios/Shared/WidgetViews.swift). The app keeps what the page last worked out
/// (ios/Shared/WidgetState.swift) and asks for a redraw when it changes. The widget
/// also draws itself again at midnight, when the new day's games are still to play.
@main
struct DailiesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "today", provider: Provider()) { entry in
            Face(entry: entry)
        }
        .configurationDisplayName("Dailies")
        .description("Today's games and your run of days.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct Entry: TimelineEntry {
    let date: Date
    let state: WidgetState?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), state: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: Date(), state: context.isPreview ? .sample : WidgetState.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let state = WidgetState.load()
        let calendar = Calendar.current
        let now = Date()
        // Now, then each of the next two midnights.
        let first = calendar.startOfDay(for: calendar.date(byAdding: .day, value: 1, to: now) ?? now)
        let second = calendar.date(byAdding: .day, value: 1, to: first) ?? first
        let entries = [now, first, second].map { Entry(date: $0, state: state) }
        completion(Timeline(entries: entries, policy: .after(second)))
    }
}

struct Face: View {
    let entry: Entry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        WidgetFace(state: entry.state, date: entry.date, wide: family == .systemMedium)
            .containerBackground(WidgetColors(dark: scheme == .dark).card, for: .widget)
            .widgetURL(URL(string: "dailies-widget://open"))
    }
}
