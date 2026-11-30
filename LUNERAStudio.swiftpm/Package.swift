// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "LUNERA Studio",
    platforms: [.iOS("18.0")],
    products: [
        .iOSApplication(
            name: "LUNERA Studio",
            targets: ["AppModule"],
            bundleIdentifier: "com.theclownart.lunera.studio",
            teamIdentifier: "",
            displayVersion: "0.3",
            bundleVersion: "3",
            appIcon: .placeholder(icon: .tv),
            accentColor: .presetColor(.cyan),
            supportedDeviceFamilies: [.pad, .phone],
            supportedInterfaceOrientations: [.portrait, .landscapeLeft, .landscapeRight, .portraitUpsideDown(.when(deviceFamilies: [.pad]))]
        )
    ],
    targets: [.executableTarget(name: "AppModule", path: ".", resources: [.copy("Resources/Viewer")])],
    swiftLanguageVersions: [.v5]
)
