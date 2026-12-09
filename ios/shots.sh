# More pictures for the simulator run (.github/workflows/ios.yml): the home screen
# widget's faces, drawn by a debug build of the app (ios/App/WidgetShots.swift).
xcrun simctl terminate "$ID" com.matisseduffield.ladder || true
xcrun simctl launch "$ID" com.matisseduffield.ladder -widgetShots
sleep 8
cp "$(xcrun simctl get_app_container "$ID" com.matisseduffield.ladder data)"/Documents/widget-*.png shots/ || true
