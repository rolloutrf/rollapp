"""Check the iOS source, an optional app bundle and optionally the public service. Never uploads."""
import argparse
import html
import json
import plistlib
import re
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root / "ios/Rollapp"
documents = json.loads((root / "shared/modules/runtime/ios-information.json").read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("app", type=Path, nargs="?")
parser.add_argument("--live", action="store_true", help="Check production URLs and publication approval")
parser.add_argument("--expected-sha", help="Also require this deployed service revision")
args = parser.parse_args()
errors = []


def check(ok, description):
    if not ok:
        errors.append(description)


def plist(path):
    return plistlib.loads(path.read_bytes())


manifest = plist(source / "PrivacyInfo.xcprivacy")
apis = {entry["NSPrivacyAccessedAPIType"]: entry["NSPrivacyAccessedAPITypeReasons"]
        for entry in manifest["NSPrivacyAccessedAPITypes"]}
check("CA92.1" in apis.get("NSPrivacyAccessedAPICategoryUserDefaults", []), "Missing app-only UserDefaults reason")
check(manifest["NSPrivacyTracking"] is False and not manifest.get("NSPrivacyTrackingDomains"), "Revisit tracking declarations")
entries = manifest["NSPrivacyCollectedDataTypes"]
types = {row["NSPrivacyCollectedDataType"] for row in entries}
check(len(types) == len(entries), "Duplicate collected data types")
for name in ["Health", "Fitness", "PreciseLocation", "Contacts", "EmailsOrTextMessages", "PhotosorVideos",
             "OtherUserContent", "UserID", "DeviceID", "PurchaseHistory"]:
    check("NSPrivacyCollectedDataType" + name in types, "Missing disclosure: " + name)
for row in entries:
    check(row["NSPrivacyCollectedDataTypePurposes"] and row["NSPrivacyCollectedDataTypeTracking"] is False,
          "Review purposes and tracking: " + row["NSPrivacyCollectedDataType"])
info = plist(source / "Info.plist")
for key in ["CalendarsFullAccess", "Camera", "Microphone", "SpeechRecognition", "LocationWhenInUse"]:
    check(info.get("NS" + key + "UsageDescription", "").strip(), "Missing purpose string: " + key)
icon = source / "Assets.xcassets/AppIcon.appiconset/AppIcon.png"
image = subprocess.check_output(["sips", "-g", "pixelWidth", "-g", "pixelHeight", "-g", "hasAlpha", icon], text=True)
check({"pixelWidth: 1024", "pixelHeight: 1024", "hasAlpha: no"}.issubset(line.strip() for line in image.splitlines()),
      "AppIcon must be opaque 1024×1024")
check(re.fullmatch(r"[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", documents["email"]), "Missing support email")
for page in ["privacy", "support"]:
    sections = documents[page]["sections"]
    check(sections and len({s["heading"] for s in sections}) == len(sections)
          and all(s["heading"].strip() and s["text"].strip() for s in sections), "Invalid sections: " + page)

if args.app:
    app = args.app
    built = plist(app / "Info.plist")
    check(built["CFBundleIdentifier"] == "rf.rollapp.ios", "Unexpected bundle identifier")
    check(sorted(built["UIDeviceFamily"]) == [1, 2], "Both iPhone and iPad required")
    check(int(built["DTXcode"]) >= 2600 and int(re.search(r"\d+", built["DTSDKName"])[0]) >= 26, "Use Xcode and SDK 26+")
    check(built["CFBundleIcons"]["CFBundlePrimaryIcon"]["CFBundleIconName"] == "AppIcon", "Missing AppIcon")
    check(plist(app / "PrivacyInfo.xcprivacy") == manifest, "Application privacy manifest out of sync")
    check(plist(app / "Frameworks/MapLibre.framework/PrivacyInfo.xcprivacy")["NSPrivacyTracking"] is False,
          "Check MapLibre privacy manifest")
    check(json.loads((app / "ios-information.json").read_text()) == documents, "App documents out of sync")
    print(f'{built["CFBundleIdentifier"]} {built["CFBundleShortVersionString"]} ({built["CFBundleVersion"]}), {built["DTSDKName"]}')

if args.live or args.expected_sha:
    check(documents["privacyApproved"] is True and documents["publisher"].strip(), "Privacy policy is a draft")
    for path in ["/api/healthz", "/api/auth/native-device/config", "/ios/support", "/ios/privacy"]:
        try:
            url = "https://xn--80avakiab.xn--p1ai" + path
            # Deliberately do not follow a login redirect, even on the same origin.
            result = subprocess.check_output(["curl", "-q", "-fsS", "--max-time", "15", "-w",
                                              "\\n%{http_code} %{content_type}", url], text=True)
            body, status = result.rsplit("\n", 1)
            if path.startswith("/api/"):
                data = json.loads(body)
                check(status.startswith("200 application/json"), path + " invalid response")
                if path == "/api/healthz":
                    print("Deployed service:", data.get("version"))
                    check(data.get("ok") and data.get("service") == "rollapp"
                          and data.get("capabilities", {}).get("nativeDeviceAuth") is True, "Service or pairing unavailable")
                    check(not args.expected_sha or data.get("version") == args.expected_sha, "Unexpected service SHA")
                else:
                    check(data.get("enabled") is True, "Pairing is disabled")
            else:
                doc = documents[path.split("/")[-1]]
                expected = [documents["updated"], documents["publisher"], doc["title"], doc["intro"]]
                for section in doc["sections"]:
                    expected.extend((section["heading"], section["text"]))
                text = html.unescape(body)
                check(status.startswith("200 text/html") and "<script" not in body.lower()
                      and "Предварительная редакция" not in text and f'mailto:{documents["email"]}' in body
                      and all(value in text for value in expected),
                      path + " is missing or out of sync")
        except (subprocess.CalledProcessError, ValueError, AttributeError) as error:
            errors.append(f"{path}: {error}")

if errors:
    raise SystemExit("\n".join("FAIL " + error for error in errors))
print("PASS iOS technical checks. Signing and App Review require separate verification.")
