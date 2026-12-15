"""Issue a home LAN certificate from an exported public key. Requires cryptography >= 42."""

import argparse
import datetime as dt
import ipaddress
import os
from pathlib import Path
import secrets

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def issue(public, address, directory):
    # The signing key lives only in this process. No caller sends the
    # dashboard's private key or imports the CA into a device trust store.
    if not any(address in ipaddress.ip_network(cidr) for cidr in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("Choose a private LAN IPv4 address")
    if not isinstance(public, (ec.EllipticCurvePublicKey, rsa.RSAPublicKey)):
        raise ValueError("Expected an EC or RSA public key")
    directory.mkdir(mode=0o700)
    now = dt.datetime.now(dt.timezone.utc)
    signing = ec.generate_private_key(ec.SECP256R1())
    name = "Serverspace LAN " + secrets.token_hex(4).upper()
    issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Serverspace")])
    loopback = ipaddress.IPv4Address("127.0.0.1")
    names = [x509.IPAddress(address), x509.IPAddress(loopback), x509.DNSName("localhost")]
    constraints = [x509.IPAddress(ipaddress.IPv4Network((ip, 32))) for ip in (address, loopback)]
    constraints.append(x509.DNSName("localhost"))

    def certificate(key, ca):
        builder = (
            x509.CertificateBuilder()
            .serial_number(x509.random_serial_number())
            .issuer_name(issuer)
            .subject_name(issuer if ca else subject)
            .public_key(key)
            .not_valid_before(now - dt.timedelta(minutes=10))
            .not_valid_after(now + dt.timedelta(days=366 if ca else 365))
            .add_extension(x509.BasicConstraints(ca=ca, path_length=0 if ca else None), critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(signing.public_key()), critical=False)
            .add_extension(x509.KeyUsage(
                digital_signature=not ca, content_commitment=False,
                key_encipherment=not ca and isinstance(key, rsa.RSAPublicKey),
                data_encipherment=False, key_agreement=False, key_cert_sign=ca,
                crl_sign=ca, encipher_only=False, decipher_only=False,
            ), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        )
        if ca:
            builder = builder.add_extension(x509.NameConstraints(constraints, None), critical=True)
        else:
            builder = builder.add_extension(x509.SubjectAlternativeName(names), critical=False)
        return builder.sign(signing, hashes.SHA256())

    ca = certificate(signing.public_key(), True)
    server = certificate(public, False)
    del signing
    server.verify_directly_issued_by(ca)
    ca.verify_directly_issued_by(ca)
    (directory / "cert.pem").write_bytes(server.public_bytes(serialization.Encoding.PEM))
    (directory / "serverspace-ca.crt").write_bytes(ca.public_bytes(serialization.Encoding.DER))
    print(name)
    print("CA SHA-256", ca.fingerprint(hashes.SHA256()).hex(":").upper())
    print("HTTPS SHA-256", server.fingerprint(hashes.SHA256()).hex(":").upper())


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("existing_cert", type=Path, help="Verified public certificate exported from the server")
    parser.add_argument("address", type=ipaddress.IPv4Address)
    parser.add_argument("output", type=Path, help="A new, private output directory")
    args = parser.parse_args()
    pem = args.existing_cert.read_bytes()
    if not pem.startswith(b"-----BEGIN CERTIFICATE-----") or b"PRIVATE KEY" in pem:
        parser.error("Provide only the server's public certificate in PEM format")
    issue(x509.load_pem_x509_certificate(pem).public_key(), args.address, args.output)
