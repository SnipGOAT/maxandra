# MANUAL XCODE STEP REQUIRED (cannot be automated)

Add FirebaseMessaging via SPM in Xcode: open ios/App/App.xcodeproj → File → Add Packages → https://github.com/firebase/firebase-ios-sdk → select FirebaseMessaging product. Ensure GoogleService-Info.plist target membership. Build (Cmd+B). Test on real device only.

See AGENTS.md section "Push-уведомления на iOS (FCM)".
