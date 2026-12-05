// Read-only PTP probe for a LUMIX camera on iPhone, through ImageCaptureCore.
// Same transport as crates/lumix-ptp/src/mac.rs: requestSendPTPCommand:outData:completion:.

import Foundation
import ImageCaptureCore

enum ProbeError: LocalizedError {
    case notAuthorized(String)
    case noCamera
    case session(String)
    case transport(String)
    case timeout(String)

    var errorDescription: String? {
        switch self {
        case .notAuthorized(let s): return "권한 없음: \(s)"
        case .noCamera: return "카메라를 찾지 못했습니다"
        case .session(let s): return "세션 오류: \(s)"
        case .transport(let s): return "전송 오류: \(s)"
        case .timeout(let s): return "시간 초과: \(s)"
        }
    }
}

@MainActor
final class PTPCamera: NSObject, ObservableObject {
    @Published var log: [String] = []
    @Published var busy = false

    private let browser = ICDeviceBrowser()
    private var cameras: [ICCameraDevice] = []
    private var camera: ICCameraDevice?
    private var openWaiter: CheckedContinuation<Void, Error>?
    private var cameraWaiter: CheckedContinuation<ICCameraDevice, Error>?
    private var transactionID: UInt32 = 1

    override init() {
        super.init()
        browser.delegate = self
        browser.browsedDeviceTypeMask = ICDeviceTypeMask(rawValue: ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue)!
    }

    func say(_ s: String) {
        log.append(s)
        print(s)
    }

    // MARK: authorization + session

    func authorize() async throws {
        let control = await withCheckedContinuation { c in browser.requestControlAuthorization { c.resume(returning: $0) } }
        say("control 권한: \(control.rawValue)")
        guard control == .authorized else { throw ProbeError.notAuthorized(control.rawValue) }
    }

    /// Close this side's session so the Rust library can open its own.
    func closeSession() async {
        guard let cam = camera, cam.hasOpenSession else { return }
        _ = try? await cam.requestCloseSession()
        for _ in 0..<50 where cam.hasOpenSession {
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        say("Swift 세션 닫음")
    }

    func connect() async throws {
        try await authorize()
        if !browser.isBrowsing { browser.start() }
        let cam = try await waitForCamera(seconds: 10)
        say("카메라: \(cam.name ?? "?") / PTP 명령 가능: \(cam.capabilities.contains(ICDeviceCapability.cameraDeviceCanAcceptPTPCommands.rawValue))")
        camera = cam
        cam.delegate = self
        if !cam.hasOpenSession {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                openWaiter = c
                cam.requestOpenSession()
            }
        }
        say("세션 열림")
    }

    private func waitForCamera(seconds: Double) async throws -> ICCameraDevice {
        if let c = cameras.first { return c }
        return try await withCheckedThrowingContinuation { c in
            cameraWaiter = c
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
                if let w = self.cameraWaiter { self.cameraWaiter = nil; w.resume(throwing: ProbeError.noCamera) }
            }
        }
    }

    // MARK: PTP

    /// One transaction: returns (response code, data-in).
    func transaction(_ op: UInt16, _ params: [UInt32] = [], out: Data? = nil, timeout: Double = 30) async throws -> (UInt16, Data) {
        guard let cam = camera else { throw ProbeError.noCamera }
        var cmd = Data()
        let tid = transactionID
        transactionID += 1
        cmd.appendLE(UInt32(12 + 4 * params.count))
        cmd.appendLE(UInt16(1))
        cmd.appendLE(op)
        cmd.appendLE(tid)
        for p in params { cmd.appendLE(p) }
        return try await withCheckedThrowingContinuation { c in
            var done = false
            cam.requestSendPTPCommand(cmd, outData: out) { inData, response, error in
                Task { @MainActor in
                    if done { return }
                    done = true
                    if let error { c.resume(throwing: ProbeError.transport(error.localizedDescription)); return }
                    guard response.count >= 8 else { c.resume(throwing: ProbeError.transport("짧은 응답")); return }
                    let code = UInt16(response[response.startIndex + 6]) | UInt16(response[response.startIndex + 7]) << 8
                    c.resume(returning: (code, inData))
                }
            }
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(timeout * 1e9))
                if !done { done = true; c.resume(throwing: ProbeError.timeout(String(format: "0x%04X", op))) }
            }
        }
    }
}

extension PTPCamera: ICDeviceBrowserDelegate {
    nonisolated func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        Task { @MainActor in
            guard let cam = device as? ICCameraDevice else { return }
            self.cameras.append(cam)
            self.say("발견: \(cam.name ?? "?")")
            if let w = self.cameraWaiter { self.cameraWaiter = nil; w.resume(returning: cam) }
        }
    }

    nonisolated func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        Task { @MainActor in
            self.cameras.removeAll { $0 === device }
            if self.camera === device { self.camera = nil }
            self.say("분리됨: \(device.name ?? "?")")
        }
    }
}

extension PTPCamera: ICCameraDeviceDelegate {
    nonisolated func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {
        Task { @MainActor in
            guard let w = self.openWaiter else { return }
            self.openWaiter = nil
            if let error { w.resume(throwing: ProbeError.session(error.localizedDescription)) } else { w.resume() }
        }
    }

    nonisolated func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}
    nonisolated func didRemove(_ device: ICDevice) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: Error?) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: Error?) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    nonisolated func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
    nonisolated func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {}
    nonisolated func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
    nonisolated func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}
}

extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ v: T) {
        Swift.withUnsafeBytes(of: v.littleEndian) { append(contentsOf: $0) }
    }

    func u16(_ o: Int) -> UInt16 { UInt16(self[startIndex + o]) | UInt16(self[startIndex + o + 1]) << 8 }
    func u32(_ o: Int) -> UInt32 { UInt32(u16(o)) | UInt32(u16(o + 2)) << 16 }
}
