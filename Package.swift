// swift-tools-version:5.7
// Swift Package for the Rastro iOS/macOS SDK. Sources live in sdks/swift.
import PackageDescription

let package = Package(
    name: "Rastro",
    platforms: [.iOS(.v13), .macOS(.v10_15), .tvOS(.v13)],
    products: [.library(name: "Rastro", targets: ["Rastro"])],
    targets: [
        .target(name: "Rastro", path: "sdks/swift/Sources/Rastro"),
        .testTarget(name: "RastroTests", dependencies: ["Rastro"], path: "sdks/swift/Tests/RastroTests"),
    ]
)
