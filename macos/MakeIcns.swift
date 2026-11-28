import Foundation

let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.count == 5 else {
    fatalError("Usage: MakeIcns.swift output.icns 128.png 256.png 512.png 1024.png")
}

let types = ["ic07", "ic08", "ic09", "ic10"]
let chunks = try zip(types, arguments.dropFirst()).map { type, path -> Data in
    let payload = try Data(contentsOf: URL(fileURLWithPath: path))
    var chunk = Data(type.utf8)
    var length = UInt32(payload.count + 8).bigEndian
    withUnsafeBytes(of: &length) { chunk.append(contentsOf: $0) }
    chunk.append(payload)
    return chunk
}
var output = Data("icns".utf8)
var length = UInt32(chunks.reduce(8) { $0 + $1.count }).bigEndian
withUnsafeBytes(of: &length) { output.append(contentsOf: $0) }
chunks.forEach { output.append($0) }
try output.write(to: URL(fileURLWithPath: arguments[0]), options: .atomic)
