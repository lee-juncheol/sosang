import SwiftUI

@main
struct LumixProbeApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct ContentView: View {
    @StateObject private var cam = PTPCamera()

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                HStack {
                    Button("연결") { run { try await cam.connect() } }
                    Button("목록 읽기") { run { try await listLuts() } }
                    Button("설정 읽기") { run { try await readSettings() } }
                }
                .buttonStyle(.borderedProminent)
                .disabled(cam.busy)
                Text("쓰기 (Rust, 데스크톱과 같은 검사)").font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button("Rust 목록") { run { try await rust("Rust 목록") { lumix_list() } } }
                    Button("14번에 넣기") { run { try await registerTest() } }
                    Button("되돌리기") { run { try await restoreFirst() } }
                }
                .buttonStyle(.bordered)
                .disabled(cam.busy)
                ScrollView {
                    Text(cam.log.joined(separator: "\n"))
                        .font(.system(.footnote, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            }
            .padding()
            .navigationTitle("LUMIX PTP 시험")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func run(_ f: @escaping () async throws -> Void) {
        cam.busy = true
        Task {
            do { try await f() } catch { cam.say("오류: \(error.localizedDescription)") }
            cam.busy = false
        }
    }

    private var backupDir: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("camera-backups")
    }

    /// Run one blocking call into crates/lumix-mobile off the main thread and log its reply.
    private func rust(_ label: String, _ call: @escaping @Sendable () -> UnsafeMutablePointer<CChar>?) async throws {
        try await cam.authorize()
        await cam.closeSession()
        cam.say("\(label) 시작")
        let t = Date()
        let text: String = await Task.detached {
            guard let p = call() else { return "ERR\nnull" }
            defer { lumix_free(p) }
            return String(cString: p)
        }.value
        cam.say(String(format: "%@ (%.1fs)\n%@", label, Date().timeIntervalSince(t), text))
    }

    /// The bundled test LUT (0342STD.cube, #LUMIXPHOTOSTYLE STD) into entry 14 as "0342STD".
    private func registerTest() async throws {
        guard let url = Bundle.main.url(forResource: "TestLUT", withExtension: "cube") else {
            cam.say("TestLUT.cube가 앱에 없습니다")
            return
        }
        let cube = try Data(contentsOf: url)
        let dir = backupDir.path
        try await rust("14번에 넣기") {
            cube.withUnsafeBytes { raw in
                lumix_register_cube(raw.bindMemory(to: UInt8.self).baseAddress, cube.count, 14, "0342STD", dir)
            }
        }
    }

    /// Write back the oldest backup in Documents/camera-backups (the state before the first write).
    private func restoreFirst() async throws {
        let files = (try? FileManager.default.contentsOfDirectory(atPath: backupDir.path)) ?? []
        guard let first = files.filter({ $0.hasSuffix(".bin") }).sorted().first else {
            cam.say("백업이 없습니다")
            return
        }
        let file = backupDir.appendingPathComponent(first).path
        let dir = backupDir.path
        try await rust("되돌리기 \(first)") { lumix_restore(file, dir) }
    }

    /// GetDeviceInfo, then LUMIX Lab's GetLutInfo (0x9414 / 0x53000011).
    private func listLuts() async throws {
        let (c0, info) = try await cam.transaction(0x1001)
        cam.say(String(format: "GetDeviceInfo → 0x%04X, %d bytes", c0, info.count))
        let t = Date()
        let (code, d) = try await cam.transaction(0x9414, [0x5300_0011])
        cam.say(String(format: "GetLutInfo → 0x%04X, %d bytes, %.2fs", code, d.count, Date().timeIntervalSince(t)))
        guard code == 0x2001, d.count >= 9 else { return }
        let size = Int(d.u32(4))
        let rec = (size - 1) % 41 == 0 ? (size - 1) / 41 : 272
        for n in 0..<(d.count - 9) / rec {
            let o = 9 + n * rec
            let nameBytes = d[(d.startIndex + o + 2)..<(d.startIndex + o + 258)].prefix { $0 != 0 }
            guard !nameBytes.isEmpty else { continue }
            let name = String(decoding: nameBytes, as: UTF8.self)
            cam.say(String(format: "  %2d [%d] %@", n, d.u16(o + 258), name))
        }
    }

    /// The settings file the desktop app edits (0x9421 / 0x080000A2, about 9 MB). Saved to
    /// Documents so it can be copied back to the Mac and compared.
    private func readSettings() async throws {
        let t = Date()
        let (code, d) = try await cam.transaction(0x9421, [0x0800_00A2], timeout: 120)
        cam.say(String(format: "설정 읽기 → 0x%04X, %d bytes, %.1fs", code, d.count, Date().timeIntervalSince(t)))
        guard code == 0x2001, d.count > 0x30 else { return }
        let header = d.u32(0)
        let lengthOK = Int(d.u32(4)) == d.count - 8 && Int(d.u32(8)) == d.count - 12
        let model = String(decoding: d[(d.startIndex + 0x1E)..<(d.startIndex + 0x26)].prefix { $0 != 0 }, as: UTF8.self)
        let sum = d.dropFirst(0x0C).reduce(0) { ($0 + Int($1)) & 0xFF }
        cam.say(String(format: "헤더 0x%08X, 길이 %@, 기종 %@, 체크섬 %@", header, lengthOK ? "맞음" : "틀림", model, sum == 0 ? "맞음" : "틀림"))
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("settings.bin")
        try d.write(to: url)
        cam.say("저장: Documents/settings.bin")
    }
}
