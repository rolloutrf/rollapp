import Foundation

func expect(_ actual: String, _ expected: String, _ message: String) {
    if actual != expected {
        FileHandle.standardError.write(Data("FAIL \(message)\nexpected \(expected.debugDescription)\nactual \(actual.debugDescription)\n".utf8))
        exit(1)
    }
}

@main
struct NativeProseSourceChecks {
    static func main() {
        let fixture = "# Миссия\n\n**Привет** от _мира_\n\n> строка\n- [x] готово\n\n```swift\n**literal**\n\n```\n\n| a | b |\n<img data-inline-figure data-x=\"1\">"
        var source = NativeProseSource(fixture)
        expect(source.markdown, fixture, "exact roundtrip")
        expect(source.display, "Миссия\n\nПривет от мира\n\nстрока\n☑ готово\n\n```swift\n**literal**\n\n```\n\n| a | b |\n<img data-inline-figure data-x=\"1\">", "style projection")
        let range = (source.display as NSString).range(of: "рив")
        let update = source.replace(range, with: "РИВ")
        expect(source.markdown, fixture.replacingOccurrences(of: "Привет", with: "ПРИВет"), "edit inside bold with markup")
        expect(String(update.selection.location), String(range.location + 3), "caret inside bold")
        let markSelection = (source.display as NSString).range(of: "мира")
        precondition(source.format(markSelection, mark: .bold) != nil)
        expect(source.markdown, fixture.replacingOccurrences(of: "Привет", with: "ПРИВет").replacingOccurrences(of: "_мира_", with: "**_мира_**"), "same selected letters and nested formatting")
        precondition(source.format(markSelection, mark: .bold) != nil)
        expect(source.display, "Миссия\n\nПРИВет от мира\n\nстрока\n☑ готово\n\n```swift\n**literal**\n\n```\n\n| a | b |\n<img data-inline-figure data-x=\"1\">", "no visible changes")

        var unicode = NativeProseSource("**семья 👩🏽‍💻**\n\nветка")
        let emoji = (unicode.display as NSString).range(of: "👩🏽‍💻")
        _ = unicode.replace(emoji, with: "🙂")
        expect(unicode.markdown, "**семья 🙂**\n\nветка", "Unicode and exact unaffected source")
        var across = NativeProseSource("**one** two\n\n## **three** four\n\n!!!")
        let display = across.display as NSString
        let start = display.range(of: "ne").location
        let end = display.range(of: "thr").location + 3
        _ = across.replace(NSRange(start..<end), with: "X")
        expect(across.markdown, "**o**X**ee** four\n\n!!!", "spanning Markdown releases selected parts")
        var fence = NativeProseSource("x\n**bold**\n\n```\n**code**")
        _ = fence.replace(NSRange(location: 0, length: 1), with: "```md")
        expect(fence.display, "```md\n**bold**\n\n```\ncode", "incremental fence projection")
        var protected = NativeProseSource("**keep**\n\n<figure data-inline-figure=\"1\">\n<table>...\n")
        let old = protected.markdown
        precondition(protected.format((protected.display as NSString).range(of: "figure"), mark: .bold) == nil)
        expect(protected.markdown, old, "unsupported fragments stay exact")
        var heading = NativeProseSource("Заголовок — ещё")
        let title = (heading.display as NSString).range(of: "Заголовок")
        let changed = heading.setBlock(in: title, role: .heading(2))
        precondition(changed?.selection == title)
        expect(heading.markdown, "## Заголовок — ещё", "heading changes style without losing selection or text")
        let list = heading.setBlock(in: title, role: .list)
        precondition(list?.selection == NSRange(location: title.location + 2, length: title.length))
        expect(heading.display, "• Заголовок — ещё", "list marker repositions selection")

        let card = ["| A | B |", "| --- | --- |", "| x | y |",
                    "- [ ] Снаружи", "~~~", "- [ ] Пример", "~~~"]
        let blocks = NativeProseSource.sourceBlocks(card)
        precondition(blocks.map(\.range) == [0..<3, 3..<4, 4..<5, 5..<6, 6..<7])
        precondition(blocks[0].line.table != nil && blocks[1].line.role == .check(false))
        precondition(blocks[2].line.fenceOut == "~~~" && blocks[3].line.fenceIn == "~~~"
                     && blocks[4].line.fenceOut == nil)

        checkLinks()
        checkAppendedQuestions()
        checkSlashCommands()
        checkTables()
        checkImages()
        checkImageTransfer()
        checkNestedMedia()
        checkStructuredLists()
        checkMarkdownListImages()
        checkMultilineMarkdownListImages()
        checkPreservedListBlocks()
        checkLiteralCodeEdits()
        print("PASS native Markdown projection, links, tables, nested lists, images, captions, UTF-16 selections, and preserved source")
    }

    private static func checkAppendedQuestions() {
        let previous = "### Старый вопрос\n\n**Ответ**\n\n| Колонка |\n| --- |\n| Значение |"
        var source = NativeProseSource(previous)
        let table = source.lines.last?.tableID
        let edit = source.appendQuestion()!
        precondition(table != nil && source.lines[edit.updated.lowerBound].tableID == table)
        precondition(source.lines[source.line(at: edit.selection.location).index].role == .heading(3))
        let title = source.replace(edit.selection, with: "Новый вопрос")
        let next = source.replace(title.selection, with: "\n")
        _ = source.replace(next.selection, with: "Новый ответ")
        expect(source.markdown, previous + "\n\n### Новый вопрос\nНовый ответ\n\n", "question and answer at the end without changing the previous table")

        var empty = NativeProseSource("")
        precondition(empty.appendQuestion()?.selection.location == 0)
        expect(empty.markdown, "### \n\n", "empty document starts with the new question")
        var trailing = NativeProseSource("Ответ\n\n")
        precondition(trailing.appendQuestion() != nil)
        expect(trailing.markdown, "Ответ\n\n### \n\n", "reuse the existing final blank line")
        var code = NativeProseSource("~~~\nкод\n")
        let afterCode = code.appendQuestion()!
        expect(code.markdown, "~~~\nкод\n\n~~~\n\n### \n\n", "append outside an unclosed code fence")
        precondition(code.lines[code.line(at: afterCode.selection.location).index].role == .heading(3))
    }

    private static func checkSlashCommands() {
        func commandRange(_ query: String, in document: NativeProseSource) -> NSRange {
            (document.display as NSString).range(of: query)
        }
        let heading = "**До** /h2 сосед\n\nПосле"
        var source = NativeProseSource(heading)
        let range = commandRange("/h2", in: source)
        expect(source.slashQuery(in: range) ?? "", "h2", "query in the middle of a paragraph")
        let applied = source.applySlash(.heading2, range: range)!
        expect(source.markdown, "## **До**  сосед\n\nПосле", "heading removes only the slash query")
        precondition(applied.selection.location == "До ".utf16.count && applied.selection.length == 0)

        for literal in ["каталог/h2", "`/h2`", "[/h2](/profile)", "```\n/h2\n```"] {
            let document = NativeProseSource(literal)
            precondition(document.slashQuery(in: commandRange("/h2", in: document)) == nil)
        }
        precondition(NativeProseSlashCommand.matching("НУМ СПИСОК", images: true) == [.ordered])
        precondition(NativeProseSlashCommand.matching("фото", images: false).isEmpty)

        var hosted = NativeProseSource("Слева /col справа\n\nПосле")
        precondition(hosted.applySlash(.columns, range: commandRange("/col", in: hosted)) != nil)
        precondition(hosted.lines.compactMap(\.columns).count == 1)
        precondition(hosted.markdown.hasPrefix("Слева  справа\n\n") && hosted.markdown.hasSuffix("После"))

        var divider = NativeProseSource("/divider")
        let separated = divider.applySlash(.divider, range: commandRange("/divider", in: divider))!
        expect(divider.markdown, "---\n\n", "divider uses canonical Markdown")
        precondition(divider.lines[0].role == .divider && separated.selection.location == divider.display.utf16.count)
        var code = NativeProseSource("/code **example**")
        let coded = code.applySlash(.code, range: commandRange("/code", in: code))!
        expect(code.markdown, "```\n example\n```", "code uses the visible characters of the selected paragraph")
        precondition(coded.selection.location == 4)

        var imageDocument = NativeProseSource("**До** /фото после")
        let image = NativeProseImage.applying(.init(address: "/api/media/slash", alt: "Фото"))!
        precondition(imageDocument.applySlash(.image, range: commandRange("/фото", in: imageDocument), image: image) != nil)
        precondition(imageDocument.lines.compactMap(\.image).count == 1 && imageDocument.markdown.hasPrefix("**До**  после"))

        var actions = NativeProseSource("До\n\n**Дело** /duplicate\n\nПосле /delete")
        precondition(actions.applySlash(.duplicate, range: commandRange("/duplicate", in: actions)) != nil)
        expect(actions.markdown, "До\n\n**Дело** \n\n**Дело** \n\nПосле /delete", "duplicate keeps the styled block without the command")
        precondition(actions.applySlash(.delete, range: commandRange("/delete", in: actions)) != nil)
        expect(actions.markdown, "До\n\n**Дело** \n\n**Дело** \n", "delete removes only its own block")
    }

    private static func checkStructuredLists() {
        let anchor = #"<p data-block-color="blue"></p>"#
        let sibling = #"<li data-block-color="red"><p><a href="/profile" title="">Сосед</a></p></li>"#
        let task = #"<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Готово</p></li></ul>"#
        let listHTML = #"<ul><li><p><strong>Родитель</strong></p><ol start="3" type="i"><li>"#
            + anchor + task + "</li>\n" + sibling + "</ol></li></ul>"
        let source = NativeProseColumns.marker + listHTML + "</div>"
        var document = NativeProseSource("До\n\n" + source + "\n\nПосле")
        let line = document.lines.first { $0.structuredList != nil }!
        let list = line.structuredList!
        expect(list.source, source, "nested list tags, attributes and whitespace round trip")
        precondition(list.rows.map(\.depth) == [0, 1, 2, 1])
        precondition(list.rows.map(\.marker) == [.text("•"), .text("iii."), .checkbox(true), .text("iv.")])
        let target = list.rows[1].block
        let image = NativeProseImage.applying(.init(address: "/api/media/list", alt: "Схема пункта"))!
        var paragraph = NativeProseSource(target.markdown)
        let inserted = paragraph.insertImage(image, at: .init(location: 0, length: 0))!
        precondition(paragraph.line(at: inserted.selection.location).index == 1)
        let changed = list.replacingBlock(target.id, markdown: paragraph.markdown)!
        expect(changed.markup, listHTML.replacingOccurrences(of: anchor, with: anchor + image.cellMarkup + "<p></p>"),
               "an empty required list paragraph stays before the image, with the caret in its own following paragraph")
        precondition(document.replaceList(changed, id: line.structuredListID!))
        expect(document.markdown, "До\n\n" + changed.source + "\n\nПосле", "edit retains both outer document neighbours")
        precondition(changed.rows[1].id == target.id && changed.rows.last?.id == list.rows.last?.id)
        let loaded = NativeProseList.parse(changed.source)!
        precondition(loaded.rows.count == 6)
        let figure = loaded.rows.first { NativeProseSource($0.block.markdown).lines.first?.image != nil }!
        precondition(figure.depth == 1 && figure.block.editable && figure.marker == nil)
        let updated = NativeProseImage.applying(.init(address: image.address, alt: "Изменено"), to: image)!
        let childEdit = loaded.replacingBlock(figure.id, markdown: updated.source)!
        expect(childEdit.markup, changed.markup.replacingOccurrences(of: image.cellMarkup, with: updated.cellMarkup),
               "metadata edit after reload keeps exactly one figure inside the original item")
        let taskRow = loaded.rows.first { $0.marker == .checkbox(true) }!
        let toggled = loaded.toggling(taskRow.item)!
        expect(toggled.markup, changed.markup.replacingOccurrences(of: "data-checked=\"true\"", with: "data-checked=\"false\""),
               "task toggle updates only the target item")
        precondition(NativeProseSource("```md\n" + source + "\n```").lines.allSatisfy { $0.structuredList == nil })

        let cellHTML = #"<table data-inline-table="true"><tr><td>"# + listHTML + "</td><td><p>Рядом</p></td></tr></table>"
        let table = NativeProseTable.parseHTML(cellHTML)!
        let cell = table.cells[0]
        precondition(cell.blocks[0].editable && cell.blocks[0].markdown == source)
        let tableEdit = table.replacingBlock(cell: cell.id, block: cell.blocks[0].id, markdown: changed.source)!
        expect(tableEdit.source, cellHTML.replacingOccurrences(of: listHTML, with: changed.markup),
               "a list image placed inside a cell keeps the whole list in that cell")

        let columnsHTML = NativeProseColumns.marker
            + #"<div data-type="columns"><div data-type="column" data-column-width="1">"#
            + listHTML + #"</div><div data-type="column" data-column-width="2"><p>Рядом</p></div></div></div>"#
        let columns = NativeProseColumns.parse(columnsHTML)!
        let column = columns.columns[0]
        precondition(column.blocks[0].editable && column.blocks[0].markdown == source)
        let columnEdit = columns.replacingBlock(column: column.id, block: column.blocks[0].id, markdown: changed.source)!
        expect(columnEdit.source, columnsHTML.replacingOccurrences(of: listHTML, with: changed.markup),
               "a list image placed inside a column keeps each list and column boundary")
    }

    private static func checkMarkdownListImages() {
        let image = NativeProseImage.applying(.init(address: "/api/media/list", alt: "Схема"))!
        let second = NativeProseImage.applying(.init(address: "/api/media/list2", alt: "Ещё одна"))!
        let source = """
        Перед списком

        3. **Родитель**
           - [x] [Сосед](/profile)
           - [ ] /image
             + Дочерний
        4. Дальше

        После списка
        """
        var document = NativeProseSource(source)
        expect(document.markdown, source, "an untouched Markdown list keeps the original representation")
        let caret = NSMaxRange((document.display as NSString).range(of: "/image"))
        precondition(document.canInsertImage(at: .init(location: caret, length: 0), replacingCommand: true))
        let edit = document.insertImage(image, at: .init(location: caret, length: 0), replacingCommand: true)!
        let list = document.lines.first { $0.structuredList != nil }!.structuredList!
        let expected = #"<ol start="3"><li><p><strong>Родитель</strong></p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p><a href="/profile" target="_blank" rel="noopener&#32;noreferrer&#32;nofollow" data-inline-link="true">Сосед</a></p></li><li data-type="taskItem" data-checked="false"><p></p>"#
            + image.cellMarkup + "<p></p><ul><li><p>Дочерний</p></li></ul></li></ul></li><li><p>Дальше</p></li></ol>"
        expect(list.markup, expected, "Markdown conversion retains order, nested checkboxes, links and children when adding media")
        expect(document.markdown, "Перед списком\n\n" + list.source + "\n\nПосле списка", "outside source and separators are exact")
        let focus = edit.listFocus!
        precondition(document.listRange(id: focus.list)?.upperBound == edit.selection.location)
        let editedRow = list.rows.first { $0.id == focus.block }!
        let edited = NativeProseSource(editedRow.block.markdown)
        precondition(edited.line(at: focus.selection.location).index == 1)
        precondition(NativeProseList.parse(list.source)?.rows.map(\.depth) == [0, 1, 1, 1, 1, 2, 0])

        let legacy = "Первый абзац\n\n- **оставить** удалить [ссылку](/keep)\n- Второй пункт\n\nВторой абзац"
        var paste = NativeProseSource(legacy)
        let removal = (paste.display as NSString).range(of: "удалить")
        let changed = paste.transferImages([image, second], at: removal)!
        let markup = paste.lines.first { $0.structuredList != nil }!.structuredList!.markup
        precondition(markup.contains("<strong>оставить</strong>&#32;</p>" + image.cellMarkup + second.cellMarkup))
        precondition(markup.contains(#"<a href="/keep" target="_blank" rel="noopener&#32;noreferrer&#32;nofollow" data-inline-link="true">ссылку</a></p></li><li><p>Второй&#32;пункт</p></li>"#), markup)
        precondition(changed.listFocus != nil && !paste.markdown.contains("удалить"))
        for protected in [
            "- Первый\n  > > цитата\n  - /image",
            "- Первый\n- ## Заголовок\n- /image",
            "```md\n- /image\n```",
            "Обычный текст\n3. /image",
        ] {
            let text = NativeProseSource(protected)
            let insertion = NSMaxRange((text.display as NSString).range(of: "/image"))
            precondition(!text.canInsertImage(at: .init(location: insertion, length: 0), replacingCommand: true))
            expect(text.markdown, protected, "ambiguous or literal list content retains its source")
        }
    }

    private static func checkMultilineMarkdownListImages() {
        let image = NativeProseImage.applying(.init(address: "/api/media/notes", alt: "Схема"))!
        let raw = "До\n\n3. **Первый** абзац\n   [ссылка](/keep)\nленивый перенос  \n   После разрыва\n\n   /image\n\n   - [x] Дочерний\n     Продолжение\n\n   Последний абзац\n4. Сосед\n\nПосле"
        var document = NativeProseSource(raw)
        let command = NSMaxRange((document.display as NSString).range(of: "/image"))
        let edit = document.insertImage(image, at: .init(location: command, length: 0), replacingCommand: true)!
        let list = document.lines.first { $0.structuredList != nil }!.structuredList!
        let link = #"<a href="/keep" target="_blank" rel="noopener&#32;noreferrer&#32;nofollow" data-inline-link="true">ссылка</a>"#
        let first = #"<ol start="3"><li><p><strong>Первый</strong>&#32;абзац&#10;"# + link + "&#10;ленивый&#32;перенос<br/>После&#32;разрыва</p>"
        let remaining = #"<p></p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Дочерний&#10;Продолжение</p></li></ul><p>Последний&#32;абзац</p></li><li><p>Сосед</p></li></ol>"#
        expect(list.markup, first + image.cellMarkup + remaining,
               "a separate Markdown paragraph becomes an image and its following paragraph within the same item")
        expect(document.markdown, "До\n\n" + list.source + "\n\nПосле", "neighbour paragraphs stay byte exact")
        precondition(edit.listFocus != nil && NativeProseList.parse(list.source)?.rows.contains { $0.marker == .checkbox(true) } == true)

        var selection = NativeProseSource("- До **удали**\n  [эту часть](/old) и _оставь_\n\n  Другой абзац\n- Сосед")
        let visible = selection.display as NSString
        let lower = visible.range(of: "удали").location
        let upper = NSMaxRange(visible.range(of: "эту часть"))
        let across = NSRange(lower..<upper)
        precondition(selection.canTransferImages(at: across))
        let different = NSRange(lower..<NSMaxRange(visible.range(of: "Другой абзац")))
        precondition(!selection.canTransferImages(at: different))
        let change = selection.transferImages([image], at: across)!
        let html = selection.lines.first { $0.structuredList != nil }!.structuredList!.markup
        precondition(change.listFocus != nil && html.contains("<p>До&#32;</p>" + image.cellMarkup), html)
        precondition(html.contains("<em>оставь</em></p><p>Другой&#32;абзац</p></li><li><p>Сосед</p></li>"), html)
        precondition(!html.contains("/old") && !html.contains("удали"), html)

        let ambiguous = "- Родитель\n  > цитата\n  продолжение"
        let protected = NativeProseSource(ambiguous)
        let continuation = (protected.display as NSString).range(of: "продолжение")
        precondition(!protected.canTransferImages(at: continuation))
        expect(protected.markdown, ambiguous, "a protected structural child cannot be flattened into plain paragraphs")
    }

    private static func checkPreservedListBlocks() {
        let image = NativeProseImage.applying(.init(address: "/api/media/notes", alt: "Схема между блоками"))!
        let raw = [
            "До", "", "- Родитель", "",
            "  > **Цитата**", "  > продолжение", "  >", "  > Отдельный абзац", "",
            "  ```swift", "  let tag = \"<b>&\"", "    let spaces = 1", "    ", "  ```", "",
            "      /image", "      - [x] строка", "",
            "  /image", "", "  - [x] Дочерний", "- Сосед", "", "После"
        ].joined(separator: "\n")
        let code = "let tag = \"<b>&\"\n  let spaces = 1\n  "
        var document = NativeProseSource(raw)
        let displayed = document.display as NSString
        let inCode = NSMaxRange(displayed.range(of: "let spaces = 1"))
        precondition(!document.canTransferImages(at: .init(location: inCode, length: 0)))
        let caret = NSMaxRange(displayed.range(of: "/image", options: .backwards))
        let edit = document.insertImage(image, at: .init(location: caret, length: 0), replacingCommand: true)!
        let list = document.lines.first { $0.structuredList != nil }!.structuredList!
        let quote = "<blockquote><p><strong>Цитата</strong>&#10;продолжение</p><p>Отдельный&#32;абзац</p></blockquote>"
        let fenced = #"<pre data-language="swift">"# + NativeProseHTML.escape(code) + "</pre>"
        let indented = "<pre>" + NativeProseHTML.escape("/image\n- [x] строка") + "</pre>"
        let children = #"<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Дочерний</p></li></ul></li><li><p>Сосед</p></li></ul>"#
        expect(list.markup, "<ul><li><p>Родитель</p>" + quote + fenced + indented + image.cellMarkup + "<p></p>" + children,
               "quote, explicit and indented code, image and child list retain their order")
        expect(document.markdown, "До\n\n" + list.source + "\n\nПосле", "both surrounding paragraphs stay exact")
        precondition(edit.listFocus != nil)
        let loaded = NativeProseList.parse(list.source)!
        precondition(loaded.rows.map(\.block).compactMap(\.codeText) == [code, "/image\n- [x] строка"])
        let readableQuote = loaded.rows.first { $0.block.markup == quote }!.block
        precondition(!readableQuote.editable)
        expect(NativeProseSource(readableQuote.markdown).display, "Цитата\nпродолжение\n\nОтдельный абзац",
               "native quote retains multiple paragraphs without visible raw tags")

        let firstQuote = "- > Цитата\n  > с продолжением\n\n  /image\n- Сосед"
        var initial = NativeProseSource(firstQuote)
        let initialCaret = NSMaxRange((initial.display as NSString).range(of: "/image"))
        precondition(initial.insertImage(image, at: .init(location: initialCaret, length: 0), replacingCommand: true) != nil)
        precondition(initial.markdown.contains("<li><p></p><blockquote><p>Цитата&#10;с&#32;продолжением</p></blockquote>" + image.cellMarkup))

        let tableSource = #"<table data-inline-table="true"><tr><td>"# + quote + fenced + "</td></tr></table>"
        let table = NativeProseTable.parseHTML(tableSource)!
        precondition(table.cells[0].blocks[1].codeText == code)
        precondition(table.cells[0].blocks[0].markdown == readableQuote.markdown)
        expect(table.source, tableSource, "quote and code are projected without rewriting the stored cell")
    }

    private static func checkLiteralCodeEdits() {
        let original = "let tag = \"<b>&\"\n\tprint(tag)  "
        var source = NativeProseSource(original, literal: true)
        let cursor = NSRange(location: source.display.utf16.count, length: 0)
        let pasted = "\n\n  **текст** [ссылка](/example)\n  /image\n```"
        let edit = source.replace(cursor, with: pasted)
        let revised = original + pasted
        expect(source.display, revised, "literal editor shows exact whitespace, rich syntax and fences")
        expect(source.markdown, revised, "literal source preserves edits without parsing Markdown")
        precondition(edit.selection == NSRange(location: revised.utf16.count, length: 0))
        precondition(source.lines.allSatisfy { $0.role == .literal })
        let literalText = (source.display as NSString).range(of: "текст")
        precondition(source.format(literalText, mark: .bold) == nil && source.linkIntent(at: literalText) == nil)
        let slash = NSMaxRange((source.display as NSString).range(of: "/image"))
        precondition(!source.canInsertImage(at: .init(location: slash, length: 0), replacingCommand: true))
        precondition(!source.canTransferImages(at: literalText))

        let heading = #"<pre data-block-color="blue_background" data-language="swift">"#
        let originalBlock = heading + NativeProseHTML.escape(original) + "</pre>"
        let changedBlock = heading + NativeProseHTML.escape(revised) + "</pre>"
        let neighbor = "<p><strong>Сосед</strong></p>"
        let list = NativeProseList.parse(NativeProseColumns.marker + "<ul><li>" + neighbor + originalBlock + "</li></ul></div>")!
        let listCode = list.rows[1].block
        precondition(listCode.editable && listCode.markdown == original)
        let editedList = list.replacingBlock(listCode.id, markdown: revised)!
        expect(editedList.source, list.source.replacingOccurrences(of: originalBlock, with: changedBlock),
               "editing a list code block retains its language, color, item and text neighbor")
        precondition(editedList.rows[1].id == listCode.id)
        precondition(NativeProseList.parse(editedList.source)?.rows[1].block.codeText == revised)

        let rawColumns = NativeProseColumns.marker + #"<div data-type="columns"><div data-type="column" data-column-width="1">"#
            + originalBlock + #"</div><div data-type="column" data-column-width="2">"# + neighbor + "</div></div></div>"
        let columns = NativeProseColumns.parse(rawColumns)!
        let column = columns.columns[0]
        let editedColumns = columns.replacingBlock(column: column.id, block: column.blocks[0].id, markdown: revised)!
        expect(editedColumns.source, rawColumns.replacingOccurrences(of: originalBlock, with: changedBlock),
               "editing a column code block keeps the other column and the original start tag")
        precondition(NativeProseColumns.parse(editedColumns.source)?.columns[0].blocks[0].codeText == revised)

        let rawTable = #"<table data-inline-table="true"><tr><td>"# + originalBlock + "</td><td>" + neighbor + "</td></tr></table>"
        let table = NativeProseTable.parseHTML(rawTable)!
        let cell = table.cells[0]
        precondition(cell.blocks[0].editable && cell.blocks[0].markdown == original)
        let editedTable = table.replacingBlock(cell: cell.id, block: cell.blocks[0].id, markdown: revised)!
        expect(editedTable.source, rawTable.replacingOccurrences(of: originalBlock, with: changedBlock),
               "editing a table code block keeps the original cell projection and neighbor")
        precondition(NativeProseTable.parseHTML(editedTable.source)?.cells[0].blocks[0].codeText == revised)
        let emptyTable = table.replacingBlock(cell: cell.id, block: cell.blocks[0].id, markdown: "")!
        precondition(emptyTable.source.contains(heading + "</pre>"))
        precondition(NativeProseTable.parseHTML(emptyTable.source)?.cells[0].blocks[0].codeText == "")
    }

    private static func checkImageTransfer() {
        let first = NativeProseImage.applying(.init(address: "/api/media/one", alt: "Первое"))!
        let second = NativeProseImage.applying(.init(address: "/api/media/two", alt: "Второе"))!
        let input = "До 👩🏽‍💻 **привет** и [цель](/profile)\n\nПосле"
        var document = NativeProseSource(input)
        let range = (document.display as NSString).range(of: "ив")
        let transfer = document.transferImages([first, second], at: range)!
        expect(document.markdown, "До 👩🏽‍💻 **пр**\n\n" + first.source + "\n\n" + second.source +
              "\n\n**ет** и [цель](/profile)\n\nПосле", "batch keeps native text fragments, original marks and adjacent links")
        precondition(document.lines.filter { $0.image != nil }.compactMap { $0.image?.address } == [first.address, second.address])
        precondition(document.lines[document.line(at: transfer.selection.location).index].source.isEmpty)
        _ = document.replace(transfer.selection, with: "Следом")
        precondition(document.markdown.contains(second.source + "\nСледом\n**ет** и [цель](/profile)"))

        var heading = NativeProseSource("## **Первая часть**")
        let headingRange = (heading.display as NSString).range(of: "часть")
        precondition(heading.transferImages([first], at: .init(location: headingRange.location, length: 0)) != nil)
        expect(heading.markdown, "## <span data-inline-rich><strong>Первая&#32;</strong></span>\n\n" +
            first.source + "\n\n## **часть**", "heading fragments preserve the authored role and styled space")
        var between = NativeProseSource("Первая строка\n\nВторая строка")
        let blank = "Первая строка\n".utf16.count
        let drop = between.transferImages([first], at: .init(location: blank, length: 0))!
        expect(between.markdown, "Первая строка\n\n" + first.source + "\n\nВторая строка",
            "drop on the blank line leaves a paragraph boundary on both sides")
        precondition(between.lines[between.line(at: drop.selection.location).index].source.isEmpty)
        let protected = NativeProseSource("### Заголовок\n\n```\nданные\n```")
        precondition(!protected.canTransferImages(at: (protected.display as NSString).range(of: "данные")))
        precondition(!NativeProseSource("Подпись", inlineOnly: true)
            .canTransferImages(at: .init(location: 0, length: 0)))

        let rows = NativeProseSource("До\n\n| Имя | Ссылка |\n| :- | -: |\n| **Ряд** | [Сайт](/profile) |\n\nПосле")
        let table = rows.lines.first { $0.tableID != nil }!.table!
        let target = table.cell(at: .init(row: 1, column: 0))!
        let paragraph = target.blocks[0]
        var cell = NativeProseSource(paragraph.markdown)
        precondition(cell.transferImages([first, second], at: .init(location: 1, length: 0)) != nil)
        let changed = table.replacingBlock(cell: target.id, block: paragraph.id, markdown: cell.markdown)!
        precondition(changed.source.contains("<p><strong>Р</strong></p>" + first.cellMarkup + second.cellMarkup +
            "<p></p><p><strong>яд</strong></p>"))
        let reload = NativeProseTable.parseHTML(changed.source)!
        let peer = reload.cell(at: .init(row: 1, column: 1))!
        precondition(peer.alignment == .right)
        precondition(peer.blocks.first?.markdown.contains("/profile") == true)
        precondition(reload.cell(at: .init(row: 1, column: 0))!.blocks.filter {
            NativeProseImage.canonical($0.markdown) != nil
        }.count == 2)
    }

    private static func checkNestedMedia() {
        let initial = NativeProseColumns.marker +
            #"<div data-type="columns"><div data-type="column" data-column-width="1"><p data-block-color="red"><strong>Левый</strong></p></div><div data-type="column" data-column-width="2"><p><em>Правый</em></p></div></div></div>"#
        let columns = NativeProseColumns.parse(initial)!
        let left = columns.columns[0]
        var editor = NativeProseSource(left.blocks[0].markdown)
        let image = NativeProseImage.applying(.init(address: "/api/media/diagram", alt: "Схема"))!
        let secondImage = NativeProseImage.applying(.init(address: "/api/media/another", alt: "Вторая"))!
        let change = editor.transferImages([image, secondImage], at: .init(location: 3, length: 0))!
        precondition(editor.lines[editor.line(at: change.selection.location).index].source.isEmpty)
        let inserted = columns.replacingBlock(column: left.id, block: left.blocks[0].id, markdown: editor.markdown)!
        precondition(inserted.source.contains(#"<p data-block-color="red"><strong>Лев</strong></p>"# +
            image.cellMarkup + secondImage.cellMarkup + "<p></p><p><strong>ый</strong></p>"))
        expect(inserted.columns[1].markup, columns.columns[1].markup, "column insertion keeps the adjacent column byte-exact")
        let reload = NativeProseColumns.parse(inserted.source)!
        let target = reload.columns[0]
        let block = target.blocks.first { NativeProseSource($0.markdown).lines.first?.image?.address == image.address }!
        precondition(block.editable)
        let captioned = image.settingCaption("**Подпись**")!
        let adjusted = reload.replacingBlock(column: target.id, block: block.id, markdown: captioned.source)!
        precondition(adjusted.source.contains(captioned.cellMarkup + secondImage.cellMarkup))

        let table = NativeProseTable.parseHTML(#"<table data-inline-table="true"><tr><td><p>Левая</p>"# +
            captioned.cellMarkup + #"</td><td><p>Правая</p></td></tr></table>"#)!
        let cell = table.cell(at: .init(row: 0, column: 0))!
        let imageBlock = cell.blocks[1]
        precondition(imageBlock.editable)
        let parsed = NativeProseSource(imageBlock.markdown).lines.first!.image!
        let next = NativeProseImage.applying(.init(address: parsed.address, alt: "Новое описание"), to: parsed)!
        let edited = table.replacingBlock(cell: cell.id, block: imageBlock.id, markdown: next.source)!
        expect(edited.source, table.source.replacingOccurrences(of: "Схема", with: NativeProseHTML.escape("Новое описание")),
               "editing an image after reload preserves the original table, rows and caption")
    }

    private static func checkImages() {
        let leaf = #"<img src="/api/media/a" alt="Схема &amp; план" title="" width="75%" height="240" data-height-number="true" data-image-align="right"/>"#
        let figure = NativeProseImage.blockMarker + #"<figure data-type="captionedImage">"# + leaf +
            "<figcaption><strong>Первая строка</strong><br/>и <a href=\"/profile\" title=\"\" data-inline-link=\"true\">ссылка</a></figcaption></figure></div>"
        let original = "До\n\n" + figure + "\n\nПосле"
        var document = NativeProseSource(original)
        expect(document.markdown, original, "reading a figure preserves every authored byte")
        expect(document.display, "До\n\n\u{fffc}\n\nПосле", "a captioned figure owns one document selection position")
        let line = document.lines.first { $0.image != nil }!
        let picture = line.image!
        precondition(picture.alt == "Схема & план" && picture.title == "" && picture.alignment == .right)
        guard case .proportion(0.75) = picture.width else { preconditionFailure("stored percentage") }
        let caption = NativeProseSource(picture.caption!, inlineOnly: true)
        expect(caption.display, "Первая строка\u{2028}и ссылка", "caption projects real text and hard break")
        precondition(caption.lines[0].runs.first?.marks.contains(.bold) == true)
        precondition(caption.lines[0].links.first?.link.href == "/profile")
        precondition(NativeProseImage.applying(picture.details, to: picture)?.source == picture.source)
        let size = NativeProseImage.Dimensions.resizing(width: 160, height: 120, requestedWidth: 500, limit: 242.5)
        precondition(size == .init(width: 242, height: 182))
        precondition(NativeProseImage.Dimensions.resizing(width: 1, height: 100_001, requestedWidth: 5, limit: 10) == nil)
        let edgeResize = picture.resizing(size!)!
        precondition(edgeResize.resizing(size!) == nil)
        precondition(edgeResize.source.contains(#"width="242" height="182""#))
        precondition(edgeResize.source.contains(#"data-width-number="true""#))
        precondition(edgeResize.source.contains(#"data-height-number="true""#))
        precondition(edgeResize.alt == picture.alt && edgeResize.title == picture.title && edgeResize.alignment == .right)
        precondition(edgeResize.caption == picture.caption)
        let figureEnd = original[original.range(of: "<figcaption>")!.lowerBound...]
        var resizedDocument = document
        precondition(resizedDocument.replaceImage(edgeResize, id: line.imageID!) != nil)
        precondition(resizedDocument.markdown.hasPrefix("До\n\n") && resizedDocument.markdown.hasSuffix(figureEnd))
        precondition(NativeProseSource(resizedDocument.markdown).lines.first(where: { $0.image != nil })?.image?.height == 182)
        var editedDetails = picture.details
        editedDetails.alt = "Обновлено"
        editedDetails.alignment = .center
        let positioned = NativeProseImage.applying(editedDetails, to: picture)!
        precondition(positioned.source.contains(#"title="" width="75%" height="240" data-height-number="true" data-image-align="center""#))
        precondition(positioned.caption == picture.caption && positioned.alt == "Обновлено")
        editedDetails.width = ""
        let automatic = NativeProseImage.applying(editedDetails, to: picture)!
        precondition(automatic.width == nil && automatic.height == nil && automatic.caption == picture.caption)
        editedDetails.width = "112"
        let resized = NativeProseImage.applying(editedDetails, to: picture)!
        precondition(resized.widthText == "112" && resized.source.contains(#"data-width-number="true""#))
        precondition(resized.height == nil && resized.title == "" && resized.caption == picture.caption)
        for invalid in ["0", "100001", "-42", "3.5", "40%"] {
            editedDetails.width = invalid
            precondition(NativeProseImage.applying(editedDetails, to: picture) == nil)
        }
        let newImage = NativeProseImage.applying(.init(address: "/favicon.png"))!
        precondition(NativeProseImage.applying(.init(address: "http://outside.test/photo.png")) == nil)
        let legacy = NativeProseImage.markdown("![alt](http://old.test/photo.png)")!
        precondition(NativeProseImage.applying(legacy.details, to: legacy)?.source == legacy.source)
        var before = NativeProseSource("**До**\n\nПосле")
        let create = before.insertImage(newImage, at: .init(location: 2, length: 0))!
        expect(before.markdown, "**До**\n\n" + newImage.source + "\n\nПосле", "image form keeps surrounding paragraphs")
        precondition(create.selection.location == 6 && before.line(at: 6).offset == 0)
        var slash = NativeProseSource("До\n\n/изображение")
        let command = slash.display.utf16.count
        precondition(slash.insertImage(newImage, at: .init(location: command, length: 0), replacingCommand: true) != nil)
        expect(slash.markdown, "До\n\n" + newImage.source + "\n", "image prompt consumes only its command")
        let changed = picture.settingCaption("# **Заголовком не стал**\u{2028} Ещё ")!
        precondition(changed.source.contains(leaf))
        precondition(changed.source.contains("<figcaption>#&#32;<strong>Заголовком&#32;не&#32;стал</strong><br/>"))
        precondition(document.replaceImage(changed, id: line.imageID!) != nil)
        let after = NativeProseSource(document.markdown)
        let reloaded = after.lines.first { $0.image != nil }!.image!
        expect(NativeProseSource(reloaded.caption!, inlineOnly: true).display, "# Заголовком не стал\u{2028} Ещё ",
               "caption reload preserves formatting, break and author spaces")
        let range = document.imageRange(id: line.imageID!)!
        _ = document.replace(range, with: "")
        expect(document.markdown, "До\n\n\n\nПосле", "deleting the image deletes the whole figure and preserves peers")

        let markdown = #"![Схема \[A\]](https://example.test/one(1).png "Метаданные")"#
        let bare = NativeProseSource(markdown).lines.first!.image!
        precondition(bare.alt == "Схема [A]" && bare.title == "Метаданные")
        let added = bare.settingCaption("")!
        precondition(added.alt == bare.alt && added.title == bare.title && added.caption == "")
        var lone = NativeProseSource(added.source)
        let afterImage = lone.addParagraphAfterImage(id: lone.lines[0].imageID!)!
        expect(lone.markdown, added.source + "\n", "Enter can leave a caption at the end of the document")
        precondition(afterImage.selection.location == 2)
        for invalid in [
            "![Пункт](javascript:alert(1))", "![Пункт](//outside.test/photo.png)",
            NativeProseImage.blockMarker + "<img src=\"/image.png\" onerror=\"redirection\"/></div>",
            "~~~md\n" + figure + "\n~~~"
        ] {
            let reject = NativeProseSource(invalid)
            precondition(reject.lines.allSatisfy { $0.image == nil })
            expect(reject.markdown, invalid, "unsupported image markup remains inert and round-trippable")
        }
    }

    private static func checkLinks() {
        var markdownLink = NativeProseSource(#"До [**метка**](/old "Текст") и `[пример](/literal)`."#)
        expect(markdownLink.display, "До метка и [пример](/literal).", "Markdown link label and inert sample")
        let label = (markdownLink.display as NSString).range(of: "метка")
        let cursor = NSRange(location: label.location + 1, length: 0)
        let originalLink = markdownLink.linkIntent(at: cursor)!
        precondition(originalLink.target == label && originalLink.existing?.title == "Текст")
        let url = "https://example.test/a)b?q=1&x=2"
        precondition(markdownLink.setLink(originalLink, address: url)?.selection == cursor)
        var reloaded = NativeProseSource(markdownLink.markdown)
        let reloadedLink = reloaded.linkIntent(at: cursor)!
        precondition(reloadedLink.existing?.href == url && reloadedLink.existing?.title == "Текст")
        precondition(reloaded.setLink(reloadedLink, address: nil) != nil)
        expect(reloaded.display, "До метка и [пример](/literal).", "unlink keeps the visible label")
        precondition(reloaded.lines[0].links.isEmpty && reloaded.lines[0].runs.contains {
            $0.text == "метка" && $0.marks.contains(.bold)
        })

        let rich = #"До <span data-inline-rich><a href="/old" title="" class="author" data-inline-link="true"><strong>&#32;ц</strong></a><a title="" href="/old" data-inline-link="true" class="author">ель&#32;</a></span> после"#
        var canonical = NativeProseSource(rich)
        expect(canonical.markdown, rich, "exact rich anchor roundtrip")
        expect(canonical.display, "До  цель  после", "decoded rich label preserves marked spaces")
        let richRange = (canonical.display as NSString).range(of: " цель ")
        let richTarget = canonical.linkIntent(at: NSRange(location: richRange.location + 2, length: 0))!
        precondition(richTarget.target == richRange && richTarget.existing?.title == "")
        precondition(richTarget.existing?.target == nil && richTarget.existing?.rel == nil && richTarget.existing?.className == "author")
        precondition(canonical.setLink(richTarget, address: url) != nil)
        expect(canonical.markdown, rich.replacingOccurrences(of: "/old", with: "https://example.test/a)b?q=1&amp;x=2"),
               "update changes only href, including adjacent styled runs")
        let text = (canonical.display as NSString).range(of: "ель")
        _ = canonical.replace(text, with: "<&")
        precondition(canonical.markdown.contains("&lt;&amp;"))
        expect(canonical.display, "До  ц<&  после", "edited rich label escapes structural characters")

        var insertion = NativeProseSource("До ")
        let caret = NSRange(location: 3, length: 0)
        let from = insertion.linkIntent(at: caret)!
        precondition(insertion.setLink(from, address: "javascript:alert(1)") == nil)
        precondition(insertion.setLink(from, address: "//example.test") == nil)
        let insertionEnd = insertion.setLink(from, address: "/profile/products")!.selection
        _ = insertion.replace(insertionEnd, with: " после")
        expect(insertion.display, "До /profile/products после", "typing after insertion stays outside the link")
        precondition(insertion.lines[0].links.first?.range == 3..<20)
        precondition(insertion.linkIntent(at: insertionEnd)?.existing == nil)

        var acrossLines = NativeProseSource("**один**\n\n- :два:")
        let selected = NSRange(location: 0, length: acrossLines.display.utf16.count)
        precondition(acrossLines.setLink(acrossLines.linkIntent(at: selected)!, address: "#heading") != nil)
        expect(acrossLines.display, "один\n\n• :два:", "multiline links preserve structure and exclude list markers")
        precondition(acrossLines.lines[0].links.count == 1 && acrossLines.lines[2].links.first?.range.lowerBound == 2)
        let unsupported = NativeProseSource(#"Автор <img src="https://example.test/asset"> после"#)
        precondition(unsupported.linkIntent(at: .init(location: 0, length: 4)) == nil)
    }

    private static func checkTables() {
        let gfm = "До\n\n| **Имя** | Ссылка |\n| :- | -: |\n| Один | [Сайт](/profile) |\n\nПосле"
        var document = NativeProseSource(gfm)
        expect(document.markdown, gfm, "existing Markdown table stays byte-exact")
        expect(document.display, "До\n\n\u{fffc}\n\nПосле", "table owns one text selection position")
        let tableLine = document.lines.first { $0.table != nil }!
        let table = tableLine.table!
        let anchor = table.cell(at: .init(row: 1, column: 0))!
        let revised = table.replacingBlock(cell: anchor.id, block: anchor.blocks[0].id, markdown: "Обновлено")!
        precondition(revised.source.contains("| Обновлено | [Сайт](/profile) |"))
        precondition(revised.cell(at: .init(row: 1, column: 1))?.alignment == .right)
        precondition(document.replaceTable(revised, id: tableLine.tableID!) != nil)
        precondition(document.markdown.hasSuffix("\n\nПосле") && document.markdown.hasPrefix("До\n\n"))
        let location = (document.display as NSString).range(of: "\u{fffc}").location
        _ = document.replace(.init(location: location + 1, length: 0), with: "Вокруг")
        precondition(document.markdown.contains(revised.source + "\n\nВокруг"))
        let code = NativeProseSource("```md\n" + table.source + "\n```")
        precondition(code.lines.allSatisfy { $0.table == nil })

        let nested = #"<figure data-type="captionedImage"><img src="/uploads/a.png" alt="Снимок" title="Точно"/><figcaption>Подпись</figcaption></figure>"#
        let raw = #"<table data-inline-table="true" data-header-row="true" data-header-column="false"><tr><th rowspan="2" colwidth="120" align="center"><p><strong>Ряд</strong></p><p>Ниже</p></th><th colwidth="160"><p>Верх</p></th></tr><tr><td colwidth="160"><p><a href="/old" title="" data-inline-link="true">Ссылка</a></p>"#
            + nested + "</td></tr></table>"
        let rich = NativeProseTable.parseHTML(raw)!
        expect(rich.source, raw, "canonical table source is unchanged on read")
        let spanning = rich.cell(at: .init(row: 1, column: 0))!
        precondition(spanning.rowSpan == 2 && spanning.blocks.count == 2 && spanning.alignment == .center)
        let changed = rich.replacingBlock(cell: spanning.id, block: spanning.blocks[0].id,
                                         markdown: "**Новый**\n\nАбзац")!
        precondition(changed.source.contains("<p><strong>Новый</strong></p><p>Абзац</p><p>Ниже</p>"))
        precondition(changed.source.contains(nested))
        precondition(NativeProseTable.parseHTML(changed.source)?.columnWidths == [120, 160])
        let resized = changed.resizing(column: 1, width: 208)!
        precondition(NativeProseTable.parseHTML(resized.source)?.columnWidths == [120, 208])
        precondition(resized.source.contains(#"<a href="/old" title="" data-inline-link="true">Ссылка</a>"#))
        let grown = resized.inserting(.row, at: 1)!
        precondition(grown.rows == 3 && grown.cell(at: .init(row: 2, column: 0))?.rowSpan == 3)
        let duplicate = resized.duplicating(.row, at: 1)!
        precondition(duplicate.rows == 4 && duplicate.cell(at: .init(row: 3, column: 0))?.rowSpan == 2)
        precondition(resized.removing(.row, at: 0)?.cell(at: .init(row: 0, column: 0))?.rowSpan == 1)

        let blank = NativeProseTable.blank()
        let topLeft = blank.cell(at: .init(row: 0, column: 0))!
        let filled = blank.replacingBlock(cell: topLeft.id, block: topLeft.blocks[0].id, markdown: " Текст ")!
        precondition(filled.source.contains("&#32;Текст&#32;"))
        let region = NativeProseTable.Region(rows: 0..<2, columns: 0..<2)
        let merged = filled.merging(region)!
        let mergedCell = merged.cell(at: .init(row: 1, column: 1))!
        precondition(mergedCell.id == topLeft.id && mergedCell.columnSpan == 2 && mergedCell.rowSpan == 2)
        precondition(NativeProseTable.parseHTML(merged.source)?.cell(at: .init(row: 1, column: 1))?.columnSpan == 2)
        precondition(merged.splitting(mergedCell.id)?.cells.count == 9)
        let split = merged.settingHeader(.row)!
        precondition(split.headerRow == false)
        precondition(merged.merging(.init(rows: 0..<4, columns: 0..<4)) == nil)
        let emptySpanned = #"<table data-inline-table="true"><tr><td rowspan="2"><p>Текст</p></td></tr><tr></tr></table>"#
        precondition(NativeProseTable.parseHTML(emptySpanned)?.rows == 2)
        precondition(NativeProseTable.parseHTML(emptySpanned.replacingOccurrences(of: "rowspan=\"2\"", with: "rowspan=\"3\"")) == nil)
        var insertion = NativeProseSource("Сосед")
        precondition(insertion.insertTable(at: .init(location: 5, length: 0)) != nil)
        precondition(insertion.markdown.hasPrefix("Сосед\n\n<table"))
    }
}
