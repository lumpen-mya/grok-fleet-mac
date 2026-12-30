// Brings the Grok sign-in over from Chrome, so the machine screens inside the app open signed in.
// - Only cookies of the sites named below leave this program. Everything else in Chrome stays unread, and Chrome is not changed.
// - Chrome's key is read with SecItemCopyMatching, so macOS asks the person first. It never leaves this program.
// - It answers only the app it is packed in (same developer), through a pipe; never a file, a log or a terminal.
// Based on Mya's MyaChromeImport.
import Foundation
import SQLite3
import CommonCrypto
import Security

let sites = ["cursor.com", "cursor.sh", "spacexsi.com", "grok.com"]
func die(_ code: String) -> Never { FileHandle.standardError.write(Data((code + "\n").utf8)); exit(2) }

// MARK: who may ask
#if !TESTING
func trusted(_ pid: pid_t) -> Bool {
    var code: SecCode?, req: SecRequirement?, me: SecCode?, mine: SecStaticCode?, info: CFDictionary?
    guard SecCodeCopySelf([], &me) == errSecSuccess, let m = me, SecCodeCopyStaticCode(m, [], &mine) == errSecSuccess, let s = mine,
          SecCodeCopySigningInformation(s, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let team = (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String,
          SecRequirementCreateWithString("anchor apple generic and identifier \"com.lumpenop.grokfleet\" and certificate leaf[subject.OU] = \"\(team)\"" as CFString, [], &req) == errSecSuccess,
          SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid as String: pid] as CFDictionary, [], &code) == errSecSuccess, let c = code else { return false }
    return SecCodeCheckValidity(c, [], req) == errSecSuccess
}
guard trusted(getppid()) else { die("NOT_ALLOWED") }
#endif
var out = stat(); guard fstat(1, &out) == 0, (out.st_mode & S_IFMT) == S_IFIFO || (out.st_mode & S_IFMT) == S_IFSOCK else { die("NOT_ALLOWED") }

// MARK: Chromium macOS crypto (v10: AES-128-CBC, PBKDF2-HMAC-SHA1 "saltysalt" x1003, IV = 16 spaces)
func deriveKey(password: Data) -> Data {
    let salt = Array("saltysalt".utf8)
    var key = [UInt8](repeating: 0, count: kCCKeySizeAES128)
    let status = password.withUnsafeBytes { raw -> Int32 in
        CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), raw.bindMemory(to: Int8.self).baseAddress, password.count,
                             salt, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1), 1003, &key, key.count)
    }
    guard status == Int32(kCCSuccess) else { die("KEY_DERIVATION_FAILED") }
    return Data(key)
}

func decryptV10(_ blob: Data, key: Data) -> Data? {
    guard blob.count >= 3 + 16, blob.prefix(3) == Data("v10".utf8) else { return nil }
    let cipher = blob.dropFirst(3)
    guard cipher.count % kCCBlockSizeAES128 == 0 else { return nil }
    let iv = [UInt8](repeating: 0x20, count: kCCBlockSizeAES128)
    var out = [UInt8](repeating: 0, count: cipher.count + kCCBlockSizeAES128)
    var moved = 0
    let status = key.withUnsafeBytes { k in
        cipher.withUnsafeBytes { c in
            CCCrypt(CCOperation(kCCDecrypt), CCAlgorithm(kCCAlgorithmAES), CCOptions(kCCOptionPKCS7Padding),
                    k.baseAddress, key.count, iv, c.baseAddress, cipher.count, &out, out.count, &moved)
        }
    }
    guard status == Int32(kCCSuccess) else { return nil }
    return Data(out.prefix(moved))
}

func sha256(_ data: Data) -> Data {
    var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
    data.withUnsafeBytes { _ = CC_SHA256($0.baseAddress, CC_LONG(data.count), &digest) }
    return Data(digest)
}

func chromePassword() -> Data {
#if TESTING
    return Data((ProcessInfo.processInfo.environment["FLEET_TEST_PASSWORD"] ?? "").utf8)
#else
    var item: CFTypeRef?
    let status = SecItemCopyMatching([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Chrome Safe Storage", kSecAttrAccount as String: "Chrome", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne] as CFDictionary, &item)
    if status == errSecItemNotFound { die("NO_CHROME") }
    guard status == errSecSuccess, let d = item as? Data, !d.isEmpty else { die("KEYCHAIN_DENIED") }
    return d
#endif
}

// MARK: Chrome's profiles
struct Cookie { var host, name, plain, path: String; var sealed: Data; var expires: Int64; var secure, httpOnly, lasting: Bool; var sameSite: Int32; var used: Int64 }
// The app hands over a private copy of Chrome's cookie files (still encrypted); macOS gives the app, not this program, the folder.
let fm = FileManager.default
guard CommandLine.arguments.count == 2, let names = try? fm.contentsOfDirectory(atPath: CommandLine.arguments[1]) else { die("NO_ACCESS") }
let copy = URL(fileURLWithPath: CommandLine.arguments[1])

func read(_ profile: String) -> (Int, [Cookie])? {
    let to = copy.appendingPathComponent(profile).appendingPathComponent("Cookies").path
    var db: OpaquePointer?; defer { sqlite3_close(db) }
    guard sqlite3_open_v2(to, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else { return nil }
    func rows<T>(_ sql: String, _ f: (OpaquePointer) -> T) -> [T] {
        var s: OpaquePointer?; guard sqlite3_prepare_v2(db, sql, -1, &s, nil) == SQLITE_OK, let q = s else { return [] }; defer { sqlite3_finalize(q) }
        var all: [T] = []; while sqlite3_step(q) == SQLITE_ROW { all.append(f(q)) }; return all
    }
    func text(_ s: OpaquePointer, _ i: Int32) -> String { sqlite3_column_text(s, i).map { String(cString: $0) } ?? "" }
    let version = rows("SELECT value FROM meta WHERE key='version'") { Int(text($0, 0)) ?? 0 }.first ?? 0
    let now = Int64((Date().timeIntervalSince1970 + 11_644_473_600) * 1_000_000)
    let ours = sites.map { "host_key='\($0)' OR host_key LIKE '%.\($0)'" }.joined(separator: " OR ")
    let whole = Set(rows("PRAGMA table_info(cookies)") { text($0, 1) }).contains("top_frame_site_key") ? " AND top_frame_site_key=''" : ""
    return (version, rows("SELECT host_key,name,value,encrypted_value,path,expires_utc,is_secure,is_httponly,samesite,has_expires,last_access_utc FROM cookies WHERE (\(ours))\(whole) AND (has_expires=0 OR expires_utc>\(now))") { s in
        let n = Int(sqlite3_column_bytes(s, 3)), b = sqlite3_column_blob(s, 3)
        return Cookie(host: text(s, 0), name: text(s, 1), plain: text(s, 2), path: text(s, 4), sealed: b == nil ? Data() : Data(bytes: b!, count: n), expires: sqlite3_column_int64(s, 5), secure: sqlite3_column_int(s, 6) != 0, httpOnly: sqlite3_column_int(s, 7) != 0, lasting: sqlite3_column_int(s, 9) != 0, sameSite: sqlite3_column_int(s, 8), used: sqlite3_column_int64(s, 10))
    })
}
// With several profiles, the one Grok was used in last.
let found = names.compactMap(read).filter { $0.1.contains { $0.httpOnly } }
guard let (version, cookies) = found.max(by: { ($0.1.map(\.used).max() ?? 0) < ($1.1.map(\.used).max() ?? 0) }) else { die("NO_LOGIN") }

let key = deriveKey(password: chromePassword())
var list: [[String: Any]] = []
for c in cookies {
    var value = c.plain
    if !c.sealed.isEmpty {
        guard var p = decryptV10(c.sealed, key: key) else { continue }
        if version >= 24 { guard p.count >= 32, p.prefix(32) == sha256(Data(c.host.utf8)) else { continue }; p = Data(p.dropFirst(32)) } // the site's own hash comes first
        guard let t = String(data: p, encoding: .utf8) else { continue }; value = t
    }
    var o: [String: Any] = ["host": c.host, "name": c.name, "value": value, "path": c.path, "secure": c.secure, "httpOnly": c.httpOnly, "sameSite": Int(c.sameSite)]
    if c.lasting { o["expires"] = Double(c.expires) / 1_000_000 - 11_644_473_600 }
    list.append(o)
}
guard !list.isEmpty, let data = try? JSONSerialization.data(withJSONObject: list) else { die("UNREADABLE") }
FileHandle.standardOutput.write(data)
