import AVFoundation
import ExpoModulesCore
import Foundation

/// Streams mono 16 kHz Int16 PCM from the microphone and plays queued 24 kHz Int16 PCM
/// replies through one AVAudioEngine. The `.voiceChat` audio session mode gives the
/// platform echo cancellation that live conversations rely on.
public final class T3LiveVoiceAudioModule: Module {
  private static let captureSampleRate: Double = 16_000
  private static let playbackSampleRate: Double = 24_000

  private let engine = AVAudioEngine()
  private let playerNode = AVAudioPlayerNode()
  private var engineConfigured = false
  private var sessionActive = false
  private var captureRunning = false
  private var captureMuted = false
  private var converter: AVAudioConverter?
  private var playbackFormat: AVAudioFormat?
  private let stateLock = NSLock()
  private let tapQueue = DispatchQueue(label: "com.t3tools.livevoice.tap")

  public func definition() -> ModuleDefinition {
    Name("T3LiveVoiceAudio")
    Events("onPcm", "onPlaybackError")

    AsyncFunction("startCapture") { () async throws in
      let granted = await Self.requestRecordPermission()
      guard granted else {
        throw NSError(
          domain: "T3LiveVoiceAudio",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Microphone access was denied."]
        )
      }
      try await MainActor.run {
        try self.configureEngine()
        self.startTap()
        self.startEngineIfNeeded()
      }
    }

    Function("setCaptureMuted") { (muted: Bool) in
      self.stateLock.lock()
      self.captureMuted = muted
      self.stateLock.unlock()
    }

    Function("stopCapture") {
      self.stopCapture()
    }

    Function("playPcm") { (bytes: Uint8Array) in
      guard bytes.byteLength > 0 else { return }
      self.enqueuePlayback(Data(bytes: bytes.rawPointer, count: bytes.byteLength))
    }

    Function("interruptPlayback") {
      self.interruptPlayback()
    }

    Function("endReply") {
      // A trailing odd byte is dropped by the JS wrapper; completed buffers play out.
    }

    Function("stopPlayback") {
      self.interruptPlayback()
    }

    Function("stop") {
      self.stopCapture()
      self.interruptPlayback()
      self.deactivateSession()
    }

    OnDestroy {
      self.stopCapture()
      self.interruptPlayback()
      self.deactivateSession()
    }
  }

  private static func requestRecordPermission() async -> Bool {
    await withCheckedContinuation { continuation in
      AVAudioApplication.requestRecordPermission { granted in
        continuation.resume(returning: granted)
      }
    }
  }

  @MainActor
  private func configureEngine() throws {
    guard !engineConfigured else { return }
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(
      .playAndRecord,
      mode: .voiceChat,
      options: [.defaultToSpeaker, .allowBluetooth]
    )
    try session.setPreferredSampleRate(24_000)
    try session.setPreferredIOBufferDuration(0.02)
    try session.setActive(true)
    sessionActive = true

    engine.attach(playerNode)
    let playback = AVAudioFormat(standardFormatWithSampleRate: Self.playbackSampleRate, channels: 1)!
    playbackFormat = playback
    engine.connect(playerNode, to: engine.mainMixerNode, format: playback)
    engine.prepare()
    engineConfigured = true
  }

  private func startEngineIfNeeded() {
    guard !engine.isRunning else { return }
    do {
      try engine.start()
    } catch {
      sendEvent("onPlaybackError", ["message": error.localizedDescription])
    }
  }

  private func startTap() {
    guard !captureRunning else { return }
    let input = engine.inputNode
    let inputFormat = input.outputFormat(forBus: 0)
    guard inputFormat.channelCount > 0, inputFormat.sampleRate > 0 else { return }
    guard
      let target = AVAudioFormat(
        commonFormat: .pcmFormatInt16,
        sampleRate: Self.captureSampleRate,
        channels: 1,
        interleaved: true
      ),
      let converter = AVAudioConverter(from: inputFormat, to: target)
    else { return }
    converter.downmix = true
    self.converter = converter
    stateLock.lock()
    captureMuted = false
    stateLock.unlock()

    input.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
      guard let self else { return }
      self.stateLock.lock()
      let muted = self.captureMuted
      self.stateLock.unlock()
      if muted { return }
      self.convertAndEmit(buffer, inputFormat: inputFormat, target: target, converter: converter)
    }
    captureRunning = true
  }

  private func convertAndEmit(
    _ buffer: AVAudioPCMBuffer,
    inputFormat: AVAudioFormat,
    target: AVAudioFormat,
    converter: AVAudioConverter
  ) {
    let ratio = target.sampleRate / inputFormat.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
    var consumed = false
    var error: NSError?
    converter.convert(to: output, error: &error) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return buffer
    }
    if let error {
      sendEvent("onPlaybackError", ["message": error.localizedDescription])
      return
    }
    let frames = Int(output.frameLength)
    guard frames > 0, let channel = output.int16ChannelData?[0] else { return }
    let data = Data(bytes: channel, count: frames * MemoryLayout<Int16>.size)
    sendEvent("onPcm", ["data": data])
  }

  private func stopCapture() {
    stateLock.lock()
    let running = captureRunning
    captureRunning = false
    stateLock.unlock()
    guard running else { return }
    engine.inputNode.removeTap(onBus: 0)
    converter = nil
  }

  private func enqueuePlayback(_ data: Data) {
    let frameCount = data.count / MemoryLayout<Int16>.size
    guard frameCount > 0, let format = playbackFormat,
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
      let channel = buffer.floatChannelData?[0]
    else { return }
    buffer.frameLength = AVAudioFrameCount(frameCount)
    data.withUnsafeBytes { raw in
      let samples = raw.bindMemory(to: Int16.self)
      for index in 0..<frameCount {
        channel[index] = Float(Int16(littleEndian: samples[index])) / 32_768
      }
    }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.engineConfigured, self.engine.isRunning else { return }
      if !self.playerNode.isPlaying {
        self.playerNode.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        self.playerNode.play()
      } else {
        self.playerNode.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
      }
    }
  }

  private func interruptPlayback() {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.engineConfigured else { return }
      if self.playerNode.isPlaying {
        self.playerNode.stop()
      }
    }
  }

  private func deactivateSession() {
    guard sessionActive else { return }
    sessionActive = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
