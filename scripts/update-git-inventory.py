"""Regenerate one reviewed inventory from the SHA-256 pinned official tarball."""
import argparse
import hashlib
import json
import posixpath
import tarfile
from pathlib import Path, PurePosixPath


def digest(stream):
    checksum = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        checksum.update(block)
    return checksum.hexdigest()


def inventory(archive):
    rows = {}
    for member in archive:
        path = PurePosixPath(member.name)
        if path == PurePosixPath("."):
            continue
        if path.is_absolute() or ".." in path.parts or path in rows:
            raise ValueError(f"Invalid archive path: {member.name}")
        if member.isdir():
            kind, value = "d", ""
        elif member.issym():
            link = posixpath.normpath(posixpath.join(str(path.parent), member.linkname))
            if link.startswith(("/", "../")) or link == "..":
                raise ValueError(f"Link escapes runtime: {path} -> {member.linkname}")
            kind, value = "l", member.linkname
        elif member.isfile():
            with archive.extractfile(member) as stream:
                kind, value = "f", digest(stream)
        else:
            raise ValueError(f"Review new archive entry type at {path}")
        rows[path] = [str(path), kind, value, member.mode & 0o777]
    return sorted(rows.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("linux-x64", "win32-x64"))
    parser.add_argument("tarball", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1] / "runtime"
    release = json.loads((root / "assets.json").read_text())[args.target]
    with args.tarball.open("rb") as stream:
        if digest(stream) != release["sha256"]:
            parser.error(f"SHA-256 does not match runtime/assets.json for {args.target}")
        stream.seek(0)
        with tarfile.open(fileobj=stream, mode="r|gz") as archive:
            rows = inventory(archive)
    lines = (json.dumps(row, separators=(",", ":"), ensure_ascii=False) for row in rows)
    (root / "manifests" / f"{args.target}.json").write_text("[\n  " + ",\n  ".join(lines) + "\n]\n")
