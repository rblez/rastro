import XCTest
@testable import Rastro

final class RastroTests: XCTestCase {
    func defaults() -> UserDefaults {
        let d = UserDefaults(suiteName: "rastro-tests-\(UUID().uuidString)")!
        return d
    }

    func testSendsProtocolBatchAndMasks() throws {
        var bodies: [Data] = []
        var cfg = Rastro.Config(endpoint: URL(string: "https://x.test/e"), appId: "ios")
        cfg.flushInterval = 3600
        let r = Rastro(config: cfg, sender: { bodies.append($0); return 204 }, defaults: defaults())
        r.register(["plan": "pro"])
        r.identify("u1")
        r.track("checkout_started", ["total": 4.99, "card_number": "4111"])
        r.screen("Home")
        r.flush()
        XCTAssertEqual(bodies.count, 1)
        let json = try JSONSerialization.jsonObject(with: bodies[0]) as! [String: Any]
        XCTAssertEqual(json["appId"] as? String, "ios")
        XCTAssertEqual((json["sdk"] as? [String: String])?["name"], "rastro-swift")
        let events = json["events"] as! [[String: Any]]
        XCTAssertEqual(events.map { $0["type"] as? String }, ["identify", "custom", "screen_view"])
        let props = events[1]["props"] as! [String: Any]
        XCTAssertEqual(props["plan"] as? String, "pro")
        XCTAssertEqual(props["card_number"] as? String, "[masked]")
        XCTAssertEqual(events[1]["userId"] as? String, "u1")
        XCTAssertEqual(events[2]["path"] as? String, "Home")
    }

    func testRetriesOn5xxAndDropsOn4xx() {
        var calls = 0
        var codes = [503, 204]
        var cfg = Rastro.Config(endpoint: URL(string: "https://x.test/e"))
        cfg.flushInterval = 3600
        let r = Rastro(config: cfg, sender: { _ in calls += 1; return codes.removeFirst() }, defaults: defaults())
        r.track("x")
        r.flush()
        XCTAssertEqual(calls, 2)

        calls = 0
        codes = [400, 204]
        r.track("y")
        r.flush()
        XCTAssertEqual(calls, 1)
    }

    func testBeforeSendOnEventAndOptOut() {
        var seen: [String] = []
        var cfg = Rastro.Config()
        cfg.beforeSend = { $0.name == "drop" ? nil : $0 }
        cfg.onEvent = { seen.append($0.name ?? "") }
        let d = defaults()
        let r = Rastro(config: cfg, defaults: d)
        r.track("keep")
        r.track("drop")
        r.optOut(true, defaults: d)
        r.track("after")
        XCTAssertEqual(seen, ["keep"])
    }

    func testValueLiteralsEncode() throws {
        let v: [String: RastroValue] = ["a": 1, "b": 2.5, "c": "x", "d": true, "e": .array([1, "z"])]
        let data = try JSONEncoder().encode(v)
        let back = try JSONDecoder().decode([String: RastroValue].self, from: data)
        XCTAssertEqual(back, v)
    }
}
