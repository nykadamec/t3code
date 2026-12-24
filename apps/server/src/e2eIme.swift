import Carbon
import AppKit
import Foundation
func all() -> [TISInputSource] { TISCreateInputSourceList(nil, true).takeRetainedValue() as! [TISInputSource] }
func sid(_ s: TISInputSource) -> String { guard let p = TISGetInputSourceProperty(s, kTISPropertyInputSourceID) else { return "" }; return Unmanaged<CFString>.fromOpaque(p).takeUnretainedValue() as String }
let a = CommandLine.arguments
if a[1] == "files" { let p = NSPasteboard.general; p.clearContents(); print("files", p.writeObjects(a.dropFirst(2).map { NSURL(fileURLWithPath: $0) })); RunLoop.current.run(until: Date().addingTimeInterval(0.5)); exit(0) }
if a[1] == "count" { print((NSPasteboard.general.readObjects(forClasses: [NSURL.self]) ?? []).count); exit(0) }
if a[1] == "list" { for s in all() { print(sid(s)) } }
if a[1] == "enable" { for id in a.dropFirst(2) { for s in all() where sid(s) == id { print(id, "enable", TISEnableInputSource(s)) } } }
if a[1] == "select" { for s in all() where sid(s) == a[2] { print("select", TISSelectInputSource(s)) }; RunLoop.current.run(until: Date().addingTimeInterval(0.4)) }
print("current", sid(TISCopyCurrentKeyboardInputSource().takeRetainedValue()))
