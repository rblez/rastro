#if os(iOS)
import UIKit
import ObjectiveC

/// Automatic capture on iOS/tvOS:
/// - `screen_view` for every UIViewController that appears (containers like UINavigationController are skipped).
/// - `click` for taps on UIControls (UIButton, UISwitch, UISegmentedControl, UISlider, UIStepper) and on
///   accessible views (SwiftUI buttons, toggles, links expose accessibility traits).
/// - `focus` / `blur` / `input` (length only) for UITextField and UITextView; secure fields are never read.
/// Name views with `accessibilityIdentifier`; in SwiftUI use `.accessibilityIdentifier("cta_buy")`.
enum RastroAutocapture {
    private static var installed = false
    weak static var client: Rastro?

    static func install(_ r: Rastro) {
        client = r
        guard !installed else { return }
        installed = true
        swizzle(UIViewController.self, #selector(UIViewController.viewDidAppear(_:)), #selector(UIViewController.rastro_viewDidAppear(_:)))
        swizzle(UIApplication.self, #selector(UIApplication.sendEvent(_:)), #selector(UIApplication.rastro_sendEvent(_:)))
        let nc = NotificationCenter.default
        nc.addObserver(forName: UITextField.textDidBeginEditingNotification, object: nil, queue: .main) { n in field(n.object, "focus") }
        nc.addObserver(forName: UITextField.textDidEndEditingNotification, object: nil, queue: .main) { n in field(n.object, "blur") }
        nc.addObserver(forName: UITextView.textDidBeginEditingNotification, object: nil, queue: .main) { n in field(n.object, "focus") }
        nc.addObserver(forName: UITextView.textDidEndEditingNotification, object: nil, queue: .main) { n in field(n.object, "blur") }
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { _ in
            var task: UIBackgroundTaskIdentifier = .invalid
            task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
            DispatchQueue.global().async { client?.flush(); UIApplication.shared.endBackgroundTask(task) }
        }
    }

    private static func swizzle(_ cls: AnyClass, _ original: Selector, _ replacement: Selector) {
        guard let a = class_getInstanceMethod(cls, original), let b = class_getInstanceMethod(cls, replacement) else { return }
        method_exchangeImplementations(a, b)
    }

    static func field(_ obj: Any?, _ type: String) {
        guard let view = obj as? UIView, let el = describe(view) else { return }
        var props: [String: RastroValue] = [:]
        if type == "blur" {
            let secure = (view as? UITextField)?.isSecureTextEntry ?? false
            let text = (view as? UITextField)?.text ?? (view as? UITextView)?.text ?? ""
            props["length"] = .int(text.count)
            props["empty"] = .bool(text.isEmpty)
            if secure { props["sensitive"] = true }
        }
        client?.emit(type: type, name: el.name, props: props, element: el)
    }

    static func screenName(_ vc: UIViewController) -> String? {
        if vc is UINavigationController || vc is UITabBarController || vc is UIPageViewController { return nil }
        let cls = String(describing: type(of: vc))
        if cls.hasPrefix("UI") || cls.hasPrefix("_") { return nil } // system internals
        if cls.contains("HostingController") { return vc.title ?? vc.navigationItem.title ?? "SwiftUI" }
        return vc.title.map { "\(cls) (\($0))" } ?? cls
    }

    static func describe(_ view: UIView) -> RastroElement? {
        let kind: String
        switch view {
        case is UIButton: kind = "button"
        case is UISwitch: kind = "switch"
        case is UISegmentedControl: kind = "tab"
        case is UISlider: kind = "range"
        case is UIStepper: kind = "spinbutton"
        case let t as UITextField: kind = t.isSecureTextEntry ? "password" : "input"
        case is UITextView: kind = "textarea"
        case is UIControl: kind = "control"
        default:
            let tr = view.accessibilityTraits
            if tr.contains(.button) { kind = "button" }
            else if tr.contains(.link) { kind = "link" }
            else if tr.contains(.adjustable) { kind = "range" }
            else if tr.contains(.searchField) { kind = "searchbox" }
            else if view.isAccessibilityElement, view.accessibilityIdentifier != nil { kind = "clickable" }
            else { return nil }
        }
        let text = (view as? UIButton)?.currentTitle ?? view.accessibilityLabel
        let secure = (view as? UITextField)?.isSecureTextEntry ?? false
        let name = view.accessibilityIdentifier ?? (secure ? nil : text) ?? (view as? UITextField)?.placeholder ?? kind
        return RastroElement(kind: kind, name: String(name.prefix(60)), tag: String(describing: type(of: view)),
                             text: secure ? nil : text.map { String($0.prefix(60)) }, id: view.accessibilityIdentifier,
                             component: view.next.map { String(describing: type(of: $0)) },
                             disabled: (view as? UIControl).map { !$0.isEnabled })
    }

    /// Walks up from the touched view to the nearest interactive one (max 8 levels).
    static func interactive(from view: UIView?) -> (UIView, RastroElement)? {
        var cur = view
        var depth = 0
        while let v = cur, depth < 8 {
            if let el = describe(v) { return (v, el) }
            cur = v.superview
            depth += 1
        }
        return nil
    }
}

extension UIViewController {
    @objc func rastro_viewDidAppear(_ animated: Bool) {
        rastro_viewDidAppear(animated) // original implementation
        if let name = RastroAutocapture.screenName(self) { RastroAutocapture.client?.screen(name) }
    }
}

extension UIApplication {
    @objc func rastro_sendEvent(_ event: UIEvent) {
        rastro_sendEvent(event) // original implementation
        guard event.type == .touches, let touches = event.allTouches else { return }
        for t in touches where t.phase == .ended {
            guard let (view, el) = RastroAutocapture.interactive(from: t.view) else { continue }
            if el.kind == "input" || el.kind == "password" || el.kind == "textarea" { continue } // focus covers fields
            let p = t.location(in: view.window)
            RastroAutocapture.client?.emit(type: "click", name: el.name, props: ["x": .int(Int(p.x)), "y": .int(Int(p.y))], element: el)
        }
    }
}
#endif
