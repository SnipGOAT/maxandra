import Foundation
import UIKit
import Capacitor

@objc(SystemInfoPlugin)
public class SystemInfoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SystemInfoPlugin"
    public let jsName = "SystemInfo"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getInfo", returnType: CAPPluginReturnPromise)
    ]

    private func fontScaleForCategory(_ category: UIContentSizeCategory) -> Double {
        switch category {
        case .extraSmall: return 0.82
        case .small: return 0.88
        case .medium: return 0.94
        case .large: return 1.0
        case .extraLarge: return 1.12
        case .extraExtraLarge: return 1.24
        case .extraExtraExtraLarge: return 1.35
        case .accessibilityMedium: return 1.5
        case .accessibilityLarge: return 1.65
        case .accessibilityExtraLarge: return 1.8
        case .accessibilityExtraExtraLarge: return 1.95
        case .accessibilityExtraExtraExtraLarge: return 2.0
        default: return 1.0
        }
    }

    @objc func getInfo(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let category = self.bridge?.viewController?.traitCollection.preferredContentSizeCategory
                ?? UIApplication.shared.preferredContentSizeCategory
            call.resolve(["fontScale": self.fontScaleForCategory(category)])
        }
    }
}
