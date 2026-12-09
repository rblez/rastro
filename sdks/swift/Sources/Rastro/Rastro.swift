import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Rastro telemetry client for Apple platforms. Same v1 wire protocol as the web SDK.
///
///     Rastro.start(Rastro.Config(endpoint: URL(string: "https://api.example.com/events")!, appId: "my-ios"))
///     Rastro.shared?.track("checkout_started", ["total": 4.99])
public final class Rastro {
    public static let version = "0.1.0"
    public private(set) static var shared: Rastro?

    public struct Config {
        public var endpoint: URL?
        public var appId: String?
        public var headers: [String: String] = [:]
        public var batchSize = 30
        public var flushInterval: TimeInterval = 10
        public var maxQueue = 5000
        public var maxRetries = 3
        /// Screen views (UIViewController) and taps on UIControls/accessible views. iOS only.
        public var autocapture = true
        public var beforeSend: ((RastroEvent) -> RastroEvent?)?
        public var onEvent: ((RastroEvent) -> Void)?
        public var debug = false

        public init(endpoint: URL? = nil, appId: String? = nil) {
            self.endpoint = endpoint
            self.appId = appId
        }
    }

    public let config: Config
    let sender: (Data) -> Int?
    private let lock = NSLock()
    private var queue: [RastroEvent] = []
    private var superProps: [String: RastroValue] = [:]
    private var userId: String?
    private(set) var sessionId = UUID().uuidString
    private var lastActivity = Date()
    let anonymousId: String
    private var timer: Timer?
    private var optedOut = false
    private let work = DispatchQueue(label: "rastro.send")
    private let context: [String: RastroValue]

    /// Starts the shared instance once; later calls return it.
    @discardableResult
    public static func start(_ config: Config) -> Rastro {
        if let s = shared { return s }
        let r = Rastro(config: config)
        shared = r
        #if os(iOS)
        if config.autocapture { RastroAutocapture.install(r) }
        #endif
        return r
    }

    public init(config: Config, sender: ((Data) -> Int?)? = nil, defaults: UserDefaults = .standard) {
        self.config = config
        if let id = defaults.string(forKey: "rastro.aid") {
            anonymousId = id
        } else {
            anonymousId = UUID().uuidString
            defaults.set(anonymousId, forKey: "rastro.aid")
        }
        optedOut = defaults.bool(forKey: "rastro.optout")
        context = Rastro.makeContext()
        let endpoint = config.endpoint
        let headers = config.headers
        self.sender = sender ?? { body in Rastro.post(body, to: endpoint, headers: headers) }
        if config.endpoint != nil {
            let t = Timer(timeInterval: config.flushInterval, repeats: true) { [weak self] _ in self?.flushAsync() }
            RunLoop.main.add(t, forMode: .common)
            timer = t
        }
    }

    // MARK: public API

    public func track(_ name: String, _ props: [String: RastroValue] = [:]) {
        emit(type: "custom", name: name, props: props)
    }

    public func screen(_ name: String, _ props: [String: RastroValue] = [:]) {
        emit(type: "screen_view", name: name, props: props, path: name)
    }

    public func identify(_ userId: String, _ traits: [String: RastroValue] = [:]) {
        lock.lock(); self.userId = userId; lock.unlock()
        emit(type: "identify", name: userId, props: traits)
    }

    /// Properties merged into every event (plan, app flavour…).
    public func register(_ props: [String: RastroValue]) {
        lock.lock(); superProps.merge(props) { _, new in new }; lock.unlock()
    }

    public func captureError(_ error: Error, _ props: [String: RastroValue] = [:]) {
        var p = props
        p["stack"] = .string(Thread.callStackSymbols.prefix(30).joined(separator: "\n"))
        emit(type: "error", name: String("\(type(of: error)): \(error)".prefix(200)), props: p)
    }

    public func optOut(_ value: Bool = true, defaults: UserDefaults = .standard) {
        lock.lock(); optedOut = value; if value { queue.removeAll() }; lock.unlock()
        defaults.set(value, forKey: "rastro.optout")
    }

    /// Sends everything queued, synchronously. Call from a background thread.
    public func flush() {
        while true {
            let batch = drain()
            if batch.isEmpty { return }
            send(batch)
        }
    }

    public func flushAsync() { work.async { [weak self] in self?.flush() } }

    // MARK: internals

    func emit(type: String, name: String? = nil, props: [String: RastroValue] = [:], path: String? = nil, element: RastroElement? = nil) {
        lock.lock()
        if optedOut { lock.unlock(); return }
        let now = Date()
        if now.timeIntervalSince(lastActivity) > 30 * 60 { sessionId = UUID().uuidString }
        lastActivity = now
        var merged = superProps
        merged.merge(props) { _, new in new }
        let uid = userId
        let sid = sessionId
        lock.unlock()

        var ev = RastroEvent(type: type, name: name, ts: Int64(now.timeIntervalSince1970 * 1000), sessionId: sid,
                             anonymousId: anonymousId, userId: uid, url: path, path: path,
                             element: element, props: merged.isEmpty ? nil : RastroPrivacy.scrub(merged), context: context)
        if let hook = config.beforeSend {
            guard let e = hook(ev) else { return }
            ev = e
        }
        config.onEvent?(ev)
        if config.debug { print("[rastro]", ev.type, ev.name ?? "") }
        guard config.endpoint != nil else { return }
        lock.lock()
        if queue.count < config.maxQueue { queue.append(ev) }
        let full = queue.count >= config.batchSize
        lock.unlock()
        if full { flushAsync() }
    }

    private func drain() -> [RastroEvent] {
        lock.lock(); defer { lock.unlock() }
        let n = min(queue.count, config.batchSize)
        let batch = Array(queue.prefix(n))
        queue.removeFirst(n)
        return batch
    }

    private func send(_ batch: [RastroEvent]) {
        let payload = RastroBatch(appId: config.appId, sentAt: Int64(Date().timeIntervalSince1970 * 1000),
                                  sdk: ["name": "rastro-swift", "version": Rastro.version], events: batch)
        guard let body = try? JSONEncoder().encode(payload) else { return }
        for attempt in 0...config.maxRetries {
            if let status = sender(body) {
                if status < 300 { return }
                if status < 500 { return } // rejected: drop
            }
            Thread.sleep(forTimeInterval: min(0.25 * pow(2, Double(attempt)), 4))
        }
    }

    static func post(_ body: Data, to url: URL?, headers: [String: String]) -> Int? {
        guard let url = url else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.httpBody = body
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.setValue("rastro-swift/\(version)", forHTTPHeaderField: "user-agent")
        headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        let sem = DispatchSemaphore(value: 0)
        var status: Int?
        URLSession.shared.dataTask(with: req) { _, res, _ in
            status = (res as? HTTPURLResponse)?.statusCode
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 10)
        return status
    }

    static func makeContext() -> [String: RastroValue] {
        let info = ProcessInfo.processInfo
        var c: [String: RastroValue] = ["runtime": "swift", "osVersion": .string(info.operatingSystemVersionString),
                                         "locale": .string(Locale.current.identifier)]
        #if os(iOS)
        c["os"] = "iOS"
        #elseif os(tvOS)
        c["os"] = "tvOS"
        #elseif os(macOS)
        c["os"] = "macOS"
        #else
        c["os"] = "linux"
        #endif
        if let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String { c["appVersion"] = .string(v) }
        return c
    }
}
