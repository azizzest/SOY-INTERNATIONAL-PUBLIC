#!/usr/bin/env python3
"""Build the approved CHAI app as a SOY Pages artifact without changing SOY routes."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

MAX_FILES = 20_000
MAX_FILE_BYTES = 25 * 1024 * 1024
FORBIDDEN_SUFFIXES = {".map", ".pem", ".key", ".p12", ".sql", ".dump", ".db", ".sqlite", ".sqlite3"}
REQUIRED_DIST_FILES = {"index.html", "_headers", "manifest.webmanifest", "sw.js"}
REQUIRED_STAGED_FILES = REQUIRED_DIST_FILES | {"_worker.js"}


def validate_dist(dist: Path, worker_source: Path) -> dict:
    if not dist.is_dir() or dist.is_symlink():
        raise ValueError("CHAI build output is missing or unsafe")
    if worker_source.is_symlink() or not worker_source.is_file():
        raise ValueError("canonical SOY Pages Worker is missing or unsafe")
    files = []
    for path in dist.rglob("*"):
        if path.is_symlink():
            raise ValueError("symlinks are not allowed in the Pages artifact")
        if not path.is_file():
            continue
        rel = path.relative_to(dist).as_posix()
        if path.name.startswith(".env") or path.suffix.lower() in FORBIDDEN_SUFFIXES:
            raise ValueError(f"forbidden Pages artifact path: {rel}")
        if path.stat().st_size > MAX_FILE_BYTES:
            raise ValueError(f"Pages artifact file exceeds size limit: {rel}")
        files.append(path)
    if len(files) > MAX_FILES:
        raise ValueError("Pages artifact exceeds file-count limit")
    names = {p.relative_to(dist).as_posix() for p in files}
    missing = sorted(REQUIRED_DIST_FILES - names)
    if missing:
        raise ValueError(f"Pages artifact is missing required files: {', '.join(missing)}")
    return {"files": len(files), "bytes": sum(p.stat().st_size for p in files)}


def validate_integrated_headers(headers_source: Path) -> bytes:
    raw = headers_source.read_bytes()
    text = raw.decode("utf-8")
    required = (
        "X-Robots-Tag: noindex, nofollow, noarchive",
        "Cross-Origin-Opener-Policy: same-origin",
        "Cross-Origin-Resource-Policy: same-origin",
        "Content-Security-Policy:",
        "worker-src 'self'",
        "Cache-Control: no-cache, must-revalidate",
        "Cache-Control: public, max-age=31536000, immutable",
        "/sw.js\n  ! Cache-Control\n  Cache-Control: no-cache",
    )
    if any(token not in text for token in required):
        raise ValueError("integrated Pages headers omit a required CHAI or SOY policy")
    if "Strict-Transport-Security:" in text:
        raise ValueError("HSTS is controlled by the approved Cloudflare zone policy, not the Pages artifact")
    return raw


def static_routes(dist: Path) -> dict:
    """Bypass Pages Functions only for exact, public build files."""
    roots = ("assets/", "curriculum/v1/", "catalogue/", "vendor/")
    extensions = {".js", ".css", ".json", ".txt", ".woff", ".woff2", ".svg", ".webp", ".png", ".jpg", ".ico"}
    paths = []
    for path in sorted(dist.rglob("*")):
        if not path.is_file() or path.is_symlink() or path.suffix.lower() not in extensions:
            continue
        relative = path.relative_to(dist).as_posix()
        if relative.startswith(roots) and re.fullmatch(r"[A-Za-z0-9_./-]+", relative) and all(
            part and not part.startswith(".") for part in relative.split("/")
        ):
            paths.append("/" + relative)
    # Pages permits at most 100 combined routing rules.
    return {"version": 1, "include": ["/*"], "exclude": paths[:99]}


def assemble(dist: Path, output: Path, worker_source: Path, headers_source: Path) -> dict:
    if output.exists() or output.is_symlink():
        raise ValueError("output path already exists; use a fresh destination")
    if headers_source.is_symlink() or not headers_source.is_file():
        raise ValueError("reviewed integrated Pages headers are missing or unsafe")
    expected_headers = validate_integrated_headers(headers_source)
    validate_dist(dist, worker_source)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="chai-pages-", dir=output.parent) as scratch:
        staged = Path(scratch) / "site"
        shutil.copytree(dist, staged)
        shutil.copyfile(worker_source, staged / "_worker.js")
        shutil.copyfile(headers_source, staged / "_headers")
        (staged / "_routes.json").write_text(json.dumps(static_routes(dist), separators=(",", ":")) + "\n")
        staged_names = {
            path.relative_to(staged).as_posix()
            for path in staged.rglob("*")
            if path.is_file()
        }
        missing_staged = sorted(REQUIRED_STAGED_FILES - staged_names)
        if missing_staged:
            raise ValueError(f"staged Pages artifact is missing required files: {', '.join(missing_staged)}")
        if (staged / "_worker.js").read_bytes() != worker_source.read_bytes():
            raise ValueError("staged Pages Worker failed byte verification")
        if (staged / "_headers").read_bytes() != expected_headers:
            raise ValueError("staged Pages headers failed byte verification")
        os.replace(staged, output)
    file_hashes = {}
    total_bytes = 0
    for path in sorted(output.rglob("*")):
        if path.is_file():
            content = path.read_bytes()
            file_hashes[path.relative_to(output).as_posix()] = hashlib.sha256(content).hexdigest()
            total_bytes += len(content)
    return {"files": len(file_hashes), "bytes": total_bytes, "file_sha256": file_hashes}


def run_publication_scan(project: Path, env: dict) -> None:
    scanner = project / "apps/chai/tools/security/publication-scan.mjs"
    subprocess.run(["node", str(scanner), str(project)], cwd=project, env=env, check=True)


def frontend_build_environment(env: dict, app: Optional[Path] = None) -> dict:
    """Keep publication scanner secrets out of npm lifecycle/build processes."""
    build_env = {key: value for key, value in env.items() if not key.startswith("SECURITY_")}
    build_env["VITE_CHAI_API_ENABLED"] = "true"
    # The non-graded practice route is production-authorized and its Worker
    # manifest remains authenticated and batch-scoped. Keep an explicit false
    # override for controlled rollbacks or isolated builds.
    build_env["VITE_CHAI_AUDIO_ENABLED"] = env.get("VITE_CHAI_AUDIO_ENABLED", "true")
    curriculum = app / "public/curriculum/v1" if app else None
    build_env["VITE_PUBLIC_CURRICULUM_SNAPSHOT"] = "false"
    if curriculum and (curriculum / "manifest.json").is_file():
        manifest = json.loads((curriculum / "manifest.json").read_text())
        for level in range(1, 5):
            package = curriculum / f"hsk-{level}.json"
            if package.is_symlink() or not package.is_file() or hashlib.sha256(package.read_bytes()).hexdigest() != manifest["levels"][str(level)]["package_sha256"]:
                raise ValueError("Public curriculum package failed manifest verification")
        build_env["VITE_PUBLIC_CURRICULUM_SNAPSHOT"] = env.get("VITE_PUBLIC_CURRICULUM_SNAPSHOT", "true")
    snapshot = app / "public/catalogue/universities-v1.json" if app else None
    metadata = app / "public/catalogue/universities-v1.metadata.json" if app else None
    if snapshot and metadata and (snapshot.exists() or metadata.exists()):
        if not snapshot.is_file() or not metadata.is_file() or snapshot.is_symlink() or metadata.is_symlink():
            raise ValueError("public university snapshot or metadata is missing or unsafe")
        raw = snapshot.read_bytes()
        payload, manifest = json.loads(raw), json.loads(metadata.read_text(encoding="utf-8"))
        catalog = payload.get("catalog", {})
        if (payload.get("schema_version") != 1 or manifest.get("schema_version") != 1
                or hashlib.sha256(raw).hexdigest() != manifest.get("sha256")
                or payload.get("source_version") != manifest.get("source_version")
                or payload.get("as_of") != manifest.get("as_of")
                or catalog.get("next_cursor") is not None
                or not isinstance(catalog.get("records"), list)
                or len(catalog["records"]) != catalog.get("total")
                or catalog["total"] != manifest.get("record_count")):
            raise ValueError("public university snapshot failed manifest verification")
        build_env["VITE_PUBLIC_UNIVERSITY_SNAPSHOT"] = env.get("VITE_PUBLIC_UNIVERSITY_SNAPSHOT", "true")
    else:
        build_env["VITE_PUBLIC_UNIVERSITY_SNAPSHOT"] = "false"
    return build_env


def publication_scan_environment(env: dict) -> dict:
    scan_env = dict(env)
    allowlist = [x.strip() for x in scan_env.get("SECURITY_PUBLIC_ALLOWLIST", "").split(",") if x.strip()]
    scan_env["SECURITY_PUBLIC_ALLOWLIST"] = ",".join(allowlist)
    artifact_roots = [x.strip() for x in scan_env.get("SECURITY_ARTIFACT_ROOTS", "dist,build").split(",") if x.strip()]
    if "apps/chai/dist" not in artifact_roots:
        artifact_roots.append("apps/chai/dist")
    scan_env["SECURITY_ARTIFACT_ROOTS"] = ",".join(artifact_roots)
    return scan_env


def build(project: Path, output: Path) -> dict:
    app = project / "apps/chai"
    worker_source = project / "deploy/pages/pages-worker.js"
    headers_source = project / "deploy/pages/chai/_headers"
    if output.exists() or output.is_symlink():
        raise ValueError("output path already exists; use a fresh destination")
    sidecar = output.with_suffix(output.suffix + ".manifest.json")
    if sidecar.exists() or sidecar.is_symlink():
        raise ValueError("artifact manifest already exists; use a fresh output path")
    if not (app / "package-lock.json").is_file():
        raise ValueError("CHAI lockfile is missing")
    env = os.environ.copy()
    env["VITE_CHAI_API_ENABLED"] = "true"
    candidate = env.get("SECURITY_CANDIDATE_SHA")
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=project, text=True).strip()
    if not candidate or candidate != head:
        raise ValueError("SECURITY_CANDIDATE_SHA must equal the frozen integration commit")
    env = publication_scan_environment(env)
    build_env = frontend_build_environment(env, app)
    subprocess.run(["npm", "ci"], cwd=app, env=build_env, check=True)
    subprocess.run(["npm", "run", "build"], cwd=app, env=build_env, check=True)
    run_publication_scan(project, env)
    metadata = assemble(app / "dist", output, worker_source, headers_source)
    manifest = json.dumps({"candidate": head, **metadata}, sort_keys=True, indent=2) + "\n"
    sidecar.write_text(manifest, encoding="utf-8")
    return {"candidate": head, "files": metadata["files"], "bytes": metadata["bytes"], "manifest": str(sidecar), "manifest_sha256": hashlib.sha256(manifest.encode()).hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    project = args.project_root.resolve()
    output = args.output if args.output.is_absolute() else project / args.output
    print(build(project, output))
