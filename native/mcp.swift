// What Claude or Codex starts to reach Grok Fleet. It speaks MCP on its own stdin and stdout, and hands each tool call to the app
// through the app's socket. The app is opened, behind everything else, only when a tool is really used. No key passes through here.
import Foundation

func text(_ s: String, error: Bool = false) -> [String: Any] { ["content": [["type": "text", "text": s]], "isError": error] }
let exe = (Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0])).resolvingSymlinksInPath(), here = exe.deletingLastPathComponent()
#if TESTING
let env = ProcessInfo.processInfo.environment
let sock = env["FLEET_TEST_SOCK"] ?? "/nonexistent", toolsFile = URL(fileURLWithPath: env["FLEET_TEST_TOOLS"] ?? "/nonexistent"), patience = 3.0
func openApp() {}
#else
let sock = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Grok Fleet/mcp.sock").path, toolsFile = here.appendingPathComponent("mcp-tools.json"), patience = 40.0
func openApp() { let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = ["-g", here.deletingLastPathComponent().deletingLastPathComponent().path]; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice; try? p.run(); p.waitUntilExit() }
#endif
signal(SIGPIPE, SIG_IGN)
guard let sheet = (try? Data(contentsOf: toolsFile)).flatMap({ try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any], let tools = sheet["tools"] as? [[String: Any]] else { FileHandle.standardError.write(Data("Grok Fleet: the list of tools is missing\n".utf8)); exit(1) }

func connect() -> Int32? {
    let fd = socket(AF_UNIX, SOCK_STREAM, 0); guard fd >= 0 else { return nil }
    var a = sockaddr_un(); a.sun_family = sa_family_t(AF_UNIX); let bytes = Array(sock.utf8CString)
    guard bytes.count <= MemoryLayout.size(ofValue: a.sun_path) else { close(fd); return nil }
    withUnsafeMutableBytes(of: &a.sun_path) { to in bytes.withUnsafeBytes { to.copyMemory(from: $0) } }
    let ok = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
    if ok != 0 { close(fd); return nil }; return fd
}
let opening = NSLock()
@Sendable func reach() -> Int32? {
    if let fd = connect() { return fd }
    opening.lock(); defer { opening.unlock() } // several calls at once open it once
    if let fd = connect() { return fd }
    openApp(); let end = Date().addingTimeInterval(patience)
    while Date() < end { if let fd = connect() { return fd }; usleep(300_000) }
    return nil
}
@Sendable func ask(_ tool: String, _ args: Any) -> [String: Any] {
    guard let fd = reach() else { return text("Grok Fleet 앱을 열지 못했어요. 앱을 직접 열고 다시 시도해 주세요.", error: true) }
    let h = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    guard var line = try? JSONSerialization.data(withJSONObject: ["tool": tool, "args": args]) else { return text("읽을 수 없는 요청이에요.", error: true) }
    line.append(10)
    guard (try? h.write(contentsOf: line)) != nil, let back = try? h.readToEnd(), let o = (try? JSONSerialization.jsonObject(with: back)) as? [String: Any], let t = o["text"] as? String else { return text("Grok Fleet 앱이 도중에 꺼졌어요. fleet_jobs로 어디까지 됐는지 확인하세요.", error: true) }
    return text(t, error: o["error"] as? Bool ?? false)
}
let out = NSLock(), going = DispatchGroup()
@Sendable func reply(_ id: Any, _ body: [String: Any]) {
    var o = body; o["jsonrpc"] = "2.0"; o["id"] = id
    guard var d = try? JSONSerialization.data(withJSONObject: o, options: [.withoutEscapingSlashes]) else { return }
    d.append(10); out.lock(); try? FileHandle.standardOutput.write(contentsOf: d); out.unlock()
}
while let line = readLine() {
    guard let m = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { if !line.isEmpty { reply(NSNull(), ["error": ["code": -32700, "message": "Parse error"]]) }; continue }
    guard let id = m["id"], let method = m["method"] as? String else { continue } // notices need no answer
    let params = m["params"] as? [String: Any] ?? [:]
    switch method {
    case "initialize":
        let known = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"], want = params["protocolVersion"] as? String ?? ""
        reply(id, ["result": ["protocolVersion": known.contains(want) ? want : "2025-06-18", "capabilities": ["tools": [String: Any]()], "serverInfo": ["name": "grok-fleet", "title": "Grok Fleet", "version": "1.0.0"], "instructions": sheet["instructions"] ?? ""]])
    case "ping": reply(id, ["result": [String: Any]()])
    case "tools/list": reply(id, ["result": ["tools": tools]])
    case "tools/call":
        guard let name = params["name"] as? String, tools.contains(where: { $0["name"] as? String == name }) else { reply(id, ["error": ["code": -32602, "message": "Unknown tool"]]); continue }
        let args = params["arguments"] ?? [String: Any]()
        DispatchQueue.global().async(group: going) { reply(id, ["result": ask(name, args)]) }
    default: reply(id, ["error": ["code": -32601, "message": "Method not found"]])
    }
}
_ = going.wait(timeout: .now() + 2)
