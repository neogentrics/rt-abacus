#!/bin/sh
# Proves the Linux packages on a clean Fedora, in throwaway containers (needs podman, and /dev/fuse for the AppImage part).
#   npm run dist:linux && sh scripts/fedora-check.sh [folder with the packages, default dist]
# 1. The .rpm: dnf installs it on a bare Fedora and must bring in everything itself; no library may be missing; the app's window loads.
# 2. The AppImage: runs, mounted through FUSE, on a Fedora that has no libfuse2. It carries no GTK, so the container is first given the
#    desktop libraries (and fusermount3) that Fedora Workstation already has.
# The screen (Xvfb) is installed only to run the check without a monitor.
set -eu
dist=$(cd "${1:-dist}" && pwd)
image=${FEDORA_IMAGE:-registry.fedoraproject.org/fedora:latest}
screen='xorg-x11-server-Xvfb xorg-x11-xauth'

echo "== rpm on a clean $image"
podman run --rm --security-opt seccomp=unconfined -v "$dist:/pkg:ro" "$image" sh -euc '
  . /etc/os-release; echo "$PRETTY_NAME"
  dnf -q -y install /pkg/*.rpm >/dev/null
  dir="/opt/RT Abacus"
  missing=$(for f in "$dir/rt-abacus" "$dir"/*.so*; do ldd "$f"; done | grep "not found" | sort -u || true)
  [ -z "$missing" ] || { echo "MISSING LIBRARIES:"; echo "$missing"; exit 1; }
  echo "ok - dnf installed it and no library is missing"
  command -v rt-abacus >/dev/null; ls /usr/share/applications/rt-abacus.desktop >/dev/null; ls /usr/share/icons/hicolor/48x48/apps/rt-abacus.png /usr/share/icons/hicolor/256x256/apps/rt-abacus.png >/dev/null; echo "ok - command and menu entry are there"
  dnf -q -y install '"$screen"' >/dev/null
  useradd -m tester
  su tester -c "xvfb-run -a timeout 120 rt-abacus --smoke" 2>&1 | grep -x "rtabacus: window loaded" # no such line, no pass
  echo "ok - the installed app starts"
'

echo "== AppImage on a clean $image without libfuse2"
podman run --rm --device /dev/fuse --cap-add SYS_ADMIN --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt label=disable -v "$dist:/pkg:ro" "$image" sh -euc '
  dnf -q -y install gtk3 nss alsa-lib mesa-libgbm libXScrnSaver libXtst at-spi2-core libnotify fuse3 '"$screen"' >/dev/null
  if rpm -q fuse-libs >/dev/null 2>&1 || ldconfig -p | grep -q "libfuse\.so\.2"; then echo "libfuse2 is installed: this would prove nothing"; exit 1; fi
  echo "ok - libfuse2 is not on this system"
  cp /pkg/*.AppImage /tmp/app.AppImage; chmod 755 /tmp/app.AppImage
  (cd /tmp && ./app.AppImage --appimage-extract >/dev/null)
  if ls /tmp/squashfs-root/usr/lib | grep -E "indicator|gconf"; then echo "the AppImage still carries libraries it should not"; exit 1; fi
  echo "ok - no indicator or GConf library inside"
  useradd -m tester
  su tester -c "xvfb-run -a timeout 180 /tmp/app.AppImage --smoke" 2>&1 | grep -x "rtabacus: window loaded" # no such line, no pass
  echo "ok - the AppImage starts"
'
echo "fedora check: passed"
