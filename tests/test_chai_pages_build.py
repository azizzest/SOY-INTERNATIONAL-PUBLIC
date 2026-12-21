import tempfile
import unittest
import hashlib
import json
from pathlib import Path

from tools.build_chai_pages import assemble, frontend_build_environment, validate_integrated_headers, static_routes


class ChaiPagesBuildTests(unittest.TestCase):
    def test_vite_header_source_matches_reviewed_chai_pages_header(self):
        root = Path(__file__).resolve().parents[1]
        public_headers = (root / "apps/chai/public/_headers").read_bytes()
        reviewed_headers = (root / "deploy/pages/chai/_headers").read_bytes()
        self.assertEqual(public_headers, reviewed_headers)
        self.assertNotIn(b"Strict-Transport-Security:", public_headers)
        self.assertIn(b"X-Robots-Tag: noindex, nofollow, noarchive", public_headers)
        self.assertIn(b"/sw.js\n  ! Cache-Control\n  Cache-Control: no-cache", public_headers)

    def test_frontend_child_environment_excludes_publication_scanner_secrets(self):
        build_env = frontend_build_environment({
            "PATH": "/usr/bin",
            "SECURITY_PRIVATE_MARKERS": "private-sentinel",
            "SECURITY_CANDIDATE_SHA": "candidate-sentinel",
            "VITE_CHAI_API_ENABLED": "false",
        })
        self.assertEqual(build_env["PATH"], "/usr/bin")
        self.assertEqual(build_env["VITE_CHAI_API_ENABLED"], "true")
        self.assertFalse(any(key.startswith("SECURITY_") for key in build_env))

    def test_public_university_snapshot_is_verified_before_enabling(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)
            self.assertEqual(frontend_build_environment({}, app)["VITE_PUBLIC_UNIVERSITY_SNAPSHOT"], "false")
            catalogue = app / "public/catalogue"
            catalogue.mkdir(parents=True)
            payload = {"schema_version": 1, "source_version": "test", "as_of": "2026-12-16T00:00:00Z",
                       "catalog": {"records": [], "total": 0, "next_cursor": None}}
            raw = json.dumps(payload).encode()
            (catalogue / "universities-v1.json").write_bytes(raw)
            manifest = {"schema_version": 1, "source_version": "test", "as_of": payload["as_of"],
                        "sha256": hashlib.sha256(raw).hexdigest(), "record_count": 0}
            (catalogue / "universities-v1.metadata.json").write_text(json.dumps(manifest))
            self.assertEqual(frontend_build_environment({}, app)["VITE_PUBLIC_UNIVERSITY_SNAPSHOT"], "true")
            (catalogue / "universities-v1.json").write_bytes(raw + b" ")
            with self.assertRaises(ValueError):
                frontend_build_environment({}, app)

    def test_builder_adds_nested_chai_dist_to_exact_scanner_artifact_roots(self):
        from tools.build_chai_pages import publication_scan_environment
        scan_env = publication_scan_environment({"SECURITY_ARTIFACT_ROOTS": "dist,build"})
        self.assertEqual(scan_env["SECURITY_ARTIFACT_ROOTS"], "dist,build,apps/chai/dist")

    def make_dist(
        self,
        root: Path,
        worker: bytes = b"export default {};",
        *,
        include_worker: bool = True,
    ) -> tuple[Path, Path, Path]:
        dist = root / "dist"
        dist.mkdir()
        files = {
            "index.html": b"<!doctype html>",
            "_headers": b"/*\n  X-Content-Type-Options: nosniff\n",
            "manifest.webmanifest": b"{}",
            "sw.js": b"self.addEventListener('fetch', () => {});",
        }
        if include_worker:
            files["_worker.js"] = worker
        for name, value in files.items():
            (dist / name).write_bytes(value)
        canonical = root / "canonical-worker.js"
        canonical.write_bytes(b"export default {};")
        headers = root / "integrated-headers"
        headers.write_text(
            "/*\n"
            "  X-Robots-Tag: noindex, nofollow, noarchive\n"
            "  Cross-Origin-Opener-Policy: same-origin\n"
            "  Cross-Origin-Resource-Policy: same-origin\n"
            "  Content-Security-Policy: worker-src 'self'\n"
            "/index.html\n  Cache-Control: no-cache, must-revalidate\n"
            "/assets/*.js\n  Cache-Control: public, max-age=31536000, immutable\n"
            "/sw.js\n  ! Cache-Control\n  Cache-Control: no-cache\n",
            encoding="utf-8",
        )
        return dist, canonical, headers

    def test_assembles_complete_artifact_and_preserves_canonical_worker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist, worker, headers = self.make_dist(root)
            output = root / "public-export"
            result = assemble(dist, output, worker, headers)
            self.assertEqual(result["files"], 6)
            self.assertEqual((output / "_worker.js").read_bytes(), worker.read_bytes())
            self.assertEqual((output / "_headers").read_bytes(), headers.read_bytes())
            self.assertTrue((output / "index.html").is_file())

    def test_dist_does_not_need_worker_and_final_artifact_uses_canonical_worker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist, worker, headers = self.make_dist(root, include_worker=False)
            output = root / "public-export"
            result = assemble(dist, output, worker, headers)
            self.assertEqual(result["files"], 6)
            self.assertEqual(result["bytes"], sum(path.stat().st_size for path in output.rglob("*") if path.is_file()))
            self.assertEqual(len(result["file_sha256"]), 6)
            self.assertTrue((output / "_worker.js").is_file())
            self.assertEqual((output / "_worker.js").read_bytes(), worker.read_bytes())

    def test_static_bypass_only_lists_exact_public_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("assets/app-abc.js", "curriculum/v1/hsk-1.json", "api/private.json",
                         "assets/.env", "app/data/character.json", "sw.js", "vendor/lib.js"):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("fixture")
            routes = static_routes(root)
            self.assertEqual(routes["include"], ["/*"])
            self.assertEqual(set(routes["exclude"]), {"/assets/app-abc.js", "/curriculum/v1/hsk-1.json", "/vendor/lib.js"})

    def test_dist_worker_is_replaced_by_canonical_worker(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist, worker, headers = self.make_dist(root, b"stale build worker")
            output = root / "public-export"
            assemble(dist, output, worker, headers)
            self.assertEqual((output / "_worker.js").read_bytes(), worker.read_bytes())

    def test_rejects_source_maps_and_sensitive_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist, worker, headers = self.make_dist(root)
            (dist / "assets").mkdir()
            (dist / "assets/app.js.map").write_text("{}")
            with self.assertRaisesRegex(ValueError, "forbidden Pages artifact path"):
                assemble(dist, root / "public-export", worker, headers)

    def test_does_not_overwrite_existing_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist, worker, headers = self.make_dist(root)
            output = root / "public-export"
            output.mkdir()
            with self.assertRaisesRegex(ValueError, "already exists"):
                assemble(dist, output, worker, headers)

    def test_rejects_incomplete_header_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "headers"
            path.write_text("/*\n  Content-Security-Policy: default-src 'self'\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "omit a required CHAI or SOY policy"):
                validate_integrated_headers(path)

    def test_rejects_service_worker_cache_rule_without_detach(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "headers"
            path.write_text(
                "/*\n"
                "  X-Robots-Tag: noindex, nofollow, noarchive\n"
                "  Cross-Origin-Opener-Policy: same-origin\n"
                "  Cross-Origin-Resource-Policy: same-origin\n"
                "  Content-Security-Policy: worker-src 'self'\n"
                "/index.html\n  Cache-Control: no-cache, must-revalidate\n"
                "/*.js\n  Cache-Control: public, max-age=31536000, immutable\n"
                "/sw.js\n  Cache-Control: no-cache\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "omit a required CHAI or SOY policy"):
                validate_integrated_headers(path)


if __name__ == "__main__":
    unittest.main()
