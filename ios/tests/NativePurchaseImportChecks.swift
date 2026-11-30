import Foundation

@main
struct NativePurchaseImportChecks {
    static func main() throws {
        typealias Parser = NativePurchaseImportParser
        let text = """
        Кассовый чек №1
        Кофе сорта арабика
        2 шт. × 390,25 ₽ = 780,50 ₽
        Фильтр — 1 230,50 ₽
        Итого 2011,00 ₽
        Кассовый чек №2
        Возврат прихода
        Кофе без кофеина 390,25 ₽
        """
        let receipt = try Parser.parse(text, source: .goods)
        precondition(receipt.items.map(\.title) == ["Кофе сорта арабика", "Фильтр"])
        precondition(receipt.items.map(\.minor) == [39_025, 123_050])

        let csv = #"""
        Товар;Валюта;Количество;Сумма позиции;Статус
        "Вода
        ""Родник""";RUB;2;144,50;получен
        "Вода ""Родник""";RUB;1;72,25;получен
        Наушники;USD;1;34,00;отменён
        """#
        let table = try Parser.parse(csv, format: "csv", source: .goods)
        precondition(table.items.count == 1 && table.duplicates == 1)
        precondition(table.items[0].title == "Вода \"Родник\"" && table.items[0].minor == 7225)

        let fiscal = """
        {"document":{"receipt":{"operationType":1,"totalSum":19905,"items":[{"name":"Книга","price":19905}]}}}
        """
        let json = try Parser.parse(fiscal, format: "json", source: .goods)
        precondition(json.items.count == 1 && json.items[0].minor == 19905)
        let returned = try Parser.parse(fiscal.replacingOccurrences(of: "Type\":1", with: "Type\":2"), source: .goods)
        precondition(returned.items.isEmpty)

        let bank = """
        Экспорт операций
        Дата операции;Сумма операции;Валюта операции;Описание;Тип операции;Статус;MCC;Товар;Цена
        13.11.2026;-1200,25;RUB;Книжный магазин;Покупка;Выполнен;5942;;
        13.11.2026;-800,25;USD;Магазин;Покупка;Выполнен;5942;Словарь;15,54
        13.11.2026;+1000;RUB;Пополнение;Пополнение;Выполнен;5942;;
        13.11.2026;-1000;RUB;Перевод;Списание;Выполнен;4829;;
        13.11.2026;-1000;RUB;Магазин;Покупка;Отклонено;5942;;
        """
        let statement = try Parser.parse(bank, format: "csv", source: .bank)
        precondition(statement.items.count == 2)
        precondition(statement.items[0].title.isEmpty && statement.items[0].minor == nil)
        precondition(statement.items[0].operation?.description == "Книжный магазин")
        precondition(statement.items[1].title == "Словарь" && statement.items[1].minor == 1554 && statement.items[1].currency == "USD")
        var utf16 = Data([0xFF, 0xFE])
        utf16.append(Data(bank.utf16.flatMap { [UInt8(truncatingIfNeeded: $0), UInt8(truncatingIfNeeded: $0 >> 8)] }))
        let encoded = try Parser.read(utf16, format: "tsv", source: .bank)
        precondition(encoded.items.count == 2)

        let webFixture = URL(fileURLWithPath: CommandLine.arguments[1])
        let fixtureDirectory = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        let webWorkbook = try Data(contentsOf: webFixture)
        let webReview = try Parser.read(webWorkbook, format: "xlsx", source: .bank)
        precondition(webReview.items.count == 1)
        let webItem = webReview.items[0]
        precondition(webItem.title.isEmpty && webItem.minor == nil)
        precondition(webItem.operation?.description == "Книжный магазин")
        precondition(webItem.operation?.date == "09.11.2026")
        precondition(webItem.operation?.amount == Decimal(string: "1279.95"))

        let formats = try Data(contentsOf: fixtureDirectory.appendingPathComponent("formats.xlsx"))
        let formatsReview = try Parser.read(formats, format: "xlsx", source: .bank)
        precondition(formatsReview.items.count == 2)
        let formattedItem = formatsReview.items[0]
        precondition(formattedItem.title == "Ежедневник" && formattedItem.minor == 1275 && formattedItem.currency == "USD")
        precondition(formattedItem.operation?.description == "Книжный склад & магазин")
        precondition(formattedItem.operation?.date == "2026-11-09")
        precondition(formattedItem.operation?.amount == Decimal(string: "1399.5"))
        precondition(formatsReview.items[1].operation?.date == "2026-11-08")

        for (filename, message) in [("external.xlsx", "XLSX"), ("doctype.xlsx", "XLSX"), ("oversized-history.xlsx", "1000")] {
            let workbook = try Data(contentsOf: fixtureDirectory.appendingPathComponent(filename))
            do {
                _ = try Parser.read(workbook, format: "xlsx", source: .bank)
                preconditionFailure("Expected rejection for \(filename)")
            } catch {
                precondition(error.localizedDescription.contains(message), error.localizedDescription)
            }
        }
        do {
            _ = try Parser.read(Data(webWorkbook.dropLast()), format: "xlsx", source: .bank)
            preconditionFailure("Truncated archives must fail")
        } catch {
            precondition(error.localizedDescription.contains("XLSX"))
        }
        do {
            _ = try Parser.read(webWorkbook, format: "xlsx", source: .goods)
            preconditionFailure("XLSX is supported by the statement flow")
        } catch {
            precondition(error.localizedDescription.contains("TXT"))
        }

        let signed = """
        13.11.2026 12:10 Книжный магазин −1200,25 ₽
        13.11.2026 14:15 +225,20 ₽ Магазин
        14.11.2026 −1000 ₽ Перевод между счетами
        """
        let pdfText = try Parser.parse(signed, format: "pdf", source: .bank)
        precondition(pdfText.items.count == 1)
        precondition(pdfText.items.first?.operation?.description == "Книжный магазин")

        do {
            _ = try Parser.parse("Товар;Цена\n\"Книга;200", format: "csv", source: .goods)
            preconditionFailure("Unclosed quotes must fail")
        } catch {
            precondition(error.localizedDescription.contains("кавычки"))
        }
        do {
            let tooMany = (0...100).map { "Товар \($0) 1,00 ₽" }.joined(separator: "\n")
            _ = try Parser.parse(tooMany, source: .goods)
            preconditionFailure("More than 100 goods must fail")
        } catch {
            precondition(error.localizedDescription.contains("100"))
        }
        print("PASS native receipt text, CSV, JSON, PDF, UTF-16 and XLSX parsing, selection inputs and limits")
    }
}
