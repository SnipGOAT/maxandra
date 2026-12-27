import Foundation
import Capacitor
import Contacts
import ContactsUI

/// Контакты телефонной книги на iOS (аналог Android ContactsPickerPlugin):
/// - pickContact — системный выбор контакта (CNContactPickerViewController);
/// - listContacts — чтение телефонной книги после запроса доступа для автопоиска друзей.
@objc(ContactsPickerPlugin)
public class ContactsPickerPlugin: CAPPlugin, CAPBridgedPlugin, CNContactPickerDelegate {
    public let identifier = "ContactsPickerPlugin"
    public let jsName = "ContactsPicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickContact", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listContacts", returnType: CAPPluginReturnPromise)
    ]

    private var pendingPickCall: CAPPluginCall?

    @objc func pickContact(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = CNContactPickerViewController()
            picker.delegate = self
            picker.predicateForEnablingContact = NSPredicate(format: "phoneNumbers.@count > 0")
            self.pendingPickCall = call
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    public func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
        let phone = contact.phoneNumbers.first?.value.stringValue ?? ""
        pendingPickCall?.resolve(["name": name, "phone": phone])
        pendingPickCall = nil
    }

    public func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        pendingPickCall?.resolve()
        pendingPickCall = nil
    }

    @objc func listContacts(_ call: CAPPluginCall) {
        let store = CNContactStore()
        store.requestAccess(for: .contacts) { granted, _ in
            if !granted {
                DispatchQueue.main.async {
                    call.reject("Contacts access is denied")
                }
                return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                let keys: [CNKeyDescriptor] = [
                    CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
                    CNContactPhoneNumbersKey as CNKeyDescriptor
                ]
                let request = CNContactFetchRequest(keysToFetch: keys)
                var rows: [[String: String]] = []
                do {
                    try store.enumerateContacts(with: request) { contact, stop in
                        let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
                        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
                        if trimmedName.isEmpty { return }
                        for item in contact.phoneNumbers {
                            let phone = item.value.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
                            if phone.isEmpty { continue }
                            rows.append(["name": trimmedName, "phone": phone])
                            if rows.count >= 2000 {
                                stop.pointee = true
                                break
                            }
                        }
                    }
                    let result: [String: Any] = ["contacts": rows]
                    DispatchQueue.main.async {
                        call.resolve(result)
                    }
                } catch {
                    DispatchQueue.main.async {
                        call.reject("Could not read contacts", nil, error)
                    }
                }
            }
        }
    }
}
