import Foundation
import CoreFoundation
import PDFKit

enum NativePurchaseImportParser {
    enum Source: String, CaseIterable {
        case bank, goods

        var title: String { self == .bank ? "Выписка Т‑Банка" : "Заказы и чеки" }
        var extensions: Set<String> { self == .bank ? ["csv", "xlsx", "tsv", "pdf"] : ["txt", "csv", "tsv", "json", "pdf"] }
    }

    struct Operation {
        let description: String
        let date: String
        let amount: Decimal
        let currency: String?

        var summary: String {
            let display = currency.map { code in amount.formatted(.currency(code: code).locale(Locale(identifier: "ru_RU"))) }
                ?? amount.formatted(.number.locale(Locale(identifier: "ru_RU")))
            return [date, display].filter { !$0.isEmpty }.joined(separator: " · ")
        }
    }

    struct Item {
        var title: String
        var minor: Int?
        var currency: String
        var operation: Operation?
    }

    struct Review {
        let items: [Item]
        let duplicates: Int
    }

    private struct ParseError: LocalizedError {
        var errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    private static let currencyPattern = #"(?:₽|руб\.?|RUB|USD|EUR|KZT|BYN|\$|€|₸|Br)"#
    private static let numberPattern = #"(?:[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+|[0-9]+)(?:[.,][0-9]{1,2})?"#
    private static let noise = #"^(?:(?:итого|всего|итог|total|subtotal|доставка|скидка|оплата|наличными|безналичными|сдача|к\s+оплате|ндс|округление|сервисный сбор|экономия|бонусы|предоплата)(?=$|[\s:–—-])|(?:кассовый чек|товарный чек|чек|заказ|order|квитанция|магазин|покупатель|клиент|адрес|кассир|телефон|email|инн|ккт|фн|фд|фп|рн ккт|дата|позиции|товары|наименование|количество|цена|сумма|способ оплаты|приход|расход)(?=$|\s*[:#№])|(?:кассовый чек|товарный чек|чек\s+(?:№|от)|заказ\s+(?:№|#|от|\d)|order\s*#|спасибо за покупку|ooo |ооо |ип |ул[.\s]|г\.\s))"#
    private static let rejected = #"^(?:возврат|отмен(?:а|[ёе]н(?:а|о|ы)?)|не\s+выкуплен|отказ|refund|return(?:ed)?|cancel(?:led|ed)?)(?=$|[^\p{L}])"#
    private static let returnHeader = #"^(?:(?:кассовый чек|чек|тип операции)[:\s]+)?(?:возврат\s+(?:прихода|покупки|товара)|отмена\s+заказа|refund\b)|^(?:заказ|order)(?=$|[^\p{L}]).*(?:отмен[её]н|возвращ[её]н|cancelled|canceled|refunded)|^статус[:\s]+(?:отмен|возврат)"#
    private static let nonPurchase = #"(?:перевод|пополнени|возврат|возмещени|внесени|поступлени|снятие|выдача наличных|комисси|к[еэ]шб[еэ]к|проценты по|погашени|cash\s*(?:back|withdrawal)|transfer|refund|deposit|top.up)"#
    private static let failedStatus = #"(?:отказ|отклон|отмен|ошибк|возврат|ожидан|обработ|fail|declin|pending|reject|cancel|refund)"#
    private static let transferMCC: Set<String> = ["4829", "6010", "6011", "6012", "6050", "6051", "6536", "6537", "6538", "6540"]
    private static let titleKeys = ["товар", "названиетовара", "наименование", "наименованиетовара", "название", "позиция", "product", "productname", "item", "itemname", "title", "name"]
    private static let priceKeys = ["ценазаединицу", "ценашт", "цена", "unitprice", "price"]
    private static let currencyKeys = ["валюта", "currency"]
    private static let statusKeys = ["статус", "статусзаказа", "status", "orderstatus", "state"]
    private static let bankDate = ["датаоперации", "дататранзакции", "датапокупки", "дата", "transactiondate", "date"]
    private static let bankAmount = ["суммаоперации", "сумматранзакции", "суммаплатежа", "сумма", "transactionamount", "amount"]
    private static let bankDebit = ["суммасписания", "списание", "расход", "дебет", "debit"]
    private static let bankDescription = ["описание", "описаниеоперации", "наименованиеоперации", "назначениеплатежа", "магазин", "merchant", "description"]
    private static let bankProduct = ["товар", "названиетовара", "наименованиетовара", "product", "productname", "itemname"]

    static func read(_ data: Data, format: String, source: Source) throws -> Review {
        guard source.extensions.contains(format) else {
            throw ParseError(source == .bank ? "Выберите файл CSV, XLSX, TSV или PDF." : "Выберите файл TXT, CSV, TSV, JSON или PDF.")
        }
        if format == "xlsx" { return try spreadsheet(data) }
        let text: String
        if format == "pdf" {
            guard let document = PDFDocument(data: data), !document.isLocked, (1...100).contains(document.pageCount) else {
                throw ParseError("Выберите PDF без пароля и не больше 100 страниц.")
            }
            var pages: [String] = []
            var textLength = 0
            for index in 0..<document.pageCount {
                let page = document.page(at: index)?.string ?? ""
                textLength += page.utf16.count
                guard textLength <= 250_000 else { throw ParseError("В файле слишком много текста. Разделите его на части.") }
                pages.append(page)
            }
            text = pages.joined(separator: "\n")
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw ParseError("В PDF нет текстового слоя. Выберите выгрузку таблицей или вставьте текст чека.")
            }
        } else {
            let bytes = Array(data.prefix(2))
            let encoding: String.Encoding? = bytes == [255, 254] ? .utf16LittleEndian : bytes == [254, 255] ? .utf16BigEndian : nil
            let decoded = encoding.flatMap { String(data: data.dropFirst(2), encoding: $0) }
                ?? String(data: data, encoding: .utf8) ?? String(data: data, encoding: .windowsCP1251)
            guard let decoded else { throw ParseError("Не удалось прочитать текст файла.") }
            text = decoded
        }
        return try parse(text, format: format, source: source)
    }

    static func parse(_ text: String, format: String = "auto", source: Source) throws -> Review {
        guard text.utf16.count <= 250_000 else { throw ParseError("В файле слишком много текста. Разделите его на части.") }
        let sourceText = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
        if source == .bank {
            let items = try format == "pdf" ? bankPDF(sourceText) : bankTable(sourceText)
            return try bankReview(items)
        }

        let items: [Item]
        if format == "json" || sourceText.hasPrefix("{") || sourceText.hasPrefix("[") {
            do {
                let document = try JSONSerialization.jsonObject(with: Data(sourceText.utf8))
                items = json(document)
            } catch {
                throw ParseError("Не удалось прочитать JSON. Проверьте выгрузку и попробуйте снова.")
            }
        } else if let records = try goodsTable(sourceText) {
            items = records
        } else if format == "csv" || format == "tsv" {
            throw ParseError("В таблице нужна колонка «Товар» или «Наименование».")
        } else {
            items = receiptLines(sourceText)
        }

        var unique: [Item] = []
        var indices: [String: Int] = [:]
        var duplicates = 0
        for item in items {
            let key = item.title.precomposedStringWithCompatibilityMapping.lowercased()
            if let index = indices[key] {
                duplicates += 1
                if unique[index].minor == nil && item.minor != nil { unique[index] = item }
            } else {
                indices[key] = unique.count
                unique.append(item)
            }
        }
        guard unique.count <= 100 else { throw ParseError("Найдено больше 100 товаров. Разделите историю на несколько частей.") }
        return Review(items: unique, duplicates: duplicates)
    }

    private static func captures(_ text: String, _ pattern: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<match.numberOfRanges).map { index in
            Range(match.range(at: index), in: text).map { String(text[$0]) } ?? ""
        }
    }

    private static func clean(_ value: String) -> String {
        value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static func field(_ value: String) -> String {
        value.lowercased().filter { !$0.isWhitespace && $0 != "_" && $0 != "-" }
    }

    private static func code(_ value: String) -> String? {
        switch clean(value).uppercased() {
        case "₽", "РУБ", "РУБ.": "RUB"
        case "$": "USD"
        case "€": "EUR"
        case "₸": "KZT"
        case "BR": "BYN"
        case "RUB", "USD", "EUR", "KZT", "BYN": clean(value).uppercased()
        default: nil
        }
    }

    private static func number(_ value: String) -> Decimal? {
        let normalized = value.filter { !$0.isWhitespace }.replacingOccurrences(of: ",", with: ".")
        guard normalized.range(of: #"^[0-9]+(?:\.[0-9]+)?$"#, options: .regularExpression) != nil else { return nil }
        return Decimal(string: normalized, locale: Locale(identifier: "en_US_POSIX"))
    }

    private static func money(_ text: String) -> (Decimal?, String?) {
        let pattern = "^(\(currencyPattern))?\\s*(\(numberPattern))\\s*(\(currencyPattern))?$"
        guard let values = captures(clean(text), pattern) else { return (nil, nil) }
        return (number(values[2]), code(values[1]) ?? code(values[3]))
    }

    private static func card(_ name: String, _ price: Decimal?, _ currency: String?) -> Item? {
        let title = clean(name)
        guard (1...160).contains(title.utf16.count), title.rangeOfCharacter(from: .letters) != nil,
              captures(title, noise) == nil, captures(title, rejected) == nil else { return nil }
        var minor: Int?
        if let price, price >= 0, price <= 999_999_999 {
            var amount = price * 100
            var rounded = Decimal()
            NSDecimalRound(&rounded, &amount, 0, .plain)
            minor = NSDecimalNumber(decimal: rounded).intValue
        }
        return Item(title: title, minor: minor, currency: currency ?? "RUB")
    }

    private static func value(_ record: [String: String], _ keys: [String]) -> String {
        keys.lazy.compactMap { record[$0] }.first { !$0.isEmpty } ?? ""
    }

    private static func item(_ record: [String: String], fiscal: Bool = false) -> Item? {
        guard captures(value(record, statusKeys), rejected) == nil else { return nil }
        let unit = money(value(record, priceKeys))
        let total = money(value(record, ["суммапозиции", "сумма", "стоимость", "linetotal", "sum", "amount", "total"]))
        let quantity = number(value(record, ["количество", "колво", "quantity", "qty"])) ?? 0
        let explicit = value(record, currencyKeys)
        let currency = code(explicit) ?? unit.1 ?? total.1
        let price = unit.0 ?? (quantity > 0 ? total.0.map { $0 / quantity } : nil)
        return card(value(record, titleKeys),
                    !explicit.isEmpty && currency == nil ? nil : price.map { fiscal ? $0 / 100 : $0 }, currency)
    }

    private static func json(_ node: Any, depth: Int = 0, fiscal: Bool = false, line: Bool = false) -> [Item] {
        guard depth <= 8 else { return [] }
        if let array = node as? [Any] {
            return array.flatMap { json($0, depth: depth + 1, fiscal: fiscal, line: line) }
        }
        guard let object = node as? [String: Any] else { return [] }
        let record = object.reduce(into: [String: String]()) { result, pair in
            if let text = pair.value as? String { result[field(pair.key)] = text }
            else if let number = pair.value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() {
                result[field(pair.key)] = number.stringValue
            }
        }
        guard captures(value(record, statusKeys), rejected) == nil,
              !["cancelled", "canceled", "refunded"].contains(where: { object[$0] as? Bool == true }),
              object["operationType"] == nil || Decimal(string: record["operationtype"] ?? "") == 1 else { return [] }
        if let positions = ["items", "products", "lineItems", "positions"].lazy.compactMap({ object[$0] as? [Any] }).first {
            return json(positions, depth: depth + 1, fiscal: fiscal || (object["operationType"] != nil && object["totalSum"] != nil), line: true)
        }
        let envelopes = ["document", "receipt", "receipts", "orders", "order", "data"].compactMap { key in
            object[key].map { (key, $0) }
        }
        if !envelopes.isEmpty {
            return envelopes.flatMap { key, value in
                json(value, depth: depth + 1, fiscal: fiscal || (key == "receipt" && (value as? [String: Any])?["operationType"] != nil))
            }
        }
        return line || depth <= 1 ? item(record, fiscal: fiscal).map { [$0] } ?? [] : []
    }

    private static func rows(_ source: String, delimiter: Character) throws -> [[String]] {
        var iterator = source.makeIterator()
        var next = iterator.next()
        var rows: [[String]] = []
        var row: [String] = []
        var cell = ""
        var quoted = false
        while let char = next {
            next = iterator.next()
            if char == "\"", quoted || cell.trimmingCharacters(in: .whitespaces).isEmpty {
                if quoted, next == "\"" {
                    cell.append(char)
                    next = iterator.next()
                } else {
                    quoted.toggle()
                }
            } else if !quoted, char == delimiter || char == "\n" {
                row.append(cell.trimmingCharacters(in: .whitespacesAndNewlines))
                cell = ""
                if char == "\n" { rows.append(row); row = [] }
            } else {
                cell.append(char)
            }
        }
        guard !quoted else { throw ParseError("В таблице не закрыты кавычки. Проверьте выгрузку.") }
        row.append(cell.trimmingCharacters(in: .whitespacesAndNewlines))
        rows.append(row)
        return rows
    }

    private static func record(_ header: [String], _ row: [String]) -> [String: String] {
        zip(header, row).reduce(into: [:]) { $0[$1.0] = $1.1 }
    }

    private static func goodsTable(_ text: String) throws -> [Item]? {
        let head = String(text.prefix { $0 != "\n" })
        for delimiter: Character in ["\t", ";", ","] where head.contains(delimiter) {
            guard let header = try rows(head, delimiter: delimiter).first?.map(field),
                  header.contains(where: titleKeys.contains) else { continue }
            return try rows(text, delimiter: delimiter).dropFirst().compactMap { row in
                row.count == header.count ? item(record(header, row)) : nil
            }
        }
        return nil
    }

    private static func receiptLines(_ text: String) -> [Item] {
        var blocks: [[String]] = []
        var block: [String] = []
        for line in text.split(separator: "\n").map({ clean(String($0)) }) where !line.isEmpty {
            if !block.isEmpty, captures(line, #"^(?:кассовый чек|товарный чек|чек\s*№|заказ\s*[№#]|order\s*#)"#) != nil {
                blocks.append(block)
                block = []
            }
            block.append(line)
        }
        blocks.append(block)
        let amount = "(\(numberPattern))\\s*(\(currencyPattern))"
        let quantity = #"\d+(?:[.,]\d+)?\s*(?:шт\.?|кг|л|уп\.?|pcs)?\s*[×хx*]"#
        return blocks.flatMap { lines -> [Item] in
            guard !lines.contains(where: { captures($0, returnHeader) != nil }) else { return [] }
            var pending = ""
            var result: [Item] = []
            for raw in lines {
                let line = raw.replacingOccurrences(of: #"^(?:[-•*]\s+|\d+[.)]\s+)"#, with: "", options: .regularExpression)
                let candidate: Item?
                if let match = captures(line, "^\(quantity)\\s*\(amount)?(?:\\s*=\\s*\(numberPattern)\\s*\(currencyPattern)?)?$")
                    ?? captures(line, "^\(amount)$") {
                    candidate = card(pending, number(match[1]), code(match[2]))
                    pending = ""
                } else if let match = captures(line, "^(.*?)\\s+\(amount)$") {
                    let title = captures(match[1], "^(.*?)\\s+\(quantity)$")?[1]
                        ?? match[1].replacingOccurrences(of: #"\s+[-–—:]$"#, with: "", options: .regularExpression)
                    candidate = card(title, number(match[2]), code(match[3]))
                    pending = ""
                } else {
                    pending = card(line, nil, nil)?.title ?? ""
                    candidate = nil
                }
                if let candidate { result.append(candidate) }
            }
            return result
        }
    }

    private static func bankTable(_ source: String) throws -> [Item] {
        var tableError: Error?
        for delimiter: Character in ["\t", ";", ","] where source.contains(delimiter) {
            let table: [[String]]
            do { table = try rows(source, delimiter: delimiter) }
            catch { tableError = error; continue }
            let records = table.map { row in
                Dictionary(uniqueKeysWithValues: row.enumerated().map { ($0.offset, NativePurchaseXLSX.Cell.text($0.element)) })
            }
            if let items = try bankRows(records) { return items }
        }
        if let tableError { throw tableError }
        throw bankHeaderError
    }

    private static var bankHeaderError: ParseError {
        ParseError("Не удалось найти колонки даты, суммы и описания. Выберите выгрузку из раздела «Операции» Т‑Банка.")
    }

    private static func spreadsheet(_ data: Data) throws -> Review {
        guard !data.isEmpty else { throw ParseError("Файл пуст.") }
        guard data.count <= 5 * 1024 * 1024 else { throw ParseError("Выберите файл размером до 5 МБ.") }
        do {
            var workbook = try NativePurchaseXLSX(data)
            for sheet in workbook.sheets {
                if let items = try bankRows(workbook.rows(in: sheet)) { return try bankReview(items) }
            }
            throw bankHeaderError
        } catch let error as ParseError {
            throw error
        } catch {
            throw ParseError("Не удалось прочитать таблицу XLSX. Попробуйте выгрузку CSV.")
        }
    }

    private static func bankReview(_ items: [Item]) throws -> Review {
        guard items.count <= 1000 else { throw bankLimitError }
        return Review(items: items, duplicates: 0)
    }

    private static var bankLimitError: ParseError {
        ParseError("В выгрузке больше 1000 покупок. Выберите более короткий период.")
    }

    private static func bankRows(_ rows: [NativePurchaseXLSX.Row]) throws -> [Item]? {
        let headers = rows.prefix(20).map { $0.mapValues { field($0.value) } }
        guard let index = headers.firstIndex(where: { header in
            let keys = header.values
            return keys.contains(where: bankDate.contains) && keys.contains(where: (bankProduct + bankDescription).contains)
                && keys.contains(where: (bankAmount + bankDebit).contains)
        }) else { return nil }
        let columns = headers[index].sorted { $0.key < $1.key }
        var items: [Item] = []
        for row in rows.dropFirst(index + 1) {
            var values: [String: String] = [:]
            for (column, name) in columns {
                switch row[column] {
                case let .text(value): values[name] = value
                case let .number(value) where !bankDate.contains(name): values[name] = value
                default: break
                }
            }
            if let item = bankItem(values) { items.append(item) }
            if items.count > 1000 { throw bankLimitError }
        }
        return items
    }

    private static func bankItem(_ record: [String: String]) -> Item? {
        let description = clean(value(record, bankDescription))
        let type = clean(value(record, ["типоперации", "операция", "operationtype", "type", "direction"]))
        let date = clean(value(record, bankDate))
        let category = clean(value(record, ["категория", "category"]))
        guard !date.isEmpty, captures(value(record, statusKeys), failedStatus) == nil,
              !transferMCC.contains(clean(value(record, ["mcc", "мсс"]))),
              ![type, category, description].contains(where: { captures($0, nonPurchase) != nil }) else { return nil }
        let debit = value(record, bankDebit)
        let raw = clean(debit.isEmpty ? value(record, bankAmount) : debit)
            .replacingOccurrences(of: "−", with: "-").replacingOccurrences(of: "–", with: "-")
        let negative = raw.hasPrefix("-") || (raw.hasPrefix("(") && raw.hasSuffix(")"))
        let explicitDebit = !debit.isEmpty || captures(type, #"^(?:покупка|оплата|списание|purchase|payment|debit)(?=$|[^\p{L}])"#) != nil
        guard !raw.hasPrefix("+"), negative || explicitDebit else { return nil }
        let amount = money(raw.trimmingCharacters(in: CharacterSet(charactersIn: "-() ")))
        guard let price = amount.0, price > 0 else { return nil }
        let explicitCurrency = value(record, ["валютаоперации", "валютаплатежа", "transactioncurrency"] + currencyKeys)
        let currency = code(explicitCurrency) ?? amount.1 ?? (explicitCurrency.isEmpty ? "RUB" : nil)
        let title = card(value(record, bankProduct), nil, currency)?.title ?? ""
        guard !description.isEmpty || !title.isEmpty else { return nil }
        let unitPrice = money(value(record, priceKeys)).0
        let named = card(title, explicitCurrency.isEmpty || currency != nil ? unitPrice : nil, currency)
        let operation = Operation(description: String(description.prefix(240)), date: String(date.prefix(24)), amount: price, currency: currency)
        return Item(title: title, minor: named?.minor, currency: currency ?? "RUB", operation: operation)
    }

    private static func bankPDF(_ source: String) -> [Item] {
        let date = #"^(\d{2}\.\d{2}\.\d{4})(?:\s+\d{2}:\d{2}(?::\d{2})?)?(?:\s+\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)?\s+"#
        let debit = "(?:^|\\s)([-−–]\\s*\(numberPattern))\\s*(\(currencyPattern))(?=$|\\s)"
        return source.split(separator: "\n").compactMap { raw in
            let line = clean(String(raw))
            guard let dated = captures(line, date) else { return nil }
            let row = String(line.dropFirst(dated[0].count))
            guard let signed = captures(row, debit), let span = row.range(of: signed[0]) else { return nil }
            let before = clean(String(row[..<span.lowerBound]))
            let after = clean(String(row[span.upperBound...]).replacingOccurrences(
                of: "^(?:\\s*[-−–]\\s*\(numberPattern)\\s*\(currencyPattern)\\s*)+", with: "", options: [.regularExpression, .caseInsensitive]))
                .replacingOccurrences(of: #"^(?:[*•]+\s*\d{4}|\d{4})(?=\s|$)\s*"#, with: "", options: .regularExpression)
            let description = before.rangeOfCharacter(from: .letters) != nil ? before : after
            guard description.rangeOfCharacter(from: .letters) != nil else { return nil }
            return bankItem(["дата": dated[1], "сумма": signed[1], "валюта": signed[2], "описание": description])
        }
    }
}
