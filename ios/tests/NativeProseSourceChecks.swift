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
        checkTables()
        checkImages()
        checkImageTransfer()
        print("PASS native Markdown projection, links, tables, images, captions, UTF-16 selections, and preserved source")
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
