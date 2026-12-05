#!/usr/bin/env python3
"""Measure a release command's project directories and filesystems on both hosts."""
import argparse
import base64
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys


def snapshot(groups):
    sizes, volumes = {}, {}
    roots = []
    for root in sorted({Path(raw).resolve() for raw in groups}, key=lambda p: (len(p.parts), p)):
        if any(parent in root.parents for parent in roots):
            continue
        roots.append(root)
        parent = root
        while not parent.exists() and parent != parent.parent:
            parent = parent.parent
        df = subprocess.check_output(["df", "-Pk", str(parent)], text=True).splitlines()[-1].split(None, 5)
        volumes[df[5]] = int(df[2])
        sizes[str(root)] = 0
    existing = [str(root) for root in roots if root.exists()]
    if existing:
        # One traversal prevents counting shared hard links twice across roots.
        result = subprocess.run(["du", "-k", "-x", "-d", "2", *existing], capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(result.stderr.strip())
        for line in result.stdout.splitlines():
            amount, path = line.split("\t", 1)
            location = Path(path)
            root = next(r for r in roots if r == location or r in location.parents)
            relative = location.relative_to(root)
            if len(relative.parts) < 2 or relative.parts[0] in {
                ".next", ".git", "releases", "backups", "app", "src", "private", "shared",
            }:
                sizes[path] = int(amount)
    return {"roots": [str(p) for p in roots], "sizes": sizes, "volumes": volumes}


def sample(label, paths, target=None, port=None):
    try:
        if not target:
            return snapshot(paths)
        encoded = base64.b64encode(json.dumps(paths).encode()).decode()
        ssh = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]
        if port:
            ssh += ["-p", port]
        cmd = ssh + ["--", target, "python3 - --snapshot " + shlex.quote(encoded)]
        result = subprocess.run(cmd, input=Path(__file__).read_text(), capture_output=True, text=True, check=True)
        return json.loads(result.stdout)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"{label} disk measurement unavailable: {error}", file=sys.stderr, flush=True)
        return None


def change(before, after):
    delta = after - before
    action = "used" if delta > 0 else "freed" if delta < 0 else "unchanged"
    return f"{before:,} -> {after:,} KiB ({abs(delta):,} KiB {action})"


def report(label, before, after):
    print(f"\n{label} release disk report", flush=True)
    if before is None or after is None:
        print("Incomplete measurements; delta unavailable.")
        return
    a, b = before["sizes"], after["sizes"]
    roots = before["roots"]
    if roots != after["roots"]:
        print("Measurement roots changed during release; delta unavailable.")
        return
    print("Project folders combined:", change(sum(a[p] for p in roots), sum(b[p] for p in roots)))
    for path in sorted(a.keys() | b.keys()):
        old, new = a.get(path, 0), b.get(path, 0)
        if old != new or path not in a or path not in b:
            action = "created" if path not in a else "removed" if path not in b else "changed"
            print(f"  {action} {path}: {change(old, new)}")
    for mount in sorted(before["volumes"].keys() & after["volumes"].keys()):
        print("Total filesystem used", mount, change(before["volumes"][mount], after["volumes"][mount]))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target")
    parser.add_argument("--local-label", default="Mac")
    parser.add_argument("--port")
    parser.add_argument("--mac", action="append", default=[])
    parser.add_argument("--server", action="append", default=[])
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    hosts = [(args.local_label, args.mac, None), ("Server", args.server, args.target)]
    hosts = [(name, paths, target) for name, paths, target in hosts if paths]
    baseline = [sample(name, paths, target, args.port) for name, paths, target in hosts]
    command = args.command[1:]
    env = dict(os.environ, ONE_DISK_REPORT_ENTRY=command[1])
    try:
        return subprocess.call(command, env=env)
    finally:
        for (name, paths, target), before in zip(hosts, baseline):
            report(name, before, sample(name, paths, target, args.port))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--snapshot"]:
        print(json.dumps(snapshot(json.loads(base64.b64decode(sys.argv[2])))))
    else:
        sys.exit(main())
