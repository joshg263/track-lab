import SwiftUI

@main
struct TrackLabApp: App {
    var body: some Scene {
        WindowGroup {
            GameView()
                .ignoresSafeArea()
                .statusBarHidden()
                .persistentSystemOverlays(.hidden)
                .defersSystemGestures(on: .all) // thumbs work close to the edges
                .background(Color(red: 0.73, green: 0.80, blue: 0.83))
        }
    }
}
