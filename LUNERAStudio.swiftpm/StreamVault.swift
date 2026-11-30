import SwiftUI
import AVKit
import AVFoundation
import UniformTypeIdentifiers

struct SavedMedia: Codable, Identifiable {
    let id: UUID
    let title: String
    let location: String
    let hls: Bool
    var url: URL {
        if hls { return URL(fileURLWithPath:NSHomeDirectory()).appendingPathComponent(location) }
        return StreamVault.directory.appendingPathComponent(location)
    }
}
final class HLSDelegate: NSObject, AVAssetDownloadDelegate {
    var completion: ((String,URL)->Void)?
    var progress: ((Double)->Void)?
    var failure: ((String)->Void)?
    func urlSession(_ session:URLSession,assetDownloadTask:AVAssetDownloadTask,didFinishDownloadingTo location:URL) {
        completion?(assetDownloadTask.taskDescription ?? "HLS",location)
    }
    func urlSession(_ session:URLSession,assetDownloadTask:AVAssetDownloadTask,didLoad timeRange:CMTimeRange,totalTimeRangesLoaded loadedTimeRanges:[NSValue],timeRangeExpectedToLoad:CMTimeRange) {
        let total=CMTimeGetSeconds(timeRangeExpectedToLoad.duration)
        guard total.isFinite,total>0 else{return}
        let seconds=loadedTimeRanges.reduce(0.0){$0+CMTimeGetSeconds($1.timeRangeValue.duration)}
        progress?(max(0,min(1,seconds/total)))
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,didCompleteWithError error:Error?) {
        if let error { failure?(error.localizedDescription) }
    }
}
@MainActor final class StreamVault: ObservableObject {
    nonisolated static var directory: URL { FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("LuneraVault",isDirectory:true) }
    @Published var items:[SavedMedia]=[]
    @Published var status="대기"
    @Published var progress:Double?=nil
    @Published var busy=false
    let player=AVPlayer()
    @Published private(set) var activeID:UUID?
    @Published private(set) var speed:Float=1
    @Published private(set) var skipInterval:Double=15
    private var positionObserver:Any?
    private func positionKey(_ id:UUID)->String {"lunera.vault.position."+id.uuidString}
    private func checkpoint(){
        guard let id=activeID,let item=player.currentItem,item.status == .readyToPlay else{return}
        let t=CMTimeGetSeconds(player.currentTime()),d=CMTimeGetSeconds(item.duration)
        guard t.isFinite,d.isFinite,d>0 else{return}
        if t>=d-1.5 {UserDefaults.standard.removeObject(forKey:positionKey(id))}
        else if t>=0 {UserDefaults.standard.set(t,forKey:positionKey(id))}
    }
    func setSkip(_ seconds:Double){if [5.0,15.0,30.0].contains(seconds){skipInterval=seconds}}
    func skip(_ direction:Double){
        guard let item=player.currentItem,item.status == .readyToPlay else{return}
        let now=CMTimeGetSeconds(player.currentTime()),duration=CMTimeGetSeconds(item.duration)
        guard now.isFinite,duration.isFinite,duration>0 else{return}
        player.seek(to:CMTime(seconds:max(0,min(duration,now+direction*skipInterval)),preferredTimescale:600))
    }
    func cycleSpeed(){
        let speeds:[Float]=[0.5,0.75,1,1.25,1.5,2]
        let index=speeds.firstIndex(of:speed) ?? 2
        speed=speeds[(index+1)%speeds.count]
        if player.rate != 0 {player.rate=speed}
    }
    func adjacent(_ offset:Int)->SavedMedia?{
        guard let id=activeID,let index=items.firstIndex(where:{$0.id==id}) else{return nil}
        let next=index+offset
        return items.indices.contains(next) ? items[next] : nil
    }
    func move(_ offset:Int){if let item=adjacent(offset){playSaved(item)}}
    private let delegate=HLSDelegate()
    private var hlsSession:AVAssetDownloadURLSession?
    private var hlsTask:AVAssetDownloadTask?
    private var directTask:Task<Void,Never>?
    init(){
        try? FileManager.default.createDirectory(at:Self.directory,withIntermediateDirectories:true)
        if let bytes=try? Data(contentsOf:Self.directory.appendingPathComponent("library.json")),let old=try? JSONDecoder().decode([SavedMedia].self,from:bytes){items=old}
        positionObserver=player.addPeriodicTimeObserver(forInterval:CMTime(seconds:5,preferredTimescale:600),queue:.main){[weak self] _ in
            Task{@MainActor in self?.checkpoint()}
        }
        delegate.completion={ [weak self] title,url in Task{@MainActor in self?.finishHLS(title,url)} }
        delegate.progress={ [weak self] p in Task{@MainActor in self?.progress=p} }
        delegate.failure={ [weak self] error in Task{@MainActor in self?.status="HLS 실패: "+error;self?.busy=false;self?.progress=nil;self?.hlsTask=nil} }
    }
    deinit {if let token=positionObserver{player.removeTimeObserver(token)}}
    private func persist() throws {try JSONEncoder().encode(items).write(to:Self.directory.appendingPathComponent("library.json"),options:.atomic)}
    func validURL(_ input:String)->URL? {
        guard let u=URL(string:input.trimmingCharacters(in:.whitespacesAndNewlines)),u.scheme?.lowercased()=="https",u.host != nil else{return nil};return u
    }
    func play(_ url:URL){
        checkpoint();activeID=nil
        player.replaceCurrentItem(with:AVPlayerItem(url:url));player.playImmediately(atRate:speed)
        status="재생 요청: "+url.lastPathComponent
    }
    func save(_ url:URL,allowed:Bool){
        guard allowed,!busy else{return}
        if url.pathExtension.lowercased()=="m3u8"{saveHLS(url);return}
        let extensions=Set(["mp4","m4v","mov","mp3","m4a","aac","wav","flac","aiff"])
        let ext=url.pathExtension.lowercased()
        guard extensions.contains(ext) else{status="직접 미디어 파일 주소(MP4/MP3 등) 또는 M3U8이 필요합니다.";return}
        busy=true;progress=nil;status="직접 미디어 파일 다운로드 중"
        directTask=Task {
            defer{busy=false;directTask=nil}
            do{
                let (temporary,response)=try await URLSession.shared.download(from:url)
                try Task.checkCancellation()
                guard let http=response as? HTTPURLResponse,http.statusCode==200 else{throw CoreFailure.message("전체 파일 다운로드 실패")}
                let mime=(response.mimeType ?? "").lowercased()
                guard mime.hasPrefix("audio/")||mime.hasPrefix("video/")||mime=="application/octet-stream" else{throw CoreFailure.message("미디어 파일이 아닙니다: "+mime)}
                let id=UUID(),name=id.uuidString+"."+ext,target=Self.directory.appendingPathComponent(name)
                try FileManager.default.moveItem(at:temporary,to:target)
                items.insert(.init(id:id,title:url.lastPathComponent,location:name,hls:false),at:0)
                do{try persist()}catch{items.removeFirst();try? FileManager.default.removeItem(at:target);throw error}
                status="오프라인 저장 완료"
            }catch{status="저장 실패: "+error.localizedDescription}
        }
    }
    private func session()->AVAssetDownloadURLSession {
        if let s=hlsSession{return s}
        let config=URLSessionConfiguration.background(withIdentifier:"com.theclownart.lunera.studio.hls")
        config.isDiscretionary=false
        let s=AVAssetDownloadURLSession(configuration:config,assetDownloadDelegate:delegate,delegateQueue:OperationQueue.main)
        hlsSession=s;return s
    }
    private func saveHLS(_ url:URL){
        let asset=AVURLAsset(url:url)
        let title=url.deletingPathExtension().lastPathComponent
        guard let task=session().makeAssetDownloadTask(asset:asset,assetTitle:title,assetArtworkData:nil,options:nil) else{status="HLS 저장 작업 생성 실패";return}
        task.taskDescription=title;hlsTask=task;busy=true;progress=0;status="HLS 저장 중 · 저장 가능한 VOD만 지원";task.resume()
    }
    private func finishHLS(_ title:String,_ url:URL){
        let home=NSHomeDirectory()+"/"
        guard url.path.hasPrefix(home) else{status="HLS 저장 경로 확인 필요";busy=false;return}
        items.insert(.init(id:UUID(),title:title,location:String(url.path.dropFirst(home.count)),hls:true),at:0)
        do{try persist();status="HLS 저장 기록 완료 · 오프라인 재생 검증 필요"}catch{status="HLS 목록 기록 실패: "+error.localizedDescription}
        busy=false;progress=nil;hlsTask=nil
    }
    func cancel(){directTask?.cancel();hlsTask?.cancel()}
    func importFile(_ url:URL){
        let scoped=url.startAccessingSecurityScopedResource();defer{if scoped{url.stopAccessingSecurityScopedResource()}}
        do{let id=UUID(),name=id.uuidString+"."+url.pathExtension
            let target=Self.directory.appendingPathComponent(name)
            try FileManager.default.copyItem(at:url,to:target)
            items.insert(.init(id:id,title:url.lastPathComponent,location:name,hls:false),at:0)
            do{try persist()}catch{items.removeFirst();try? FileManager.default.removeItem(at:target);throw error}
            status="내 파일 저장 완료"
        }catch{status=error.localizedDescription}
    }
    func playSaved(_ item:SavedMedia){
        guard FileManager.default.fileExists(atPath:item.url.path) else{status="저장 파일을 찾을 수 없습니다";return}
        checkpoint()
        activeID=item.id
        let media=AVPlayerItem(url:item.url)
        player.replaceCurrentItem(with:media)
        let resume=UserDefaults.standard.double(forKey:positionKey(item.id))
        if resume>1,resume.isFinite {player.seek(to:CMTime(seconds:resume,preferredTimescale:600))}
        player.playImmediately(atRate:speed)
        status="재생 요청: "+item.title
    }
}
struct StreamVaultView:View {
    @ObservedObject var vault:StreamVault
    @State private var address=""
    @State private var allowed=false
    @State private var importer=false
    var body:some View {
        VStack(alignment:.leading,spacing:14){
            HStack{Label("STREAM VAULT",systemImage:"archivebox.fill").font(.title2.bold()).foregroundStyle(.cyan);Spacer();Button("파일 가져오기",systemImage:"folder.badge.plus"){importer=true}}
            TextField("HTTPS 직접 미디어 또는 M3U8 주소",text:$address).textFieldStyle(.roundedBorder).textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
            Toggle("본인 소유 또는 다운로드가 허용된 콘텐츠",isOn:$allowed).font(.footnote)
            HStack{
                Button("스트리밍 재생",systemImage:"play.fill"){if let u=vault.validURL(address){vault.play(u)}}.buttonStyle(.bordered)
                Button("오프라인 저장",systemImage:"arrow.down.to.line"){if let u=vault.validURL(address){vault.save(u,allowed:allowed)}}.buttonStyle(.borderedProminent).disabled(!allowed||vault.busy||vault.validURL(address)==nil)
                if vault.busy{Button("취소",role:.cancel){vault.cancel()}}
            }
            if let p=vault.progress{ProgressView(value:p)}else if vault.busy{ProgressView()}
            Text(vault.status).font(.caption).foregroundStyle(.secondary)
            VideoPlayer(player:vault.player).frame(minHeight:180,maxHeight:360).clipShape(RoundedRectangle(cornerRadius:16))
            HStack(spacing:14){
                Button{vault.move(-1)}label:{Image(systemName:"backward.end.fill")}.disabled(vault.adjacent(-1)==nil).accessibilityLabel("이전 파일")
                Button{vault.skip(-1)}label:{Label("-"+String(Int(vault.skipInterval))+"초",systemImage:"gobackward")}.accessibilityLabel("뒤로 건너뛰기")
                Button{vault.skip(1)}label:{Label("+"+String(Int(vault.skipInterval))+"초",systemImage:"goforward")}.accessibilityLabel("앞으로 건너뛰기")
                Button{vault.move(1)}label:{Image(systemName:"forward.end.fill")}.disabled(vault.adjacent(1)==nil).accessibilityLabel("다음 파일")
                Spacer()
                Menu(String(format:"%.2g×",Double(vault.speed))){Button("배속 변경"){vault.cycleSpeed()};ForEach([5,15,30],id:\.self){seconds in Button("건너뛰기 "+String(seconds)+"초"){vault.setSkip(Double(seconds))}}}
            }.buttonStyle(.bordered)
            Text("오프라인 보관함 · \(vault.items.count)개").font(.headline)
            List(vault.items){item in Button{vault.playSaved(item)}label:{HStack{Image(systemName:item.hls ? "film.stack":"play.circle");Text(item.title);Spacer();Image(systemName:vault.activeID == item.id ? "waveform" : "internaldrive")}}}
            Text("DRM 우회·로그인 세션 추출은 지원하지 않습니다. HLS는 저장 가능한 VOD만 대상으로 합니다.").font(.caption2).foregroundStyle(.secondary)
        }.padding().background(Color(red:0.035,green:0.05,blue:0.10))
        .fileImporter(isPresented:$importer,allowedContentTypes:[.movie,.audio],allowsMultipleSelection:true){result in
            if case let .success(urls)=result{for url in urls{vault.importFile(url)}}
        }
    }
}
