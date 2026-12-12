#!/usr/bin/env python3
"""Conservative, project-only release and abandoned-run retention."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

PROJECT = 'one-adserver'
PRODUCTION = Path('/var/www/one-control-sites/adserver.onedigital.com.cy')
RELEASE = re.compile(r'[0-9a-f]{40}')
RUN = re.compile(r'[0-9a-f]{32}')
GRACE = 24 * 3600


def owned_directory(path, parent, marker, expected):
    if path.is_symlink() or not path.is_dir() or path.parent != parent:
        return False
    marker_path = path / marker
    if marker_path.is_symlink() or not marker_path.is_file():
        return False
    try:
        data = json.loads(marker_path.read_text())
    except (OSError, ValueError):
        return False
    return all(data.get(key) == value for key, value in expected.items())


def contains_persistent_data(path):
    for root, dirs, files in os.walk(path, followlinks=False):
        current = Path(root)
        if current.is_mount() or any(name in {'uploads', 'database', 'backups', 'private', '.git'} for name in dirs):
            return True
        if any(name.startswith('.env') or Path(name).suffix.lower() in {'.db', '.sqlite', '.sql', '.bak', '.pem', '.key'} for name in files):
            return True
        if any((current / name).is_symlink() for name in dirs + files):
            return True
    return False


def plan(root, environment, now=None):
    root = root.resolve()
    now = time.time() if now is None else now
    releases = root / 'releases' / 'app'
    runs = root / 'tmp' / 'deploy-runs'
    current_link = root / 'current-app'
    keep, remove = [], []
    for parent in (root / 'releases', releases, root / 'tmp', runs):
        if parent.is_symlink():
            raise RuntimeError(f'Refusing symlinked cleanup root: {parent}')
    items = []
    if releases.is_dir():
        if not current_link.is_symlink():
            raise RuntimeError(f'Missing active release symlink: {current_link}')
        active = current_link.resolve(strict=True)
        if active.parent != releases or not RELEASE.fullmatch(active.name):
            raise RuntimeError(f'Unexpected active release: {active}')
    else:
        active = None
    for candidate in releases.iterdir() if releases.is_dir() else []:
        if not RELEASE.fullmatch(candidate.name) or not owned_directory(candidate, releases, 'release.json', {'project': PROJECT, 'environment': environment, 'component': 'app', 'commit': candidate.name}):
            keep.append((candidate, 'unverified'))
            continue
        data = json.loads((candidate / 'release.json').read_text())
        if data.get('status') != 'healthy':
            keep.append((candidate, 'not a successful release'))
            continue
        items.append(candidate)
    previous = sorted((p for p in items if p != active), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    limit = 2 if environment == 'staging' else 5
    for candidate in items:
        if candidate == active:
            keep.append((candidate, 'active'))
        elif candidate in previous[:limit]:
            keep.append((candidate, 'recent successful release'))
        elif (candidate / '.keep').exists():
            keep.append((candidate, 'pinned'))
        elif now - candidate.stat().st_mtime < GRACE:
            keep.append((candidate, '24-hour grace period'))
        elif contains_persistent_data(candidate):
            keep.append((candidate, 'persistent data or symlink'))
        else:
            remove.append((candidate, 'past retention'))
    if runs.is_dir():
        for candidate in runs.iterdir():
            if not RUN.fullmatch(candidate.name) or not owned_directory(candidate, runs, 'run.json', {'project': PROJECT, 'environment': environment}):
                keep.append((candidate, 'unverified run'))
            elif now - candidate.stat().st_mtime < GRACE:
                keep.append((candidate, '24-hour run grace period'))
            elif (candidate / '.keep').exists() or contains_persistent_data(candidate):
                keep.append((candidate, 'pinned or contains persistent data'))
            else:
                remove.append((candidate, 'abandoned run'))
    return keep, remove


def disk(root):
    usage = shutil.disk_usage(root)
    return f'{usage.free / 2**30:.2f} GiB free on {root}'


def project_images(apply):
    roots = [PRODUCTION, PRODUCTION / 'staging']
    referenced = set()
    for root in roots:
        if root.is_symlink():
            raise RuntimeError(f'Refusing symlinked site root: {root}')
        folder = root / 'releases' / 'app'
        if folder.is_symlink() or folder.parent.is_symlink():
            raise RuntimeError(f'Refusing symlinked release root: {folder}')
        if not folder.is_dir():
            continue
        for candidate in folder.iterdir():
            if RELEASE.fullmatch(candidate.name) and owned_directory(candidate, folder, 'release.json', {'project': PROJECT, 'commit': candidate.name}):
                data = json.loads((candidate / 'release.json').read_text())
                if isinstance(data.get('image'), str):
                    referenced.add(data['image'])
    result = subprocess.run(['docker', 'image', 'ls', '--filter', 'label=com.one-adserver.project=one-adserver', '--format', '{{.Repository}}:{{.Tag}}'], capture_output=True, text=True, check=True)
    for tag in result.stdout.splitlines():
        if not re.fullmatch(r'one-adserver:release-[0-9a-f]{40}', tag):
            continue
        if tag in referenced:
            print(f'KEEP Docker image {tag}: referenced by a release', flush=True)
            continue
        detail = subprocess.check_output(['docker', 'image', 'inspect', tag, '--format', '{{.Size}}'], text=True).strip()
        print(f'{"REMOVE" if apply else "WOULD REMOVE"} Docker image {tag}: unreferenced; image layers total {int(detail) / 2**20:.1f} MiB (shared layers may remain)', flush=True)
        if apply:
            subprocess.run(['docker', 'image', 'rm', tag], check=True)


def project_builder_cache(apply):
    if subprocess.run(['docker', 'buildx', 'inspect', 'one-adserver'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        print('Project builder cache: no one-adserver builder installed', flush=True)
        return
    print(f'{"PRUNE" if apply else "WOULD PRUNE"} unused cache older than 24 hours in dedicated one-adserver builder only', flush=True)
    if apply:
        subprocess.run(['docker', 'buildx', 'prune', '--builder', 'one-adserver', '--filter', 'until=24h', '--force'], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('environment', choices=['staging', 'production'])
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--fixture-root', type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    root = args.fixture_root or (PRODUCTION / 'staging' if args.environment == 'staging' else PRODUCTION)
    if args.apply and args.fixture_root:
        parser.error('Fixtures are dry-run only')
    if root.is_symlink():
        parser.error(f'Unverified site root: {root}')
    if not root.is_dir():
        if args.apply or args.fixture_root:
            parser.error(f'Unverified site root: {root}')
        print(f'Staging root absent: {root}; no managed staging releases to remove')
        root = PRODUCTION
    lock_path = PRODUCTION / 'private' / '.adserver-deploy.lock' if not args.fixture_root else root / '.test-deploy.lock'
    with open(lock_path, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        print('Before cleanup:', disk(root), flush=True)
        keep, remove = plan(root, args.environment) if root != PRODUCTION or args.environment == 'production' else ([], [])
        for path, reason in keep:
            print(f'KEEP {path}: {reason}', flush=True)
        for path, reason in remove:
            size = subprocess.check_output(['du', '-sk', str(path)], text=True).split()[0]
            print(f'{"REMOVE" if args.apply else "WOULD REMOVE"} {path}: {reason}; estimated {size} KiB', flush=True)
            if args.apply:
                shutil.rmtree(path)
        if not args.fixture_root:
            for protected in (PRODUCTION / 'backups', PRODUCTION / 'private', Path('/var/lib/docker/volumes/one-adserver_database/_data'), Path('/var/lib/docker/volumes/one-adserver_uploads/_data')):
                print(f'KEEP {protected}: persistent backup, secret, or volume', flush=True)
            print('PRESERVE all other projects and developer caches', flush=True)
            project_images(args.apply)
            project_builder_cache(args.apply)
        print('After cleanup:', disk(root), flush=True)


if __name__ == '__main__':
    main()
