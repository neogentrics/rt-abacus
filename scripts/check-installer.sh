#!/usr/bin/env bash
# Opens the built Windows files and fails if the WinShell plug-in or elevate.exe is in any of them (see
# scripts/trim-installer.cjs). Run after npm run dist:win. SEVENZIP names the 7-Zip program (default: 7z), DIST the built folder.
set -euo pipefail
zip="${SEVENZIP:-7z}"
dist="${DIST:-dist}"
version=$(node -p "require('./package.json').version") # dist may still hold older builds
setup=$(ls "$dist/RT-Abacus-Setup-$version.exe")
portable=$(ls "$dist/RT-Abacus-$version-Portable.exe")
look=$(mktemp -d)
if command -v cygpath > /dev/null; then look=$(cygpath -m "$look"); fi # 7-Zip is a Windows program: give it a Windows path
trap 'rm -rf "$look"' EXIT

absent() { if grep -iq "$1" "$2"; then echo "$1 is in $3"; exit 1; fi; }
present() { if ! grep -iq "$1" "$2"; then echo "$1 is not in $3: the check is not looking at the right thing"; exit 1; fi; }

for file in "$setup" "$portable"; do
  "$zip" l "$file" > "$look/list.txt"
  present 'System.dll' "$look/list.txt" "$file"
  absent 'winshell' "$look/list.txt" "$file"
done

# The uninstaller is inside the installer, and the app files are inside its plug-in folder.
"$zip" x -y "-o$look/inside" "$setup" > /dev/null
uninstaller=$(find "$look/inside" -name 'Uninstall*.exe' | head -1)
appfiles=$(find "$look/inside" -name 'app-64.7z' | head -1)
[ -n "$uninstaller" ] && [ -n "$appfiles" ] || { echo 'the uninstaller or the app files were not found inside the installer'; exit 1; }
"$zip" l "$uninstaller" > "$look/uninstaller.txt"
present 'System.dll' "$look/uninstaller.txt" 'the uninstaller'
absent 'winshell' "$look/uninstaller.txt" 'the uninstaller'
"$zip" l "$appfiles" > "$look/app.txt"
present 'app.asar' "$look/app.txt" 'the installer'"'"'s app files'
absent 'elevate' "$look/app.txt" 'the installer'"'"'s app files'
[ ! -e "$dist/win-unpacked/resources/elevate.exe" ] || { echo 'elevate.exe is in $dist/win-unpacked'; exit 1; }
echo 'The installer, its uninstaller and the portable file hold no WinShell, and nothing holds elevate.exe.'
