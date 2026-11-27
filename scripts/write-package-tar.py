"""Build native and source archives with PAX paths and relative symlinks."""
import argparse
import tarfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("root", type=Path)
parser.add_argument("entries", nargs="+")
parser.add_argument("--gzip", action="store_true")
args = parser.parse_args()

options = {"compresslevel": 6} if args.gzip else {}
with tarfile.open(args.output, "w:gz" if args.gzip else "w:", format=tarfile.PAX_FORMAT,
                  dereference=False, **options) as archive:
    for name in args.entries:
        archive.add(args.root / name, arcname=name)
