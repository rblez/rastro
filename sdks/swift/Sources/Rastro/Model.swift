import Foundation

/// A JSON value for event properties. Literals work: `["total": 4.99, "plan": "pro", "trial": true]`.
public enum RastroValue: Codable, Equatable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral,
    ExpressibleByFloatLiteral, ExpressibleByBooleanLiteral {
    case string(String), int(Int), double(Double), bool(Bool), object([String: RastroValue]), array([RastroValue]), null

    public init(stringLiteral v: String) { self = .string(v) }
    public init(integerLiteral v: Int) { self = .int(v) }
    public init(floatLiteral v: Double) { self = .double(v) }
    public init(booleanLiteral v: Bool) { self = .bool(v) }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let v): try c.encode(v)
        case .int(let v): try c.encode(v)
        case .double(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Int.self) { self = .int(v) }
        else if let v = try? c.decode(Double.self) { self = .double(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([RastroValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: RastroValue].self)) }
    }
}

public struct RastroElement: Codable, Equatable {
    public var kind: String
    public var tag: String?
    public var name: String
    public var text: String?
    public var id: String?
    public var role: String?
    public var component: String?
    public var disabled: Bool?

    public init(kind: String, name: String, tag: String? = nil, text: String? = nil, id: String? = nil,
                role: String? = nil, component: String? = nil, disabled: Bool? = nil) {
        self.kind = kind; self.name = name; self.tag = tag; self.text = text; self.id = id
        self.role = role; self.component = component; self.disabled = disabled
    }
}

public struct RastroEvent: Codable, Equatable {
    public var type: String
    public var name: String?
    public var ts: Int64
    public var sessionId: String
    public var anonymousId: String
    public var userId: String?
    public var url: String?
    public var path: String?
    public var element: RastroElement?
    public var props: [String: RastroValue]?
    public var context: [String: RastroValue]?
}

struct RastroBatch: Codable {
    var appId: String?
    var sentAt: Int64
    var sdk: [String: String]
    var events: [RastroEvent]
}

enum RastroPrivacy {
    static let pattern = try! NSRegularExpression(
        pattern: "pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\\bpin\\b|cedula|dni|passport|pasaporte|authorization|cookie",
        options: [.caseInsensitive])

    static func isSensitive(_ key: String) -> Bool {
        pattern.firstMatch(in: key, range: NSRange(key.startIndex..., in: key)) != nil
    }

    static func scrub(_ props: [String: RastroValue]) -> [String: RastroValue] {
        var out: [String: RastroValue] = [:]
        for (k, v) in props {
            if isSensitive(k) { out[k] = "[masked]" }
            else if case .object(let o) = v { out[k] = .object(scrub(o)) }
            else { out[k] = v }
        }
        return out
    }
}
