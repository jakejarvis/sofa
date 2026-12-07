"""Packages the add-on as dist/service.sofa-<version>.zip for Kodi's "Install from zip file".

Kodi needs the add-on folder at the top of the zip. The version comes from addon.xml, which
`bun run version-packages` keeps in step with package.json; this checks they agree.

Usage: python3 scripts/build.py
"""

import json
import os
import sys
import xml.etree.ElementTree as ET
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADDON_ID = "service.sofa"
ADDON_DIR = os.path.join(ROOT, ADDON_ID)
SKIP_DIRS = {"__pycache__"}
SKIP_SUFFIXES = (".pyc", ".pyo")


def main():
    version = ET.parse(os.path.join(ADDON_DIR, "addon.xml")).getroot().get("version")
    with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as f:
        package_version = json.load(f)["version"]
    if version != package_version:
        sys.exit(
            "addon.xml version {} doesn't match package.json version {}".format(
                version, package_version
            )
        )

    dist = os.path.join(ROOT, "dist")
    os.makedirs(dist, exist_ok=True)
    target = os.path.join(dist, "{}-{}.zip".format(ADDON_ID, version))

    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zf:
        for directory, dirs, files in os.walk(ADDON_DIR):
            dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
            for name in sorted(files):
                if name.endswith(SKIP_SUFFIXES):
                    continue
                path = os.path.join(directory, name)
                zf.write(path, os.path.join(ADDON_ID, os.path.relpath(path, ADDON_DIR)))

    print(os.path.relpath(target, ROOT))


if __name__ == "__main__":
    main()
