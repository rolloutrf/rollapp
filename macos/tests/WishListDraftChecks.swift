import Foundation

@main
struct WishListDraftChecks {
    static func main() throws {
        let list = MacWishList(id: "list", title: "Список", description: nil, space: "products", privacy: "followers")
        let edit = MacWishListDraft.editing(list, in: .products, title: "Список", description: "", visibility: .followers)
        let create = MacWishListDraft.editing(nil, in: .places, title: "Список", description: "", visibility: nil)
        let sharing = MacWishListDraft.editing(list, in: .products, title: "Список", description: "", visibility: .link)
        let encoder = JSONEncoder()
        func payload(_ draft: MacWishListDraft) throws -> [String: String] {
            try JSONDecoder().decode([String: String].self, from: encoder.encode(draft))
        }
        let editing = try payload(edit)
        precondition(editing == ["title": "Список", "description": ""],
                     "Editing metadata must not change visibility or space.")
        let creating = try payload(create)
        precondition(creating["privacy"] == "private" && creating["space"] == "places",
                     "A new list must use explicit privacy and the selected space.")
        let changed = try payload(sharing)
        precondition(changed["privacy"] == "link" && changed["space"] == nil,
                     "Only an explicit choice should update a list's visibility.")
        let unchanged = MacWishDraft.editedMemberships(original: ["technical", "first"], selected: ["first"],
                                                       editableIDs: ["first", "second"])
        precondition(unchanged == nil, "An unchanged list selection must be omitted from the edit.")
        let reassigned = MacWishDraft.editedMemberships(original: ["technical", "first"], selected: ["second"],
                                                        editableIDs: ["first", "second"])
        precondition(reassigned == ["technical", "second"], "Edits must preserve memberships outside the picker.")
        let price = try MacWishDraft.parsedPrice("12,50")
        precondition(price == Decimal(string: "12.5"), "A decimal comma must be accepted.")
        var wish = MacWishDraft(title: "Желание", description: "", url: "", space: nil, listIds: nil, privacy: nil)
        let unchangedPrice = try JSONSerialization.jsonObject(with: encoder.encode(wish)) as? [String: Any]
        precondition(unchangedPrice?["price"] == nil)
        wish.changesPrice = true
        let clearedPrice = try JSONSerialization.jsonObject(with: encoder.encode(wish)) as? [String: Any]
        precondition(clearedPrice?["price"] is NSNull, "Clearing must send an explicit JSON null.")
        precondition(MacWishDraft.editedPrivacy(isPrivate: true, original: nil, creating: true) == "private")
        precondition(MacWishDraft.editedPrivacy(isPrivate: false, original: "inherit", creating: false) == nil)
        precondition(MacWishDraft.editedPrivacy(isPrivate: false, original: "private", creating: false) == "inherit")
        precondition(MacWishDraft.editedPrivacy(isPrivate: true, original: "inherit", creating: false) == "private")
        let leapDay = MacWishEventDate.date(from: "2028-02-29")
        precondition(leapDay.map(MacWishEventDate.key(from:)) == "2028-02-29")
        precondition(MacWishEventDate.date(from: "2027-02-29") == nil)
        wish.changesEventDate = true
        let clearedDate = try JSONSerialization.jsonObject(with: encoder.encode(wish)) as? [String: Any]
        precondition(clearedDate?["eventDate"] is NSNull)
        precondition(MacWishDraft.editedFundraisingURL("https://example.com", original: "https://example.com") == nil)
        wish.fundraisingUrl = MacWishDraft.editedFundraisingURL("", original: "https://example.com")
        let clearedFundraiser = try JSONSerialization.jsonObject(with: encoder.encode(wish)) as? [String: Any]
        precondition(clearedFundraiser?["fundraisingUrl"] as? String == "")
        precondition(MacWishDraft.isCompleteWebAddress("https://example.com/wish"))
        precondition(!MacWishDraft.isCompleteWebAddress("https://user@example.com/wish"))
        let board = try JSONDecoder().decode(MacWishlist.self, from: Data("""
        {
          "lists": [
            {"id":"general","title":"Мои желания","description":"Всё, чему я буду рад","space":"products"},
            {"id":"places","title":"СПА","space":"places"},
            {"id":"work","title":"Работа","space":"products"},
            {"id":"life","title":"Лайфстайл","space":"products"}
          ],
          "wishes": [
            {"id":"first","title":"A","status":"active","space":"places","listIds":["places"]},
            {"id":"second","title":"B","status":"fulfilled","space":"products","listIds":["places"],"sale":{"active":true}},
            {"id":"outside","title":"C","status":"active","space":"products","listIds":["work"],"previewImageUrl":"/images/a.png"}
          ],
          "groups": [{"id":"bath","listId":"places","space":"places","title":"Бани","wishIds":["second","first","outside"]}]
        }
        """.utf8))
        precondition(board.selectedList(in: .places, requested: "work") == "places")
        precondition(board.selectedList(in: .products, requested: nil) == "life")
        let grouped = board.entries(in: .places, listID: "places")
        precondition(grouped.count == 1)
        if case let .group(group, wishes) = grouped[0] {
            precondition(group.name == "Бани" && wishes.map(\.id) == ["second", "first"])
            precondition(wishes.first?.badge == "Продаю")
        } else {
            preconditionFailure("A group must replace its visible cards once, in authored order.")
        }
        precondition(board.wishes(in: .products, listID: "work").first?.cover == "/images/a.png")
        print("PASS macOS Wishlist list metadata preserves existing visibility and space")
        print("PASS macOS Wish list edits preserve memberships outside the picker")
        print("PASS macOS visible Wishlist grouping, selection and previews")
    }
}
