import XCTest

final class AppInformationUITests: XCTestCase {
    @MainActor
    func testReadDocumentsBeforePairing() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        for page in ["privacy", "support"] {
            let open = app.buttons["sign-in-" + page]
            XCTAssertTrue(open.waitForExistence(timeout: 12))
            XCTAssertGreaterThanOrEqual(open.frame.height, 48)
            open.tap()
            let back = app.buttons["ios-" + page + "-back"]
            XCTAssertTrue(back.waitForExistence(timeout: 5))
            let scroll = app.scrollViews["ios-" + page + "-scroll"]
            XCTAssertTrue(scroll.exists)
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = page
            screenshot.lifetime = .keepAlways
            add(screenshot)
            let copy = app.buttons["ios-copy-support-email"]
            for _ in 0..<18 {
                if copy.isHittable { break }
                scroll.swipeUp()
            }
            XCTAssertTrue(copy.isHittable)
            XCTAssertTrue(app.staticTexts["rolloutrf@yandex.ru"].exists)
            XCTAssertTrue(back.isHittable)
            back.tap()
            XCTAssertTrue(back.waitForNonExistence(timeout: 5))
            XCTAssertTrue(open.waitForExistence(timeout: 5))
        }
    }
}
