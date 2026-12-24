// Local test source. A white square on black, with one frame deliberately missing.
import AVFoundation
import CoreVideo

let path = CommandLine.arguments[1]
let fps = Int32(CommandLine.arguments[2])!
let w = 160, h = 96
let writer = try AVAssetWriter(outputURL: URL(fileURLWithPath: path), fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
    AVVideoCompressionPropertiesKey: [AVVideoAllowFrameReorderingKey: false]
])
if CommandLine.arguments.contains("rotate") {
    input.transform = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: CGFloat(h), ty: 0)
}
input.mediaTimeScale = 12000
writer.movieTimeScale = 12000
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
writer.add(input)
precondition(writer.startWriting(), "\(String(describing: writer.error))")
writer.startSession(atSourceTime: .zero)
for i in 0..<8 {
    var buffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, nil, &buffer)
    let frame = buffer!
    CVPixelBufferLockBaseAddress(frame, [])
    let pixels = CVPixelBufferGetBaseAddress(frame)!.assumingMemoryBound(to: UInt32.self)
    for y in 0..<h {
        for x in 0..<w {
            pixels[y * CVPixelBufferGetBytesPerRow(frame) / 4 + x] =
                i != 3 && abs(x - 24 - i * 12) < 6 && abs(y - 48) < 6 ? 0xffffffff : 0xff000000
        }
    }
    CVPixelBufferUnlockBaseAddress(frame, [])
    while !input.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval: 0.005) }
    let tick = i + (CommandLine.arguments.contains("vfr") && i >= 4 ? 1 : 0)
    precondition(adaptor.append(frame, withPresentationTime: CMTime(value: Int64(tick), timescale: fps)))
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
precondition(done.wait(timeout: .now() + 5) == .success && writer.status == .completed, "\(String(describing: writer.error))")
