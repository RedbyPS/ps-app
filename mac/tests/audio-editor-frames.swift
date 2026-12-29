import AppKit
import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
// The audio editor's real views (Sources/AudioEditorPanel.swift, lifted word for word by the .sh) drawn offscreen in each state.
setvbuf(stdout, nil, _IOLBF, 0)
let out = URL(fileURLWithPath: CommandLine.arguments[1]); try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let tmp = URL(fileURLWithPath: CommandLine.arguments[2])

// a 40 second synthetic "speech" take: phrases and pauses (fixed seed), mono, AAC, written like Master writes audio
func makeTake() -> URL {
  let url = tmp.appendingPathComponent("2026-12-15 Design review.m4a")
  let w = try! AVAssetWriter(outputURL: url, fileType: .mp4)
  let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64_000])
  i.expectsMediaDataInRealTime = false; w.add(i); w.startWriting(); w.startSession(atSourceTime: .zero)
  var seed: UInt64 = 7; func r() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 33) / Double(1 << 31) }
  var asbd = AudioStreamBasicDescription(mSampleRate: 48_000, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
                                         mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
  var fmt: CMAudioFormatDescription?; CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &fmt)
  var talk = 0.0, f: Int64 = 0
  while f < 40 * 48_000 {
    if f % 24_000 == 0 { talk = r() < 0.78 ? 0.25 + r() * 0.5 : 0.01 }
    var buf = [Float](repeating: 0, count: 4800)
    for k in 0..<4800 { let t = Double(f + Int64(k)) / 48_000; buf[k] = Float(talk * (0.6 + 0.4 * sin(t * 7)) * sin(2 * .pi * 180 * t) * (0.7 + 0.3 * r())) }
    var bb: CMBlockBuffer?; CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: 19_200, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: 19_200, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &bb)
    buf.withUnsafeBytes { _ = CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: bb!, offsetIntoDestination: 0, dataLength: 19_200) }
    var sb: CMSampleBuffer?; CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: bb!, formatDescription: fmt!, sampleCount: 4800, presentationTimeStamp: CMTime(value: f, timescale: 48_000), packetDescriptions: nil, sampleBufferOut: &sb)
    while !i.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.001) }
    i.append(sb!); f += 4800
  }
  i.markAsFinished(); let s = DispatchSemaphore(value: 0); w.finishWriting { s.signal() }; s.wait()
  return url
}

@MainActor func shot(_ m: AEEditorModel, _ name: String) {
  let v = AEEditorView(model: m, onClose: {}, window: { nil }).environment(\.colorScheme, .dark)
  let size = CGSize(width: 920, height: 470)
  let host = NSHostingView(rootView: ZStack { Color(red: 0.1, green: 0.11, blue: 0.16); v.frame(width: size.width, height: size.height) })
  host.frame = NSRect(origin: .zero, size: size)
  host.layoutSubtreeIfNeeded()
  let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds)!
  host.cacheDisplay(in: host.bounds, to: rep)
  try! rep.representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(name + ".png"))
  print("frame \(name)")
}

let url = makeTake()
let info = AEMedia.info(url)!
MainActor.assumeIsolated {
  let m = AEEditorModel(url: url, info: info, meeting: "Design review")
  shot(m, "01-reading")
  m.load()
  let until = Date().addingTimeInterval(20)
  while m.peaks == nil && Date() < until { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
  shot(m, "02-loaded")
  m.edit { $0.setTrimStart(1.5); $0.setTrimEnd(37) }; shot(m, "03-trimmed")
  m.m.select(12, 17); m.m.setHead(12); shot(m, "04-selection")
  m.edit { $0.removeSelection() }; m.m.select(24, 27); m.edit { $0.removeSelection() }; m.m.setHead(18); shot(m, "05-two-cuts")
  m.m.zoom(by: 4, around: 17); m.m.select(19, 20.5); shot(m, "06-zoomed")
  m.m.showAll(); m.m.selection = nil; m.edit { $0.setGain(9) }; shot(m, "07-louder")
  m.frameSaving(.saving(0.62)); shot(m, "08-saving")
  m.frameSaving(.saved(url.deletingLastPathComponent().appendingPathComponent("2026-12-15 Design review edited.m4a"))); shot(m, "09-saved")
  m.frameSaving(.failed(.noSpace)); shot(m, "10-no-space")
  m.frameSaving(.failed(.original)); shot(m, "11-original-refused")
  m.frameSaving(.idle); m.askClose = true; shot(m, "12-close-ask")
  let bad = AEEditorModel(url: url, info: nil, meeting: "Design review"); shot(bad, "13-unreadable")
  m.shutDown()
}
