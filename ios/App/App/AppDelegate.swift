import UIKit
import Capacitor
#if canImport(FirebaseCore)
import FirebaseCore
#endif
#if canImport(FirebaseMessaging)
import FirebaseMessaging
#endif

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Firebase для FCM (iOS): GoogleService-Info.plist лежит рядом в App/.
        // Без этого шага FCM-токен получить нельзя, и сервер не сможет доставить пуши.
        // Если FirebaseMessaging SPM-пакета в проекте нет (CI-сборка без него),
        // приложение всё равно собирается и работает, но iOS-пуши требуют
        // ручного добавления пакета в Xcode (см. XCODE_MANUAL_STEP_REQUIRED.md).
        #if canImport(FirebaseCore)
        FirebaseApp.configure()
        #endif
        #if canImport(FirebaseMessaging)
        Messaging.messaging().delegate = self
        #endif
        let handled = ApplicationDelegateProxy.shared.application(application, didFinishLaunchingWithOptions: launchOptions)

        // Сообщаем APNs-токен Firebase, когда система его выдаст — после этого
        // Messaging.messaging().token возвращает FCM-токен для регистрации на сервере.
        // (Плагин Capacitor Push сам регистрируется на remote notifications в register().)
        return handled
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    /// APNs-токен от системы: передаём его Firebase для получения FCM-токена.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        #if canImport(FirebaseMessaging)
        Messaging.messaging().apnsToken = deviceToken
        fetchAndShareFcmToken()
        #endif
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("[MAXandra iOS] Не удалось зарегистрироваться на APNs: \(error)")
    }

    /// Запрашивает FCM-токен и передаёт его веб-слою через то же уведомление,
    /// которое слушает Capacitor Push-плагин (capacitorDidRegisterForRemoteNotifications).
    /// Плагин принимает строковый токен — push.ts отправляет его на сервер как platform: "ios".
    private func fetchAndShareFcmToken(retryIfNeeded: Bool = true) {
        #if canImport(FirebaseMessaging)
        Messaging.messaging().token { [weak self] token, error in
            guard let self = self else { return }
            if let token = token, !token.isEmpty {
                UserDefaults.standard.set(token, forKey: "maxandra_fcm_token")
                self.shareFcmToken(token)
            } else {
                print("[MAXandra iOS] FCM-токен пока не готов: \(error?.localizedDescription ?? "нет данных")")
                // APNs-токен мог прийти раньше, чем Firebase успел его обработать — повтор через 2 с.
                if retryIfNeeded {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                        self?.fetchAndShareFcmToken(retryIfNeeded: false)
                    }
                }
            }
        }
        #endif
    }

    /// Постит FCM-токен так, чтобы Capacitor Push-плагин разослал событие
    /// "registration" веб-слою (push.ts → sendPushTokenToServer).
    private func shareFcmToken(_ token: String) {
        print("[MAXandra iOS] FCM-токен получен: \(token.prefix(12))...")
        NotificationCenter.default.post(
            name: Notification.Name("capacitorDidRegisterForRemoteNotifications"),
            object: token
        )
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
        // Повторно отдаём сохранённый FCM-токен веб-слою: если вкладка/logind
        // не успела подписаться на событие при старте, push.ts получит токен сейчас.
        if let token = UserDefaults.standard.string(forKey: "maxandra_fcm_token"), !token.isEmpty {
            shareFcmToken(token)
        }
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

#if canImport(FirebaseMessaging)
extension AppDelegate: MessagingDelegate {
    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        guard let fcmToken, !fcmToken.isEmpty else { return }
        UserDefaults.standard.set(fcmToken, forKey: "maxandra_fcm_token")
        shareFcmToken(fcmToken)
    }
}
#endif