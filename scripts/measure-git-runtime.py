"""Measure regular-file data after extracting a native runtime."""
import json
import os
from pathlib import Path
import stat
import sys


if os.name == "nt":
    import ctypes
    from ctypes import wintypes
    import msvcrt

    class FileStandardInfo(ctypes.Structure):
        _fields_ = [
            ("AllocationSize", ctypes.c_longlong),
            ("EndOfFile", ctypes.c_longlong),
            ("NumberOfLinks", wintypes.DWORD),
            ("DeletePending", ctypes.c_ubyte),
            ("Directory", ctypes.c_ubyte),
        ]

    get_info = ctypes.WinDLL("kernel32", use_last_error=True).GetFileInformationByHandleEx
    get_info.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.POINTER(FileStandardInfo), wintypes.DWORD)
    get_info.restype = wintypes.BOOL

    def allocated_bytes(path, _stat):
        info = FileStandardInfo()
        with path.open("rb") as file:
            handle = msvcrt.get_osfhandle(file.fileno())
            if not get_info(handle, 1, ctypes.byref(info), ctypes.sizeof(info)):  # FileStandardInfo
                raise ctypes.WinError(ctypes.get_last_error())
        return info.AllocationSize
else:
    def allocated_bytes(_path, status):
        return status.st_blocks * 512


logical = allocated = 0
for entry in Path(sys.argv[1]).rglob("*"):
    status = entry.lstat()
    if stat.S_ISREG(status.st_mode):
        logical += status.st_size
        allocated += allocated_bytes(entry, status)
print(json.dumps({"gitFileBytes": logical, "gitAllocatedFileBytes": allocated}))
