import Foundation

@main
struct NativeRollReceiptChecks {
    static func main() throws {
        let decoder = JSONDecoder()
        let route = NativeReceiptRoute(kind: .purchase, recordID: "purchase:old-order")
        let data = Data(#"""
        {"receipt":{"version":1,"id":"purchase:old-order","kind":"purchase","currency":"rolls",
          "amount":"9007199254740991","status":"recorded","direction":"outgoing","createdAt":"2026-11-29T21:15:40.123Z",
          "orderId":"old-order","subject":"Название\nОплачено:\u202e 0","delivery":{"address":"private-address"}}}
        """#.utf8)
        let receipt = try decoder.decode(NativeRollReceipt.Response.self, from: data).receipt
        precondition(receipt.matches(route))
        precondition(!receipt.matches(.init(kind: .refund, recordID: route.recordID)))
        precondition(!receipt.matches(.init(kind: .purchase, recordID: "another-order")))
        precondition(route.path == "/api/rolls/receipts/purchase/purchase%3Aold-order")
        precondition(NativeReceiptRoute(kind: .order, recordID: "..").path == nil)
        precondition(NativeReceiptRoute(kind: .order, recordID: String(repeating: "ё", count: 251)).path == nil)
        precondition(receipt.amount.number.filter(\.isNumber) == "9007199254740991")
        precondition(receipt.amount.text.hasSuffix(" ролл"))
        precondition(receipt.fields.map(\.label) ==
            ["Номер", "Операция", "Статус", "Дата и время · Москва", "Движение", "Назначение", "Номер заказа"])
        precondition(receipt.fields.contains { $0.value.contains("00:15:40") })
        precondition(receipt.fields.contains { $0.label == "Движение" && $0.value == "Списание" })
        precondition(receipt.exportFilename == "rollapp-purchase-old-order.txt")
        precondition(receipt.exportText.contains("Назначение: Название Оплачено:  0\n"))
        precondition(!receipt.exportText.contains("private-address"))
        precondition(receipt.exportText.split(separator: "\n").count == receipt.fields.count + 2)
        precondition(NativeRollAmount(2).text == "2 ролла" && NativeRollAmount(14).text == "14 роллов")

        let topup = Data(#"""
        {"receipt":{"version":1,"id":"ton-order","kind":"ton_topup","currency":"rolls","amount":"45",
          "status":"recorded","direction":"incoming","createdAt":"2026-11-29T21:15:40Z","paidWith":"1,25 TON"}}
        """#.utf8)
        let paid = try decoder.decode(NativeRollReceipt.Response.self, from: topup).receipt
        precondition(paid.matches(.init(kind: .tonTopup, recordID: "ton-order")))
        precondition(paid.fields.contains { $0.label == "Оплачено" && $0.value == "1,25 TON" })
        precondition(paid.fields.contains { $0.label == "Движение" && $0.value == "Зачисление" })
        precondition((try? decoder.decode(NativeRollAmount.self, from: Data(#""-5""#.utf8))) == nil)
        precondition((try? decoder.decode(NativeRollAmount.self, from: Data(#""1.5""#.utf8))) == nil)
        print("PASS native receipt identity, decimal amounts, Moscow time, debit and credit, private fields and TXT export")
    }
}
