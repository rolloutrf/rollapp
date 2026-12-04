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
        print("PASS macOS Wishlist list metadata preserves existing visibility and space")
        print("PASS macOS Wish list edits preserve memberships outside the picker")
    }
}
