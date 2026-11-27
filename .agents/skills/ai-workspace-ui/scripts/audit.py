#!/usr/bin/env python3
"""Read-only inventory for an AI workspace UI. Paths are relative to project."""
import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re
import sys

SKIP = {".git", ".pidone", ".agents", ".claude", "node_modules", "dist", "build",
        ".venv", "venv", "__pycache__", ".next", ".cache", "coverage", "vendor",
        "test-results", "playwright-report"}
UI = {".css", ".scss", ".tsx", ".jsx", ".html", ".htm", ".jinja", ".jinja2", ".j2", ".vue", ".svelte", ".ts", ".js"}
ICON_PACKS = {
    "Lucide": r"""(?:from\s*['"](?:lucide(?:-react|-static)?|@lucide/)|\bdata-lucide\s*=|\blucide\.createIcons\b|(?:href|src)\s*=\s*["'][^"']*lucide)""",
    "Heroicons": r"""(?:from\s*['"]@heroicons/|heroicons[./])""",
    "Font Awesome": r"""(?:@fortawesome/|\bfa-(?:solid|regular|brands)\b)""",
    "React Icons": r"""from\s*['"]react-icons(?:/|['"])""",
    "Tabler": r"""(?:@tabler/icons|\bti ti-)""",
    "Bootstrap Icons": r"""(?:bootstrap-icons|\bbi bi-)""",
    "Phosphor": r"""(?:@phosphor-icons/|phosphor-react|\bph ph-)""",
}
COLOR = re.compile(r"(?<![\w-])#(?:[\da-fA-F]{8}|[\da-fA-F]{6}|[\da-fA-F]{4}|[\da-fA-F]{3})(?![\w-])|\b(?:oklch|rgb|rgba|hsl|hsla)\(\s*[-.\d]")
ARBITRARY = re.compile(r"(?:^|[\s\"':])(?:bg|text|border|ring|shadow|rounded|gap|p[trblxy]?|m[trblxy]?)-\[(?!var\(|--)[^\]]+\]")
PALETTE = re.compile(r"(?:^|[\s\"':])(?:bg|text|border|ring)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b")
RAW_METRIC = re.compile(
    r"(?:^|[;{])\s*(?:border-radius|font-size|gap|row-gap|column-gap|padding(?:-[\w-]+)?|"
    r"margin(?:-[\w-]+)?|box-shadow)\s*:\s*[^;{}]*?(?<![\w-])\d*\.?\d+(?:px|rem|em)\b",
    re.I,
)
FRAMEWORKS = {"react": "React", "tailwindcss": "Tailwind CSS", "htmx.org": "HTMX",
              "lucide-react": "Lucide React", "bootstrap": "Bootstrap", "typescript": "TypeScript"}

def files_at(directory):
    for parent, folders, files in os.walk(directory):
        folders[:] = sorted(d for d in folders if d not in SKIP and not d.startswith("."))
        for name in sorted(files):
            path = Path(parent, name)
            if path.is_symlink() or ".prototype." in name or ".min." in name:
                continue
            yield path

def within(root, value, parser):
    path = (root / value).resolve()
    if not path.is_relative_to(root) or not path.exists():
        parser.error(f"path must exist inside project: {value}")
    return path

def inspect(root, scope, owners, limit):
    stack, icons, primitives = defaultdict(set), defaultdict(set), set()
    counts, samples = Counter(), defaultdict(list)
    def finding(kind, file, line):
        counts[kind] += 1
        if len(samples[kind]) < limit:
            samples[kind].append(f"{file}:{line}")
    targets = set(files_at(scope)) if scope.is_dir() else {scope}
    # Include manifests in parent packages even when scanning a feature directory.
    directory = scope if scope.is_dir() else scope.parent
    while directory.is_relative_to(root):
        for name in ("package.json", "components.json", "pyproject.toml", "requirements.txt", "requirements.lock"):
            path = directory / name
            if path.is_file() and not path.is_symlink():
                targets.add(path)
        if directory == root:
            break
        directory = directory.parent
    for path in sorted(targets):
        file = path.relative_to(root).as_posix()
        suffix, name = path.suffix.lower(), path.name
        if name == "components.json":
            primitives.add(file)
            continue
        is_python_manifest = name == "pyproject.toml" or name.startswith("requirements") and suffix in {".txt", ".in", ".lock"}
        if name != "package.json" and not is_python_manifest and suffix not in UI | {".py"}:
            continue
        source = path.read_text(encoding="utf-8", errors="replace")
        if name == "package.json":
            manifest = json.loads(source)
            deps = {**manifest.get("dependencies", {}), **manifest.get("devDependencies", {})}
            for key, label in FRAMEWORKS.items():
                if key in deps:
                    stack[label].add(f"{file} ({deps[key]})")
            continue
        if is_python_manifest:
            for label in ("FastAPI", "Jinja2"):
                if re.search(r"\b" + label + r"\b", source, re.I):
                    stack[label].add(file)
            continue
        if suffix == ".py":
            for module, label in (("fastapi", "FastAPI"), ("jinja2", "Jinja2")):
                if re.search(r"^\s*(?:from|import)\s+" + module + r"\b", source, re.M):
                    stack[label].add(file)
            continue
        if re.search(r"\bhx-(?:get|post|put|patch|delete|swap|target)\s*=", source):
            stack["HTMX"].add(file)
        if suffix in {".html", ".j2", ".jinja", ".jinja2"} and "{%" in source:
            stack["Server templates"].add(file)
            if re.search(r"{%[-+]?\s*macro\s+\w+", source):
                primitives.add(file)
        if suffix in {".html", ".j2", ".jinja", ".jinja2"} and re.search(r"<link\b[^>]+\bbootstrap(?:\.min)?\.css\b", source, re.I):
            stack["Bootstrap"].add(file)
        if suffix in {".tsx", ".jsx"} and re.search(r"""from\s*['"]react['"]""", source):
            stack["React"].add(file)
        if suffix == ".css" and re.search(r"""@(?:import\s*['"]tailwindcss|tailwind\s+(?:base|utilities))""", source):
            stack["Tailwind CSS"].add(file)
        if name in {"ui.tsx", "ui.jsx"} or path.parent.name in {"ui", "macros", "primitives"}:
            primitives.add(file)
        for line, content in enumerate(source.splitlines(), 1):
            for pack, pattern in ICON_PACKS.items():
                if re.search(pattern, content, re.I):
                    icons[pack].add(file)
            if path in owners:
                continue
            if COLOR.search(content):
                finding("literal color", file, line)
            if ARBITRARY.search(content) or PALETTE.search(content):
                finding("unmapped utility candidate", file, line)
            if suffix in {".css", ".scss"} and RAW_METRIC.search(content):
                finding("unmapped CSS metric candidate", file, line)
    print(f"Audit scope: {scope.relative_to(root)}")
    for title, sources in (("Stack evidence", stack), ("Icon use", icons)):
        print(title)
        for label, values in sorted(sources.items()):
            print(f"  {label}: {', '.join(sorted(values)[:max(1, limit)])} ({len(values)} files)")
        if not sources:
            print("  No recognized evidence")
    print("Component owner candidates:", ", ".join(sorted(primitives)[:max(1, limit)]) or "none recognized")
    print("Review candidates (matched lines)")
    for kind, count in sorted(counts.items()):
        print(f"  {kind}: {count}  {' '.join(samples[kind])}")
    if len(icons) > 1:
        print("  Multiple icon families in scope; trace whether they reach the same surface.")
    if not counts:
        print("  No literal-color, metric or utility matches")
    return bool(counts or len(icons) > 1)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--scope", default=".")
    parser.add_argument("--token-file", action="append", default=[])
    parser.add_argument("--limit", type=int, default=4)
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    root = args.project.resolve()
    if not root.is_dir() or args.limit < 0:
        parser.error("expected a project directory and a nonnegative limit")
    scope = within(root, args.scope, parser)
    owners = {within(root, value, parser) for value in args.token_file}
    try:
        found = inspect(root, scope, owners, args.limit)
    except (OSError, ValueError) as error:
        parser.exit(2, f"audit could not complete: {error}\n")
    return int(args.strict and found)

if __name__ == "__main__":
    sys.exit(main())
