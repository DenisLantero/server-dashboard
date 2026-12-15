#!/data/data/com.termux/files/usr/bin/sh
# Extract a local runtime without upgrading the other Termux services.
set -eu
umask 077
cd "$HOME/server/serverspace"
test ! -e runtime
work=$(mktemp -d "$PWD/runtime-stage.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
(
    cd "$work"
    apt-get download nodejs-lts libicu c-ares openssl openssl-tool
    for package in ./*.deb; do dpkg-deb --extract "$package" tree; done
    base="$work/tree$PREFIX"
    export LD_LIBRARY_PATH="$base/lib:$PREFIX/lib"
    "$base/bin/openssl" version
    "$base/bin/node" -e '
      const db = new (require("node:sqlite").DatabaseSync)(":memory:");
      console.log(process.version, process.platform, process.arch, db.prepare("SELECT sqlite_version()").get());
      db.close();
      require("node:child_process").execFileSync("python3", ["--version"]);
    '
)
mv "$work/tree" runtime
