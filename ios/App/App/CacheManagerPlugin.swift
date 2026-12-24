import Foundation
import Capacitor
import WebKit

/// Управление памятью (только нативное приложение iOS): показывает кэш скачанных
/// файлов по категориям и очищает выбранные категории (файлы кэша WKWebView/URLCache
/// на диске + очистка URLCache/websiteData при полной очистке). Данные аккаунта
/// (localStorage/IndexedDB), базы кэша, cookies, настройки и переписка не затрагиваются.
@objc(CacheManagerPlugin)
public class CacheManagerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CacheManagerPlugin"
    public let jsName = "CacheManager"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "clearCache", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStats", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCategories", returnType: CAPPluginReturnPromise)
    ]

    private let categoryKeys = ["images", "stickers", "gifs", "other"]
    private let allCategories: Set<String> = ["images", "stickers", "gifs", "other"]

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

    @objc func getStats(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .utility).async {
            let stats = self.computeStats()
            DispatchQueue.main.async {
                call.resolve(stats)
            }
        }
    }

    @objc func clearCategories(_ call: CAPPluginCall) {
        let raw = call.getArray("categories", String.self) ?? []
        var want = Set(raw.filter { allCategories.contains($0) })
        if raw.isEmpty {
            want = allCategories
        }
        let isFullClear = allCategories.isSubset(of: want)

        DispatchQueue.global(qos: .utility).async {
            var freedBytes = 0
            if !want.isEmpty {
                let fm = FileManager.default
                for fileURL in self.collectCacheFiles() {
                    let head = self.headData(of: fileURL)
                    let category = self.categoryKey(for: fileURL, head: head)
                    if !want.contains(category) { continue }
                    let size = self.fileSize(of: fileURL)
                    do {
                        try fm.removeItem(at: fileURL)
                        freedBytes += size
                    } catch {
                        continue
                    }
                }
                self.pruneEmptyDirs()
            }
            let freedResult = freedBytes

            if isFullClear {
                DispatchQueue.main.async {
                    URLCache.shared.removeAllCachedResponses()
                    let types: Set<String> = [
                        WKWebsiteDataTypeMemoryCache,
                        WKWebsiteDataTypeDiskCache
                    ]
                    WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: Date.distantPast) {
                        DispatchQueue.main.async {
                            let stats = self.computeStats()
                            let payload: JSObject = [
                                "cleared": true,
                                "freedBytes": freedResult,
                                "stats": stats
                            ]
                            call.resolve(payload)
                        }
                    }
                }
            } else {
                let stats = self.computeStats()
                DispatchQueue.main.async {
                    let payload: JSObject = [
                        "cleared": true,
                        "freedBytes": freedResult,
                        "stats": stats
                    ]
                    call.resolve(payload)
                }
            }
        }
    }

    private func collectCacheFiles() -> [URL] {
        let fm = FileManager.default
        guard let cachesDir = fm.urls(for: .cachesDirectory, in: .userDomainMask).first else { return [] }
        var files: [URL] = []
        var stack: [URL] = [cachesDir]
        var seen = Set<String>()

        while let dir = stack.popLast() {
            guard let items = try? fm.contentsOfDirectory(
                at: dir,
                includingPropertiesForKeys: [.isDirectoryKey],
                options: [.skipsHiddenFiles]
            ) else { continue }
            for url in items {
                let key = url.standardizedFileURL.path
                if seen.contains(key) { continue }
                seen.insert(key)
                let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
                if isDir {
                    if url.lastPathComponent.lowercased() == "cookies" { continue }
                    stack.append(url)
                } else if !isProtectedCacheFile(url) {
                    files.append(url)
                }
            }
        }
        return files
    }

    /// Не трогаем файлы БД/журналов кэша, cookies, индексы и plist-метаданные —
    /// только сами блобы скачанных ответов (например fsCachedData и NetworkCache).
    private func isProtectedCacheFile(_ url: URL) -> Bool {
        let name = url.lastPathComponent.lowercased()
        let ext = url.pathExtension.lowercased()
        let blockedExt: Set<String> = [
            "db", "db-wal", "db-shm", "sqlite", "sqlite-wal", "sqlite-shm",
            "sqlite3", "sqlite3-wal", "sqlite3-shm", "binarycookies", "plist"
        ]
        if blockedExt.contains(ext) { return true }
        if name.contains("cookies") || name.hasPrefix("cache.db") { return true }
        if name == "index" || name == "the-real-index" || name == "index-dir" { return true }
        return false
    }

    private func pruneEmptyDirs() {
        let fm = FileManager.default
        guard let root = fm.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
        let rootPath = root.standardizedFileURL.path
        guard let enumerator = fm.enumerator(
            at: root,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles]
        ) else { return }

        var dirs: [URL] = []
        for case let url as URL in enumerator {
            let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            if isDir { dirs.append(url) }
        }
        for dir in dirs.reversed() {
            if dir.standardizedFileURL.path == rootPath { continue }
            if let contents = try? fm.contentsOfDirectory(atPath: dir.path), contents.isEmpty {
                try? fm.removeItem(at: dir)
            }
        }
    }

    private func fileSize(of url: URL) -> Int {
        return (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
    }

    private func headData(of url: URL) -> Data {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return Data() }
        defer { try? handle.close() }
        return handle.readData(ofLength: 2048)
    }

    private func hasPrefixBytes(_ data: Data, _ prefix: [UInt8]) -> Bool {
        guard data.count >= prefix.count else { return false }
        return Array(data.prefix(prefix.count)) == prefix
    }

    private func categoryKey(for url: URL, head: Data) -> String {
        let name = url.lastPathComponent.lowercased()
        let path = url.path.lowercased()
        let ext = url.pathExtension.lowercased()
        let ascii = (String(data: head, encoding: .isoLatin1) ?? "").lowercased()
        let ascii1024 = String(ascii.prefix(1024))
        let ascii512 = String(ascii.prefix(512))

        if name.hasSuffix(".gif")
            || hasPrefixBytes(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])
            || hasPrefixBytes(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
            || containsBytesWindow(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], maxWindow: 1024)
            || containsBytesWindow(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], maxWindow: 1024)
            || ascii1024.contains("image/gif") {
            return "gifs"
        }
        if path.contains("sticker") || name.hasSuffix(".svg")
            || ascii.contains("image/svg") || ascii512.contains("<svg") {
            return "stickers"
        }
        let imageExts: Set<String> = ["png", "jpg", "jpeg", "webp", "avif", "bmp"]
        let isPng = hasPrefixBytes(head, [0x89, 0x50, 0x4E, 0x47])
            || containsBytesWindow(head, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], maxWindow: 1024)
        let isJpeg = hasPrefixBytes(head, [0xFF, 0xD8, 0xFF])
            || containsBytesWindow(head, [0xFF, 0xD8, 0xFF], maxWindow: 1024)
        let isWebp = containsWebpWindow(head, maxWindow: 1024)
        if imageExts.contains(ext) || isPng || isJpeg || isWebp
            || ascii.contains("image/png") || ascii.contains("image/jpeg") || ascii.contains("image/webp") {
            return "images"
        }
        return "other"
    }

    private func containsBytesWindow(_ data: Data, _ needle: [UInt8], maxWindow: Int) -> Bool {
        let bytes = [UInt8](data.prefix(maxWindow))
        guard needle.count > 0, bytes.count >= needle.count else { return false }
        let last = bytes.count - needle.count
        for i in 0...last {
            var match = true
            for j in 0..<needle.count {
                if bytes[i + j] != needle[j] { match = false; break }
            }
            if match { return true }
        }
        return false
    }

    private func containsWebpWindow(_ data: Data, maxWindow: Int) -> Bool {
        let bytes = [UInt8](data.prefix(maxWindow))
        guard bytes.count >= 12 else { return false }
        let riff: [UInt8] = [0x52, 0x49, 0x46, 0x46]
        let webp: [UInt8] = [0x57, 0x45, 0x42, 0x50]
        for i in 0...(bytes.count - 12) {
            if Array(bytes[i..<(i + 4)]) == riff && Array(bytes[(i + 8)..<(i + 12)]) == webp {
                return true
            }
        }
        return false
    }

    private func computeStats() -> JSObject {
        var bytesByCat: [String: Int] = ["images": 0, "stickers": 0, "gifs": 0, "other": 0]
        var countByCat: [String: Int] = ["images": 0, "stickers": 0, "gifs": 0, "other": 0]
        var totalBytes = 0

        for url in collectCacheFiles() {
            let size = fileSize(of: url)
            let cat = categoryKey(for: url, head: headData(of: url))
            bytesByCat[cat, default: 0] += size
            countByCat[cat, default: 0] += 1
            totalBytes += size
        }

        var categories: JSObject = [:]
        for key in categoryKeys {
            let entry: JSObject = [
                "bytes": bytesByCat[key] ?? 0,
                "count": countByCat[key] ?? 0
            ]
            categories[key] = entry
        }
        return [
            "totalBytes": totalBytes,
            "categories": categories
        ]
    }
}
