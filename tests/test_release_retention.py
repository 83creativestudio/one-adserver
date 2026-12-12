import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

SOURCE = Path(__file__).parents[1] / 'scripts' / 'release-retention.py'
spec = importlib.util.spec_from_file_location('release_retention', SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.now = time.time()

    def tearDown(self):
        self.temp.cleanup()

    def release(self, env, number, age_days=3):
        root = self.root / env
        path = root / 'releases' / 'app' / f'{number:040x}'
        path.mkdir(parents=True)
        (path / 'release.json').write_text(json.dumps({
            'project': 'one-adserver', 'environment': env,
            'component': 'app', 'commit': path.name, 'status': 'healthy',
        }))
        timestamp = self.now - age_days * 86400 + number
        os.utime(path, (timestamp, timestamp))
        return path

    def test_independent_limits_and_active_protection(self):
        for env, previous_count in [('staging', 2), ('production', 5)]:
            paths = [self.release(env, n) for n in range(1, 10)]
            (self.root / env / 'current-app').symlink_to(paths[-1])
            keep, remove = module.plan(self.root / env, env, self.now)
            kept = {p for p, _ in keep}
            removed = {p for p, _ in remove}
            self.assertIn(paths[-1], kept)
            self.assertEqual(kept, set(paths[-previous_count - 1:]))
            self.assertEqual(removed, set(paths[:-previous_count - 1]))

    def test_grace_pin_persistent_and_unverified(self):
        paths = [self.release('staging', n) for n in range(1, 8)]
        root = self.root / 'staging'
        (root / 'current-app').symlink_to(paths[-1])
        (paths[0] / '.keep').touch()
        (paths[1] / 'uploads').mkdir()
        os.utime(paths[2], (self.now, self.now))
        (paths[3] / 'release.json').unlink()
        keep, remove = module.plan(root, 'staging', self.now)
        self.assertTrue(set(paths[:4]).issubset({p for p, _ in keep}))
        self.assertFalse(set(paths[:4]) & {p for p, _ in remove})

    def test_abandoned_run_only_with_ownership_marker(self):
        root = self.root / 'staging'
        runs = root / 'tmp' / 'deploy-runs'
        runs.mkdir(parents=True)
        old = runs / ('a' * 32)
        old.mkdir()
        (old / 'run.json').write_text(json.dumps({'project': 'one-adserver', 'environment': 'staging'}))
        os.utime(old, (self.now - 2 * 86400, self.now - 2 * 86400))
        unknown = runs / ('b' * 32)
        unknown.mkdir()
        keep, remove = module.plan(root, 'staging', self.now)
        self.assertIn(old, {p for p, _ in remove})
        self.assertIn(unknown, {p for p, _ in keep})

    def test_cli_dry_run_shows_paths_without_deleting(self):
        paths = [self.release('staging', n) for n in range(1, 6)]
        root = self.root / 'staging'
        (root / 'current-app').symlink_to(paths[-1])
        result = subprocess.run([sys.executable, str(SOURCE), 'staging', '--fixture-root', str(root)], capture_output=True, text=True, check=True)
        self.assertIn(f'WOULD REMOVE {paths[0]}:', result.stdout)
        self.assertIn(f'KEEP {paths[-1]}: active', result.stdout)
        self.assertTrue(paths[0].exists())
        rejected = subprocess.run([sys.executable, str(SOURCE), 'staging', '--fixture-root', str(root), '--apply'], capture_output=True, text=True)
        self.assertNotEqual(rejected.returncode, 0)
        self.assertTrue(paths[0].exists())


if __name__ == '__main__':
    unittest.main()
