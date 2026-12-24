import Foundation
import Capacitor
import WebKit

/// Управление памятью (только нативное приложение iOS): очищает кэш скачанных
/// файлов WKWebView (фото, видео, музыка, документы) и URLCache. Данные аккаунта
/// (localStorage/IndexedDB), настройки и переписка не затрагиваются.
@objc(CacheManagerPlugin)
public class CacheManagerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CacheManagerPlugin"
    public let jsName = "CacheManager"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "clearCache", returnType: CAPPluginReturnPromise)
    ]

    @objc func clearCache(_ call: CAPPluginCall) {
        let dataStore = WKWebsiteDataStore.default()
        let types = Set<String>([
            WKWebsiteDataTypeMemoryCache,
            WKWebsiteDataTypeDiskCache
        ])
        dataStore.removeData(ofTypes: types, modifiedSince: Date.distantPast) {
            DispatchQueue.main.async {
                URLCache.shared.removeAllCachedResponses()
                call.resolve(["cleared": true])
            }
        }
    }
}
