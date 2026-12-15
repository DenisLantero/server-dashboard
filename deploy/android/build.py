"""Build a signed, single-server Android app using only the Android SDK and a JDK."""

import argparse
import hashlib
import ipaddress
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit
import zipfile


SOURCE = Path(__file__).resolve().parent


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def parse_origin(value):
    url = urlsplit(value)
    address = ipaddress.IPv4Address(url.hostname)
    networks = ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")
    if not any(address in ipaddress.ip_network(cidr) for cidr in networks):
        raise ValueError("Choose a private LAN IPv4 address")
    if url.port == 0:
        raise ValueError("Invalid port")
    origin = "https://" + str(address)
    if url.port and url.port != 443:
        origin += ":" + str(url.port)
    if value not in (origin, origin + "/"):
        raise ValueError("Use an HTTPS origin without a path, credentials or query")
    return origin, str(address)


def signing_key(directory, initialize):
    key = directory / "release.p12"
    password = directory / "password"
    if initialize:
        directory.mkdir(mode=0o700)
        password.write_text(secrets.token_hex(32) + "\n")
        run("keytool", "-genkeypair", "-alias", "serverspace", "-keyalg", "RSA",
            "-keysize", "3072", "-validity", "10000", "-storetype", "PKCS12",
            "-dname", "CN=Serverspace Android", "-keystore", key, "-storepass:file", password)
    for path in (directory, password, key):
        if path.is_symlink() or path.stat().st_mode & 0o077 or path.stat().st_uid != os.getuid():
            raise ValueError("The Android signing directory and files must be private")
    return key, password


def build(args):
    origin, address = parse_origin(args.origin)
    sdk = Path(os.environ["ANDROID_HOME"]).resolve()
    platform = sdk / "platforms/android-37.0/android.jar"
    tools = sdk / "build-tools/37.0.0"
    if not platform.is_file() or not (tools / "apksigner").is_file():
        raise SystemExit("Install Android SDK Platform 37.0 and Build Tools 37.0.0")
    if SOURCE.parents[1] in args.signing.resolve().parents:
        raise SystemExit("Keep the Android signing directory outside the repository")
    if args.output.exists():
        raise SystemExit("Choose a new output directory")

    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        res = work / "res"
        shutil.copytree(SOURCE / "res", res)
        (res / "raw").mkdir()
        # Re-encode just the public CA. The server's TLS key stays on its host.
        ca = work / "ca.pem"
        run("openssl", "x509", "-in", args.data / "serverspace-ca.crt", "-inform", "DER", "-out", ca)
        run("openssl", "verify", "-x509_strict", "-purpose", "sslserver", "-verify_ip", address,
            "-CAfile", ca, "-no-CApath", "-no-CAstore", args.data / "cert.pem")
        run("openssl", "x509", "-in", ca, "-outform", "DER", "-out", res / "raw/serverspace_ca.der")
        (res / "values/endpoint.xml").write_text(
            '<resources><string name="origin" translatable="false">' + origin + '</string></resources>')

        generated = work / "generated"
        classes = work / "classes"
        dex = work / "dex"
        for directory in (generated, classes, dex):
            directory.mkdir()
        unsigned = work / "resources.apk"
        aligned = work / "aligned.apk"
        apk = work / "serverspace.apk"
        run(tools / "aapt2", "compile", "--dir", res, "-o", work / "res.zip")
        run(tools / "aapt2", "link", "-I", platform, "--manifest", SOURCE / "AndroidManifest.xml",
            "--java", generated, "-o", unsigned, work / "res.zip")
        run("javac", "-encoding", "UTF-8", "--release", "8", "-classpath", platform, "-d", classes,
            *generated.rglob("*.java"), *SOURCE.glob("*.java"))
        run(tools / "d8", "--release", "--min-api", "26", "--lib", platform, "--output", dex,
            *classes.rglob("*.class"))
        with zipfile.ZipFile(unsigned, "a", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.write(dex / "classes.dex", "classes.dex")
        run(tools / "zipalign", "-f", "4", unsigned, aligned)
        key, password = signing_key(args.signing, args.init_key)
        run(tools / "apksigner", "sign", "--ks", key, "--ks-key-alias", "serverspace",
            "--ks-pass", "file:" + str(password), "--v4-signing-enabled", "false",
            "--out", apk, aligned)
        run(tools / "apksigner", "verify", "--verbose", "--print-certs", apk)
        run(tools / "zipalign", "-c", "4", apk)
        digest = hashlib.sha256(apk.read_bytes()).hexdigest()
        args.output.mkdir(mode=0o700)
        shutil.copyfile(apk, args.output / apk.name)
        (args.output / "serverspace.apk.sha256").write_text(digest + "\n")
        print("APK SHA-256", digest)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Private HTTPS origin, including the port")
    parser.add_argument("data", type=Path, help="Directory containing public cert.pem and serverspace-ca.crt")
    parser.add_argument("signing", type=Path, help="Private release signing directory outside Git")
    parser.add_argument("output", type=Path, help="New directory for the signed APK and checksum")
    parser.add_argument("--init-key", action="store_true", help="Generate a long-lived key for the first release")
    build(parser.parse_args())
