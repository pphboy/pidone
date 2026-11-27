"""Write Unix PAX or Windows ZIP archives, retaining upstream file modes."""
import argparse
import json
import os
import shutil
import stat
import tarfile
import zipfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("root", type=Path)
parser.add_argument("entries", nargs="+")
format_options = parser.add_mutually_exclusive_group()
format_options.add_argument("--gzip", action="store_true")
format_options.add_argument("--zip", action="store_true")
parser.add_argument("--runtime-target", choices=["win32-x64", "linux-x64"])
args = parser.parse_args()

# Windows cannot represent the POSIX mode bits from the upstream tarball.
# Carry those original bits in the final archive on both build platforms.
runtime_modes = {}
if args.runtime_target:
    manifest = Path(__file__).resolve().parents[1] / "runtime/manifests" / (args.runtime_target + ".json")
    prefix = "pidone/runtime/git/" + args.runtime_target
    runtime_modes = {prefix + "/" + path: mode for path, _, _, mode in json.loads(manifest.read_text())}
    runtime_modes[prefix] = 0o755


def archive_metadata(header):
    header.uid = header.gid = 0
    header.uname = header.gname = ""
    if header.name in runtime_modes:
        header.mode = runtime_modes[header.name]
    return header

if args.zip:
    with zipfile.ZipFile(args.output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for entry in args.entries:
            root = args.root / entry
            for directory, dirs, files in os.walk(root):
                for name in sorted(dirs + files):
                    path = Path(directory) / name
                    status = path.lstat()
                    if path.is_symlink() or getattr(status, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                        raise ValueError(f"Windows release contains a filesystem link: {path}")
                    relative = path.relative_to(args.root).as_posix()
                    info = zipfile.ZipInfo.from_file(path, arcname=relative, strict_timestamps=False)
                    info.create_system = 3  # Store Unix mode metadata even when writing on Windows.
                    mode = runtime_modes.get(relative, stat.S_IMODE(status.st_mode))
                    info.external_attr = ((stat.S_IFMT(status.st_mode) | mode) << 16) | (0x10 if path.is_dir() else 0)
                    if path.is_dir():
                        archive.writestr(info, b"")
                    else:
                        info.compress_type = zipfile.ZIP_DEFLATED
                        with path.open("rb") as source, archive.open(info, "w") as destination:
                            shutil.copyfileobj(source, destination, length=1024 * 1024)
else:
    options = {"compresslevel": 6} if args.gzip else {}
    with tarfile.open(args.output, "w:gz" if args.gzip else "w:", format=tarfile.PAX_FORMAT,
                      dereference=False, **options) as archive:
        for name in args.entries:
            archive.add(args.root / name, arcname=name, filter=archive_metadata)
