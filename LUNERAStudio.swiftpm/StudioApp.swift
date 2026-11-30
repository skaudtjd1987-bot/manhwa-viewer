import SwiftUI
import WebKit
import Vision
import Translation
import UniformTypeIdentifiers
import AVKit
import CryptoKit

struct TextRegion: Codable, Sendable {
    let x: Double, y: Double, w: Double, h: Double
    let text: String
    let kind: String
    let confidence: Double
}
enum CoreFailure: LocalizedError {
    case message(String)
    var errorDescription: String? { if case let .message(s) = self { return s }; return nil }
}
enum NativeOCR {
    static func read(_ data: Data, language: String) throws -> [TextRegion] {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = false
        let wanted: [String:String] = ["ja":"ja-JP","ko":"ko-KR","en":"en-US","zh":"zh-Hans","es":"es-ES"]
        let lang = wanted[language] ?? "ja-JP"
        let supported = try req.supportedRecognitionLanguages()
        guard supported.contains(lang) else { throw CoreFailure.message("지원하지 않는 OCR 언어: " + lang) }
        req.recognitionLanguages = [lang]
        req.minimumTextHeight = 0.006
        try VNImageRequestHandler(data: data, options: [:]).perform([req])
        return (req.results ?? []).compactMap { obs in
            guard let best = obs.topCandidates(1).first, best.confidence >= 0.25 else { return nil }
            let b = obs.boundingBox
            let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty, b.width > 0, b.height > 0, b.width * b.height <= 0.12,
                  b.width <= 0.85, b.height <= 0.38 else { return nil }
            let large = b.width > 0.42 || b.height > 0.25 || b.height > 0.055
            return TextRegion(x: max(0,b.minX), y: max(0,1-b.maxY), w: b.width, h: b.height, text: text, kind: large ? "display" : "dialogue", confidence: Double(best.confidence)*100)
        }
    }
}
@MainActor final class NativeBridge: NSObject, ObservableObject, WKScriptMessageHandlerWithReply {
    @Published var configuration: TranslationSession.Configuration?
    @Published var state = "대기"
    private var pending: (texts:[String], prepare:Bool, src:String, reply:(Any?,String?)->Void)?
    private var running = false
    let root: URL
    init(root: URL) { self.root = root }
    private func recordURL(_ key:String) throws -> URL {
        guard !key.isEmpty, key.utf8.count <= 8192 else { throw CoreFailure.message("저장 키 오류") }
        let dir = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("LuneraTranslation",isDirectory:true)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        let hash = SHA256.hash(data:Data(key.utf8)).map { String(format:"%02x",$0) }.joined()
        return dir.appendingPathComponent(hash+".json")
    }
    private func language(_ src:String) -> Locale.Language { Locale.Language(identifier:src == "zh" ? "zh-Hans" : src) }
    private func availability(_ src:String) async -> String {
        let status = await LanguageAvailability().status(from:language(src),to:language("ko"))
        switch status {
        case .installed: return "installed"
        case .supported: return "supported"
        case .unsupported: return "unsupported"
        @unknown default: return "unknown"
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "lunera", message.frameInfo.request.url?.host == "app",
              let body = message.body as? [String:Any], let op = body["op"] as? String else { replyHandler(nil,"허용되지 않은 요청"); return }
        switch op {
        case "languageStatus":
            let src = body["src"] as? String ?? "ja"
            guard ["ja","en","zh","es"].contains(src) else { replyHandler(nil,"지원하지 않는 언어"); return }
            Task { replyHandler(["status":await availability(src)],nil) }
        case "recordGet":
            do {
                guard let key = body["key"] as? String else { throw CoreFailure.message("저장 키 누락") }
                let file = try recordURL(key)
                if !FileManager.default.fileExists(atPath:file.path) { replyHandler(NSNull(),nil); return }
                let data = try Data(contentsOf:file)
                guard let record = try JSONSerialization.jsonObject(with:data) as? [String:Any], record["key"] as? String == key else { throw CoreFailure.message("번역 기록 검증 실패") }
                replyHandler(record,nil)
            } catch { replyHandler(nil,error.localizedDescription) }
        case "recordPut":
            do {
                guard let record = body["record"] as? [String:Any], let key = record["key"] as? String else { throw CoreFailure.message("저장 기록 형식 오류") }
                let data = try JSONSerialization.data(withJSONObject:record)
                guard data.count <= 4_000_000 else { throw CoreFailure.message("번역 기록 크기 제한") }
                try data.write(to:recordURL(key),options:.atomic)
                replyHandler(["ok":true],nil)
            } catch { replyHandler(nil,error.localizedDescription) }
        case "catalog", "bundledMusic":
            do {
                let data = try Data(contentsOf:root.appendingPathComponent("lunera-catalog.json"))
                let json = try JSONSerialization.jsonObject(with:data)
                if op == "catalog" { replyHandler(json,nil); return }
                let rows = (json as? [String:Any])?["builtin"] as? [[String:Any]] ?? []
                let ids = rows.compactMap { row -> String? in
                    guard let id = row["id"] as? String, let path = row["src"] as? String, !path.contains(".."),
                          FileManager.default.fileExists(atPath:root.appendingPathComponent(path).path) else { return nil }
                    return id
                }
                replyHandler(["ids":ids],nil)
            } catch { replyHandler(nil,error.localizedDescription) }
        case "ocr":
            guard let encoded = body["image"] as? String, encoded.count <= 30_000_000,
                  let bytes = Data(base64Encoded:encoded) else { replyHandler(nil,"이미지 크기 또는 형식 오류"); return }
            let src = body["src"] as? String ?? "ja"
            state = "Vision OCR"
            Task {
                do {
                    let regions = try await Task.detached(priority:.userInitiated) { try NativeOCR.read(bytes,language:src) }.value
                    let payload = try JSONSerialization.jsonObject(with:JSONEncoder().encode(regions))
                    state = "OCR 완료"; replyHandler(["bubbles":payload],nil)
                } catch { state = "OCR 실패"; replyHandler(nil,error.localizedDescription) }
            }
        case "prepare", "translate":
            let src = body["src"] as? String ?? "ja"
            guard ["ja","en","zh","es"].contains(src), pending == nil, !running else { replyHandler(nil,"지원하지 않는 언어 또는 번역 진행 중"); return }
            let texts = body["texts"] as? [String] ?? []
            guard texts.count <= 100, texts.reduce(0,{$0+$1.count}) <= 24000 else { replyHandler(nil,"문장 수 제한"); return }
            pending = (texts,op == "prepare",src,replyHandler)
            let source = Locale.Language(identifier:src == "zh" ? "zh-Hans" : src), target = Locale.Language(identifier:"ko")
            if configuration?.source == source && configuration?.target == target { configuration?.invalidate() }
            else { configuration = .init(source:source,target:target) }
            state = "네이티브 번역 준비"
        default: replyHandler(nil,"지원하지 않는 기능")
        }
    }
    func run(_ session: TranslationSession) async {
        guard let job = pending, !running else { return }
        running = true
        defer { pending = nil; running = false }
        do {
            if job.prepare {
                guard await availability(job.src) != "unsupported" else { throw CoreFailure.message("지원하지 않는 번역 언어") }
                try await session.prepareTranslation()
                guard await availability(job.src) == "installed" else { throw CoreFailure.message("언어 파일 설치 미확인") }
                state = "언어 준비 완료"; job.reply(["ok":true],nil); return
            }
            guard await availability(job.src) == "installed" else { throw CoreFailure.message("오프라인 언어 파일 미설치 · 먼저 모델 준비를 실행하세요") }
            var texts:[String] = []
            for text in job.texts {
                try Task.checkCancellation()
                let result = try await session.translate(text)
                texts.append(result.targetText)
            }
            state = "번역 완료"; job.reply(["texts":texts],nil)
        } catch { state = "번역 실패"; job.reply(nil,error.localizedDescription) }
    }
}

// Local, read-only bundle server. Byte ranges allow local AV media seeking.
final class ViewerAssets: NSObject, WKURLSchemeHandler {
    let root: URL
    init(root: URL) { self.root = root.standardizedFileURL }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "app" else { task.didFailWithError(CoreFailure.message("잘못된 주소")); return }
        let path = url.path == "/" ? "index.html" : String(url.path.dropFirst())
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path+"/") else { task.didFailWithError(CoreFailure.message("허용되지 않은 경로")); return }
        do {
            let attrs = try FileManager.default.attributesOfItem(atPath:file.path)
            let total = (attrs[.size] as? NSNumber)?.int64Value ?? 0
            var start:Int64 = 0, end = max(0,total-1), status = 200
            if let range = task.request.value(forHTTPHeaderField:"Range"), range.hasPrefix("bytes="), !range.contains(",") {
                let s = String(range.dropFirst(6)).split(separator:"-",omittingEmptySubsequences:false)
                if s.count == 2 {
                    if let lower = Int64(s[0]) { start = lower; if let upper = Int64(s[1]) { end = min(end,upper) } }
                    else if let suffix = Int64(s[1]), suffix > 0 { start = max(0,total-suffix) }
                    status = 206
                }
            }
            guard total > 0, start >= 0, end >= start, end < total else {
                let r = HTTPURLResponse(url:url,statusCode:416,httpVersion:"HTTP/1.1",headerFields:["Content-Range":"bytes */\(total)"])!
                task.didReceive(r);task.didFinish();return
            }
            let ext = file.pathExtension.lowercased()
            let mime = ["html":"text/html","js":"text/javascript","json":"application/json","wasm":"application/wasm","woff2":"font/woff2","mp3":"audio/mpeg","jpg":"image/jpeg","png":"image/png"][ext] ?? "application/octet-stream"
            let length = end-start+1
            var headers = ["Content-Type":mime,"Content-Length":String(length),"Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"]
            if status == 206 { headers["Content-Range"] = "bytes \(start)-\(end)/\(total)" }
            let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:"HTTP/1.1",headerFields:headers)!
            let handle = try FileHandle(forReadingFrom:file);defer{try? handle.close()}
            try handle.seek(toOffset:UInt64(start))
            task.didReceive(response)
            var remaining = length
            while remaining > 0 {
                guard let bytes = try handle.read(upToCount:Int(min(remaining,512*1024))), !bytes.isEmpty else { throw CoreFailure.message("파일 읽기 중단") }
                task.didReceive(bytes);remaining -= Int64(bytes.count)
            }
            task.didFinish()
        } catch { task.didFailWithError(error) }
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
struct LegacyViewer: UIViewRepresentable {
    let bridge: NativeBridge
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.setURLSchemeHandler(ViewerAssets(root:bridge.root),forURLScheme:"lunera")
        config.userContentController.addScriptMessageHandler(bridge,contentWorld:.page,name:"lunera")
        let web = WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate = context.coordinator
        web.load(URLRequest(url:URL(string:"lunera://app/index.html")!))
        return web
    }
    func updateUIView(_ webView: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }
    final class Coordinator: NSObject, WKNavigationDelegate {
        func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
            if action.targetFrame?.isMainFrame == true, action.request.url?.scheme != "lunera" { decisionHandler(.cancel) }
            else { decisionHandler(.allow) }
        }
    }
}
@main struct StudioApp: App {
    var body: some Scene { WindowGroup { StudioRoot() } }
}
struct StudioRoot: View {
    @StateObject private var bridge = NativeBridge(root:Bundle.module.url(forResource:"Viewer",withExtension:nil)!)
    @StateObject private var vault = StreamVault()
    @State private var tab = 0
    var body: some View {
        VStack(spacing:0) {
            HStack(spacing:16) {
                Label("LUNERA STUDIO",systemImage:"moon.stars.fill").font(.headline).foregroundStyle(.cyan)
                Spacer()
                Picker("모드",selection:$tab){Text("멀티플레이어").tag(0);Text("스트리밍 보관함").tag(1)}.pickerStyle(.segmented).frame(maxWidth:420)
                Spacer()
                Text(bridge.state).font(.caption).foregroundStyle(.secondary)
            }.padding(12).background(.ultraThinMaterial)
            ZStack {
                LegacyViewer(bridge:bridge).opacity(tab == 0 ? 1 : 0).allowsHitTesting(tab == 0)
                if tab == 1 { StreamVaultView(vault:vault) }
            }
        }.preferredColorScheme(.dark)
        .translationTask(bridge.configuration) { session in await bridge.run(session) }
    }
}
