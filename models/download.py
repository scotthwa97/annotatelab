"""Fetch the SAM 2.1 Hiera Large checkpoint and verify it before use."""
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

NAME = "sam2.1_hiera_large.pt"
URL = f"https://dl.fbaipublicfiles.com/segment_anything_2/092824/{NAME}"
SHA256 = "2647878d5dfa5098f2f8649825738a9345572bae2d4350a2468587ece47dd318"
SIZE = 898083611
TARGET = Path(__file__).resolve().parent / NAME


def verify(path):
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if path.stat().st_size != SIZE or digest != SHA256:
        raise SystemExit(f"Checksum mismatch for {path.name}. Check the file before retrying.")


def main():
    if TARGET.exists():
        verify(TARGET)
        print(f"Verified existing {NAME}")
        return

    print(f"Downloading {NAME} from Meta (898 MB)")
    with NamedTemporaryFile(dir=TARGET.parent, suffix=".part", delete=False) as tmp:
        partial = Path(tmp.name)
    try:
        with urlopen(URL, timeout=90) as source, partial.open("wb") as output:
            while chunk := source.read(1024 * 1024):
                output.write(chunk)
                if output.tell() > SIZE:
                    raise SystemExit("Download is larger than the expected checkpoint.")
                print(f"\r{output.tell() / SIZE:.0%}", end="", flush=True)
        verify(partial)
        partial.replace(TARGET)
        print(f"\nVerified {NAME}")
    finally:
        partial.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
