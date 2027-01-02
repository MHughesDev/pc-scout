"""Package the reviewed local build. No AWS client, uploads or credentials."""
import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def package(dist):
    code = (dist / 'index.cjs').read_bytes()
    if not code:
        raise ValueError('Empty connector build')
    path = dist / 'connector.zip'
    # A standalone index.js defaults to CommonJS in the Lambda zip.
    handler = ZipInfo('index.js')
    handler.external_attr = 0o100644 << 16
    with ZipFile(path, 'w') as archive:
        archive.writestr(handler, code, compress_type=ZIP_DEFLATED)
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)


if __name__ == '__main__':
    package(Path(__file__).resolve().parents[2] / 'apps' / 'connector' / 'dist')
