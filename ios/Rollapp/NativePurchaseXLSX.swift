import Foundation
import zlib

struct NativePurchaseXLSX {
    enum Cell {
        case text(String)
        case number(String)

        var value: String {
            switch self {
            case let .text(value), let .number(value): value
            }
        }
    }

    typealias Row = [Int: Cell]

    private enum Invalid: Error { case archive, workbook }

    private var archive: Archive
    let sheets: [String]
    private let translations: [String]
    private let dateStyles: Set<Int>
    private let epoch1904: Bool

    init(_ data: Data) throws {
        var archive = try Archive(data)
        let roots = try Self.readPart("_rels/.rels", archive: &archive)
        guard let office = roots.links.first(where: { $0.type.hasSuffix("/officeDocument") }),
              let workbookPath = Self.partPath(office.target, from: "") else { throw Invalid.workbook }
        let workbook = try Self.readPart(workbookPath, archive: &archive)
        let pieces = workbookPath.split(separator: "/")
        guard let name = pieces.last else { throw Invalid.workbook }
        let directory = pieces.dropLast().joined(separator: "/")
        let prefix = directory.isEmpty ? "" : directory + "/"
        let relations = try Self.readPart(prefix + "_rels/" + name + ".rels", archive: &archive)
        let worksheets = relations.links.filter { $0.type.hasSuffix("/worksheet") }
        sheets = try workbook.sheetIDs.map { id in
            guard let link = worksheets.first(where: { $0.id == id }),
                  let path = Self.partPath(link.target, from: directory) else { throw Invalid.workbook }
            return path
        }
        let stringsPart = try Self.relatedPart("sharedStrings", relations: relations, from: directory, archive: &archive)
        translations = stringsPart?.strings ?? []
        let styles = try Self.relatedPart("styles", relations: relations, from: directory, archive: &archive)
        dateStyles = Set((styles?.cellFormats ?? []).enumerated().compactMap { index, format in
            Self.isDateFormat(format, custom: styles?.customFormats[format]) ? index : nil
        })
        epoch1904 = workbook.epoch1904
        self.archive = archive
    }

    mutating func rows(in sheet: String) throws -> [Row] {
        let part = try Self.readPart(sheet, archive: &archive, worksheet: true)
        let dateFormat = DateFormatter()
        dateFormat.locale = Locale(identifier: "en_US_POSIX")
        dateFormat.calendar = Calendar(identifier: .gregorian)
        dateFormat.timeZone = TimeZone(secondsFromGMT: 0)
        dateFormat.dateFormat = "yyyy-MM-dd"
        let base = epoch1904 ? 24_107.0 : 25_569.0
        return try part.rows.map { row in
            try row.mapValues { cell in
                let value = cell.value.trimmingCharacters(in: .whitespacesAndNewlines)
                switch cell.type {
                case "s":
                    guard let index = Int(value), translations.indices.contains(index) else { throw Invalid.workbook }
                    return .text(translations[index])
                case "inlineStr", "str":
                    return .text(cell.value)
                case "d":
                    let date = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value))
                        ?? (try? Date.ISO8601FormatStyle().parse(value))
                        ?? dateFormat.date(from: value)
                    return .text(date.map(dateFormat.string(from:)) ?? "")
                case "", "n":
                    guard !value.isEmpty else { return .text("") }
                    if dateStyles.contains(cell.style) {
                        guard let serial = Double(value), serial.isFinite, (-500_000...3_000_000).contains(serial) else {
                            return .text("")
                        }
                        let date = Date(timeIntervalSince1970: (floor(serial) - base) * 86_400)
                        return .text(dateFormat.string(from: date))
                    }
                    guard value.range(of: #"^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?$"#,
                                           options: .regularExpression) != nil,
                          let decimal = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")),
                          !decimal.isNaN else { return .number("") }
                    return .number(NSDecimalNumber(decimal: decimal).stringValue)
                default:
                    return .text("")
                }
            }
        }
    }

    private static func relatedPart(_ suffix: String, relations: Part, from directory: String,
                                    archive: inout Archive) throws -> Part? {
        guard let link = relations.links.first(where: { $0.type.hasSuffix("/" + suffix) }) else { return nil }
        guard let path = partPath(link.target, from: directory) else { throw Invalid.workbook }
        return try readPart(path, archive: &archive)
    }

    private static func partPath(_ target: String, from directory: String) -> String? {
        guard let path = target.removingPercentEncoding, !path.isEmpty,
              !path.contains(where: { $0 == "\\" || $0 == ":" || $0 == "?" || $0 == "#" }),
              !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        var resolved = path.hasPrefix("/") ? [] : directory.split(separator: "/").map(String.init)
        for component in path.split(separator: "/") {
            switch component {
            case ".": continue
            case "..":
                guard resolved.popLast() != nil else { return nil }
            default: resolved.append(String(component))
            }
        }
        return resolved.isEmpty ? nil : resolved.joined(separator: "/")
    }

    private static func readPart(_ path: String, archive: inout Archive, worksheet: Bool = false) throws -> Part {
        let data = try archive.read(path)
        let prefix = Array(data.prefix(2))
        let encoding: String.Encoding = prefix == [0xff, 0xfe] || prefix == [0xfe, 0xff] ? .utf16 : .utf8
        guard let text = String(data: data, encoding: encoding), !text.utf8.contains(0),
              text.range(of: "<!DOCTYPE", options: .caseInsensitive) == nil else { throw Invalid.workbook }
        let part = Part(worksheet: worksheet)
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.externalEntityResolvingPolicy = .never
        parser.delegate = part
        guard parser.parse() else { throw Invalid.workbook }
        return part
    }

    private static func isDateFormat(_ id: Int, custom: String?) -> Bool {
        if (14...22).contains(id) || (27...36).contains(id) || (45...47).contains(id)
            || (50...58).contains(id) || (71...81).contains(id) { return true }
        guard let custom else { return false }
        let elapsed = #"\[([dhms]{1,2})\]"#
        let literals = #""[^"]*"|\[[^\]]*\]|\\.|_.|\*."#
        let dateToken = #"^(?:d{1,5}|m{1,5}|y{1,4}|h{1,2}|s{1,2}|am|pm|a|p|e{1,2}|g{1,3})$"#
        let cleaned = custom.lowercased()
            .replacingOccurrences(of: elapsed, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: literals, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"([smhd]{1,2})[.,]0{1,3}"#, with: "$1", options: .regularExpression)
        let tokenCharacters = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0#?%")
        return cleaned.split(separator: ";").contains { section in
            let tokens = section.components(separatedBy: tokenCharacters.inverted).filter { !$0.isEmpty }
            return !tokens.isEmpty && tokens.allSatisfy { $0.range(of: dateToken, options: .regularExpression) != nil }
        }
    }

    private final class Part: NSObject, XMLParserDelegate {
        struct Link {
            let id: String
            let type: String
            let target: String
        }

        struct Entry {
            let type: String
            let style: Int
            var value = ""
        }

        let worksheet: Bool
        var links: [Link] = []
        var sheetIDs: [String] = []
        var epoch1904 = false
        var strings: [String] = []
        var cellFormats: [Int] = []
        var customFormats: [Int: String] = [:]
        var rows: [[Int: Entry]] = []

        private var ancestors: [String] = []
        private var insidePhonetic = false
        private var string = ""
        private var row: [Int: Entry] = [:]
        private var column = -1
        private var entry: Entry?

        init(worksheet: Bool) { self.worksheet = worksheet }

        func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                    qualifiedName: String?, attributes: [String: String]) {
            let element = Self.local(name)
            let parent = ancestors.last
            ancestors.append(element)
            switch element {
            case "Relationship" where parent == "Relationships":
                if attributes["TargetMode"]?.lowercased() != "external",
                   let id = attributes["Id"], let type = attributes["Type"], let target = attributes["Target"] {
                    links.append(.init(id: id, type: type, target: target))
                }
            case "sheet" where parent == "sheets":
                if let id = attributes.first(where: { Self.local($0.key) == "id" })?.value { sheetIDs.append(id) }
            case "workbookPr":
                epoch1904 = ["1", "true"].contains(attributes["date1904"] ?? "")
            case "numFmt" where parent == "numFmts":
                if let id = attributes["numFmtId"].flatMap(Int.init), let code = attributes["formatCode"] { customFormats[id] = code }
            case "xf" where parent == "cellXfs":
                cellFormats.append(attributes["numFmtId"].flatMap(Int.init) ?? 0)
            case "si" where parent == "sst":
                string = ""
            case "rPh":
                insidePhonetic = true
            case "row" where worksheet && parent == "sheetData":
                row.removeAll(keepingCapacity: true)
                column = -1
            case "c" where worksheet && parent == "row":
                let next = attributes["r"].flatMap(Self.column) ?? column + 1
                guard next > column, next < 16_384 else { parser.abortParsing(); return }
                column = next
                entry = .init(type: attributes["t"] ?? "", style: attributes["s"].flatMap(Int.init) ?? 0)
            default: break
            }
        }

        func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
            let element = Self.local(name)
            ancestors.removeLast()
            switch element {
            case "si" where ancestors.last == "sst": strings.append(string)
            case "rPh": insidePhonetic = false
            case "c" where worksheet && ancestors.last == "row":
                if let entry, !entry.value.isEmpty { row[column] = entry }
                entry = nil
            case "row" where worksheet && ancestors.last == "sheetData":
                if !row.isEmpty { rows.append(row) }
            default: break
            }
        }

        func parser(_ parser: XMLParser, foundCharacters text: String) {
            if ancestors.last == "v", ancestors.dropLast().last == "c" {
                entry?.value.append(text)
            } else if ancestors.last == "t", !insidePhonetic {
                if ancestors.contains("is") { entry?.value.append(text) }
                else if ancestors.contains("si") { string.append(text) }
            }
        }

        func parser(_ parser: XMLParser, foundCDATA data: Data) {
            if let text = String(data: data, encoding: .utf8) { self.parser(parser, foundCharacters: text) }
        }

        private static func local(_ name: String) -> String {
            name.split(separator: ":").last.map(String.init) ?? name
        }

        private static func column(_ reference: String) -> Int? {
            let letters = reference.utf8.prefix { (65...90).contains($0) }
            guard (1...3).contains(letters.count), reference.utf8.dropFirst(letters.count).first.map({ (48...57).contains($0) }) == true else {
                return nil
            }
            return letters.reduce(0) { $0 * 26 + Int($1 - 64) } - 1
        }
    }

    private struct Archive {
        private struct Entry {
            let offset: Int
            let compressed: Int
            let expanded: Int
            let method: Int
            let flags: Int
            let crc: Int
        }

        private let bytes: [UInt8]
        private let entries: [String: Entry]
        private let centralOffset: Int
        private var expanded = 0

        init(_ data: Data) throws {
            let bytes = Array(data)
            guard bytes.count >= 22 else { throw Invalid.archive }
            let last = bytes.count - 22
            let first = max(0, last - 65_535)
            guard let end = stride(from: last, through: first, by: -1).first(where: {
                bytes.zip32(at: $0) == 0x06054b50 && $0 + 22 + bytes.zip16(at: $0 + 20) == bytes.count
            }),
                bytes.zip16(at: end + 4) == 0, bytes.zip16(at: end + 6) == 0,
                bytes.zip16(at: end + 8) == bytes.zip16(at: end + 10) else { throw Invalid.archive }
            let count = bytes.zip16(at: end + 10)
            let start = bytes.zip32(at: end + 16)
            let length = bytes.zip32(at: end + 12)
            guard start <= end, length <= end - start else { throw Invalid.archive }
            let stop = start + length

            var position = start
            var entries: [String: Entry] = [:]
            for _ in 0..<count {
                guard stop - position >= 46, bytes.zip32(at: position) == 0x02014b50,
                      bytes.zip16(at: position + 34) == 0 else { throw Invalid.archive }
                let nameSize = bytes.zip16(at: position + 28)
                let extraSize = bytes.zip16(at: position + 30)
                let commentSize = bytes.zip16(at: position + 32)
                let next = position + 46 + nameSize + extraSize + commentSize
                guard next <= stop, nameSize > 0,
                      let name = String(bytes: bytes[(position + 46)..<(position + 46 + nameSize)], encoding: .utf8),
                      entries[name] == nil else { throw Invalid.archive }
                entries[name] = .init(offset: bytes.zip32(at: position + 42), compressed: bytes.zip32(at: position + 20),
                    expanded: bytes.zip32(at: position + 24), method: bytes.zip16(at: position + 10),
                    flags: bytes.zip16(at: position + 8), crc: bytes.zip32(at: position + 16))
                position = next
            }
            guard position == stop else { throw Invalid.archive }
            self.bytes = bytes
            self.entries = entries
            centralOffset = start
        }

        mutating func read(_ path: String) throws -> Data {
            guard let entry = entries[path], entry.flags & 0x2041 == 0,
                  (1...(16 * 1024 * 1024)).contains(entry.expanded),
                  expanded + entry.expanded <= 32 * 1024 * 1024,
                  entry.offset <= centralOffset - 30,
                  bytes.zip32(at: entry.offset) == 0x04034b50,
                  bytes.zip16(at: entry.offset + 6) == entry.flags,
                  bytes.zip16(at: entry.offset + 8) == entry.method else { throw Invalid.archive }
            let name = entry.offset + 30
            let nameSize = bytes.zip16(at: entry.offset + 26)
            let start = name + nameSize + bytes.zip16(at: entry.offset + 28)
            guard start <= centralOffset, entry.compressed <= centralOffset - start,
                  String(bytes: bytes[name..<(name + nameSize)], encoding: .utf8) == path else { throw Invalid.archive }
            let compressed = Data(bytes[start..<(start + entry.compressed)])
            let data: Data
            switch entry.method {
            case 0:
                guard entry.compressed == entry.expanded else { throw Invalid.archive }
                data = compressed
            case 8:
                data = try Self.inflatePart(compressed, length: entry.expanded)
            default:
                throw Invalid.archive
            }
            let checksum = data.withUnsafeBytes { crc32(0, $0.bindMemory(to: UInt8.self).baseAddress, UInt32(data.count)) }
            guard checksum == UInt(entry.crc) else { throw Invalid.archive }
            expanded += data.count
            return data
        }

        private static func inflatePart(_ data: Data, length: Int) throws -> Data {
            var stream = z_stream()
            guard inflateInit2_(&stream, -MAX_WBITS, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
                throw Invalid.archive
            }
            defer { inflateEnd(&stream) }
            var expanded = Data(count: length + 1)
            let status = data.withUnsafeBytes { input in
                expanded.withUnsafeMutableBytes { output in
                    stream.next_in = UnsafeMutablePointer(mutating: input.bindMemory(to: UInt8.self).baseAddress)
                    stream.avail_in = UInt32(input.count)
                    stream.next_out = output.bindMemory(to: UInt8.self).baseAddress
                    stream.avail_out = UInt32(output.count)
                    return inflate(&stream, Z_FINISH)
                }
            }
            guard status == Z_STREAM_END, stream.avail_in == 0, stream.total_out == UInt(length) else { throw Invalid.archive }
            expanded.removeLast()
            return expanded
        }
    }
}

private extension [UInt8] {
    func zip16(at offset: Int) -> Int {
        Int(self[offset]) | (Int(self[offset + 1]) << 8)
    }

    func zip32(at offset: Int) -> Int {
        zip16(at: offset) | (zip16(at: offset + 2) << 16)
    }
}
