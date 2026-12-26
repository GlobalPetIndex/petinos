#!/usr/bin/env python3
"""List every Mach-O inside an .app bundle, deepest first.

Used by build-mac-release.sh to decide what to codesign. Selecting by file
extension is wrong for Electron: `chrome_crashpad_handler` (inside Electron
Framework's Helpers) and `ShipIt` (inside Squirrel.framework) are Mach-O
binaries with no extension, and notarisation rejects the archive if either one
is left unsigned.

Deepest-first order matters: a framework's signature seals its contents, so a
binary nested three levels down must be signed before the framework that holds
it.

    python3 list-macho.py /path/to/PetInOS.app
"""
import os
import sys

# Four-byte magics. Enough to separate a binary from a .js/.png/.plist without
# shelling out to `file` for every entry in the bundle.
MAGICS = {
    b"\xcf\xfa\xed\xfe",  # 64-bit, little endian
    b"\xce\xfa\xed\xfe",  # 32-bit, little endian
    b"\xfe\xed\xfa\xcf",  # 64-bit, big endian
    b"\xfe\xed\xfa\xce",  # 32-bit, big endian
    b"\xca\xfe\xba\xbe",  # universal (fat)
    b"\xbe\xba\xfe\xca",  # universal (fat, byte-swapped)
}


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: list-macho.py <bundle>", file=sys.stderr)
        return 2
    root = sys.argv[1]
    found = []
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            path = os.path.join(dirpath, name)
            if os.path.islink(path):
                continue
            try:
                with open(path, "rb") as fh:
                    if fh.read(4) in MAGICS:
                        found.append(path)
            except OSError:
                continue
    found.sort(key=lambda p: p.count(os.sep), reverse=True)
    sys.stdout.write("\n".join(found))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
