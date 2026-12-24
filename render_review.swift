// Local macOS fallback for clips that the browser cannot decode.
// Build with swiftc. Only the reviewed frame interval is encoded, without audio.
import AVFoundation
import CoreGraphics
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func check(_ ok: Bool, _ message: String) { if !ok { fail(message) } }

struct Review: Decodable {
    struct Video: Decodable {
        let name: String
        let size, width, height, rotation: Int
        let duration: Double
    }
    struct Mark: Decodable {
        let i: Int
        let state: String
        let x, y: Double?
    }
    let schema: String
    let video: Video
    let times: [Double]
    let frames: [Mark]
}

let args = CommandLine.arguments
check(args.count == 4 || (args.count == 5 && args[4] == "--quarter-speed"),
      "Usage: render_review INPUT REVIEW.json NEW.mp4 [--quarter-speed]")
let slow: Int32 = args.count == 5 ? 4 : 1
let src = URL(fileURLWithPath: args[1]), json = URL(fileURLWithPath: args[2])
let dest = URL(fileURLWithPath: args[3])
check(dest.pathExtension.lowercased() == "mp4" && !FileManager.default.fileExists(atPath: dest.path),
      "Choose a new .mp4 destination")
func size(_ url: URL) throws -> Int {
    try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? -1
}
func render() throws {
    check(try size(json) <= 16_000_000, "Review exceeds 16 MB")
    let review = try JSONDecoder().decode(Review.self, from: Data(contentsOf: json))
    let meta = review.video, times = review.times
    let fileSize = try size(src)
    check(review.schema == "clubhead-review-v1" && meta.name == src.lastPathComponent &&
          fileSize == meta.size && meta.rotation == 0 && times.first == 0 &&
          times.count <= 100_000 && zip(times, times.dropFirst() + [meta.duration]).allSatisfy { $1 > $0 },
          "Invalid review or mismatched source")
    let asset = AVURLAsset(url: src, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let tracks = asset.tracks(withMediaType: .video)
    check(tracks.count == 1 && abs(asset.duration.seconds - meta.duration) <= 0.002, "Check source duration and track count")
    let track = tracks[0], native = track.naturalSize, transform = track.preferredTransform
    let rect = CGRect(origin: .zero, size: native).applying(transform)
    check(rect.width == CGFloat(meta.width) && rect.height == CGFloat(meta.height) &&
          abs(transform.a * transform.d - transform.b * transform.c) == 1 &&
          native.width * native.height <= 2_100_000, "Check orientation and dimensions (1080p maximum)")
    guard let first = review.frames.first?.i, let last = review.frames.last?.i else { fail("No reviewed interval") }
    check(first >= 0 && last < times.count && last >= first && last - first < 300, "Choose up to 300 frames")
    var points: [Int: CGPoint] = [:]
    var previous = -1
    for f in review.frames {
        check(f.i > previous && f.i <= last, "Expected sorted unique indices")
        previous = f.i
        if f.state == "absent" { continue }
        guard ["manual", "confirmed"].contains(f.state), let x = f.x, let y = f.y,
              (0...1).contains(x), (0...1).contains(y) else { fail("Expected reviewed points only") }
        points[f.i] = CGPoint(x: rect.minX + x * rect.width, y: rect.minY + y * rect.height)
            .applying(transform.inverted())
    }
    check(!points.isEmpty, "No reviewed positions")
    let scale = track.naturalTimeScale
    func stamp(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: scale) }
    let start = stamp(times[first]), end = stamp(last + 1 < times.count ? times[last + 1] : meta.duration)
    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(start: start, end: end)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    output.alwaysCopiesSampleData = true
    reader.add(output)
    check(reader.startReading(), reader.error?.localizedDescription ?? "Decoder unavailable")
    let writer = try AVAssetWriter(outputURL: dest, fileType: .mp4)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(native.width),
        AVVideoHeightKey: Int(native.height), AVVideoCompressionPropertiesKey: [
            AVVideoAllowFrameReorderingKey: false, AVVideoAverageBitRateKey: 18_000_000 / Int(slow)]
    ])
    input.mediaTimeScale = scale
    writer.movieTimeScale = scale
    input.transform = transform
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
    writer.add(input)
    check(writer.startWriting(), writer.error?.localizedDescription ?? "Encoder unavailable")
    writer.startSession(atSourceTime: .zero)
    let path = CGMutablePath()
    let unit = max(1, min(rect.width, rect.height) / 360)
    let mint = CGColor(red: 0.55, green: 1, blue: 0.66, alpha: 1)
    let shadow = CGColor(gray: 0.04, alpha: 0.74)
    func draw(_ buffer: CVPixelBuffer, _ i: Int) {
        check(CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess, "Frame lock failed")
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        check(CVPixelBufferGetWidth(buffer) == Int(native.width) && CVPixelBufferGetHeight(buffer) == Int(native.height),
              "Unexpected decode size")
        guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: Int(native.width),
            height: Int(native.height), bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue |
            CGImageAlphaInfo.premultipliedFirst.rawValue) else { fail("Canvas unavailable") }
        // Bitmap contexts are bottom-left based. Video coordinates start at the top left.
        ctx.translateBy(x: 0, y: native.height)
        ctx.scaleBy(x: 1, y: -1)
        if let p = points[i] {
            if points[i - 1] == nil { path.move(to: p) } else { path.addLine(to: p) }
        }
        ctx.setLineJoin(.round)
        ctx.setLineCap(.round)
        for (color, width) in [(shadow, 3.0), (mint, 1.6)] {
            ctx.addPath(path)
            ctx.setStrokeColor(color)
            ctx.setLineWidth(unit * width)
            ctx.strokePath()
        }
        if let p = points[i] {
            func circle(_ r: CGFloat) -> CGRect { CGRect(x: p.x-r, y: p.y-r, width: 2*r, height: 2*r) }
            ctx.setStrokeColor(shadow)
            ctx.setLineWidth(unit * 2)
            ctx.strokeEllipse(in: circle(unit * 7))
            ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
            ctx.setLineWidth(unit)
            ctx.strokeEllipse(in: circle(unit * 7))
            ctx.setFillColor(mint)
            ctx.fillEllipse(in: circle(unit * 2))
        }
    }
    for i in first...last {
        autoreleasepool {
            check(ProcessInfo.processInfo.thermalState.rawValue < 2, "Thermal warning. Discard partial output")
            guard let sample = output.copyNextSampleBuffer(), let buffer = CMSampleBufferGetImageBuffer(sample) else {
                fail(reader.error?.localizedDescription ?? "Missing frame \(i)")
            }
            let pts = CMSampleBufferGetPresentationTimeStamp(sample)
            check(abs(pts.seconds - times[i]) <= 0.0001, "Mismatched frame \(i). Discard partial output")
            draw(buffer, i)
            let limit = Date().addingTimeInterval(5)
            while !input.isReadyForMoreMediaData && writer.status == .writing && Date() < limit {
                Thread.sleep(forTimeInterval: 0.005)
            }
            check(input.isReadyForMoreMediaData && adaptor.append(buffer, withPresentationTime:
                CMTimeMultiply(pts - start, multiplier: slow)), writer.error?.localizedDescription ?? "Write failed")
            if (i - first) % 20 == 0 { print("Rendered \(i - first + 1)/\(last - first + 1)") }
        }
    }
    reader.cancelReading()
    writer.endSession(atSourceTime: CMTimeMultiply(end - start, multiplier: slow))
    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    check(done.wait(timeout: .now() + 10) == .success && writer.status == .completed,
          writer.error?.localizedDescription ?? "File did not finish")
    print("Rendered \(last - first + 1) frames with \(points.count) reviewed positions")
}
do { try render() } catch { fail(error.localizedDescription) }
