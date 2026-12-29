#!/usr/bin/env python3
"""
WebGAL Android 局域网差量资源同步服务端

提供以下接口：
- GET  /ping                服务自检与游戏标识
- GET  /sync-manifest.json  带 mtime+size 缓存的全量文件清单（支持 gzip）
- POST /sync-bundle         批量二进制流传输（WGB1 帧格式，零临时文件）
- GET  /files/<rel_path>    单文件读取（支持 Range）
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import mimetypes
import os
import posixpath
import re
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Dict, List, Optional, Tuple


SCHEMA_VERSION = 1
BUNDLE_MAGIC = b"WGB1"
HASH_CHUNK_SIZE = 256 * 1024
STREAM_CHUNK_SIZE = 128 * 1024

IGNORE_DIR_NAMES = {"__pycache__"}
IGNORE_EXTENSIONS = {".bat", ".py"}
IGNORE_EXACT_NAMES = {"说明.txt", "thumbs.db", "desktop.ini", "picasa.ini"}


def is_ignored_name(name: str, is_dir: bool) -> bool:
    if name.startswith("."):
        return True
    lower = name.lower()
    if is_dir:
        return lower in IGNORE_DIR_NAMES
    if lower in IGNORE_EXACT_NAMES or name.endswith("~"):
        return True
    _, ext = os.path.splitext(lower)
    return ext in IGNORE_EXTENSIONS


def compute_md5(abs_path: str) -> str:
    h = hashlib.md5()
    with open(abs_path, "rb") as f:
        while True:
            chunk = f.read(HASH_CHUNK_SIZE)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def normalize_rel_path(raw: str) -> Optional[str]:
    if not isinstance(raw, str) or not raw or "\x00" in raw or "\\" in raw:
        return None
    if raw.startswith("/"):
        return None
    parts = raw.split("/")
    for part in parts:
        if not part or part in (".", ".."):
            return None
    return "/".join(parts)


class ManifestStore:
    def __init__(
        self,
        root_dir: str,
        cache_path: str,
        application_id: str,
        app_name: str,
        workers: int = 8,
    ) -> None:
        self.root_dir = os.path.abspath(root_dir)
        self.root_real = os.path.realpath(self.root_dir)
        self.cache_path = os.path.abspath(cache_path)
        self.application_id = application_id
        self.app_name = app_name
        self.workers = max(1, workers)
        self._lock = threading.Lock()
        self._cache: Dict[str, List[object]] = self._load_cache()

    def _load_cache(self) -> Dict[str, List[object]]:
        if not os.path.isfile(self.cache_path):
            return {}
        try:
            with open(self.cache_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                entries = data.get("entries")
                if isinstance(entries, dict):
                    return entries
        except Exception as exc:
            print(f"[warn] 读取哈希缓存失败，将重建缓存: {exc}", file=sys.stderr)
        return {}

    def _save_cache(self, entries: Dict[str, List[object]]) -> None:
        parent = os.path.dirname(self.cache_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        tmp_path = f"{self.cache_path}.{os.getpid()}.tmp"
        payload = {
            "schemaVersion": SCHEMA_VERSION,
            "rootDir": self.root_dir,
            "entries": entries,
        }
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_path, self.cache_path)

    def scan(self) -> Tuple[dict, dict]:
        t0 = time.perf_counter()
        scanned: List[Tuple[str, str, int, int]] = []

        def walk(curr_abs: str, curr_rel: str) -> None:
            with os.scandir(curr_abs) as it:
                for entry in it:
                    name = entry.name
                    try:
                        is_dir = entry.is_dir(follow_symlinks=False)
                    except OSError:
                        continue
                    if is_ignored_name(name, is_dir):
                        continue
                    rel = f"{curr_rel}/{name}" if curr_rel else name
                    if is_dir:
                        walk(entry.path, rel)
                    else:
                        try:
                            if not entry.is_file(follow_symlinks=False):
                                continue
                            st = entry.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        scanned.append((rel, entry.path, int(st.st_size), int(st.st_mtime_ns)))

        walk(self.root_dir, "")
        scanned.sort(key=lambda item: item[0])

        with self._lock:
            old_cache = self._cache
            new_cache: Dict[str, List[object]] = {}
            to_hash: List[Tuple[str, str, int, int]] = []
            reused = 0

            for rel, abs_path, size, mtime_ns in scanned:
                cached = old_cache.get(rel)
                if (
                    isinstance(cached, list)
                    and len(cached) == 3
                    and cached[0] == size
                    and cached[1] == mtime_ns
                    and isinstance(cached[2], str)
                ):
                    new_cache[rel] = cached
                    reused += 1
                else:
                    to_hash.append((rel, abs_path, size, mtime_ns))

            if to_hash:
                if len(to_hash) == 1 or self.workers == 1:
                    hashes = [compute_md5(item[1]) for item in to_hash]
                else:
                    with ThreadPoolExecutor(max_workers=self.workers) as pool:
                        hashes = list(pool.map(compute_md5, (item[1] for item in to_hash)))
                for (rel, _, size, mtime_ns), digest in zip(to_hash, hashes):
                    new_cache[rel] = [size, mtime_ns, digest]

            cache_dirty = bool(to_hash) or (len(new_cache) != len(old_cache))
            if cache_dirty:
                self._cache = new_cache
                self._save_cache(new_cache)

        total_bytes = 0
        files_list = []
        for rel, _, size, _ in scanned:
            total_bytes += size
            digest = str(new_cache[rel][2])
            files_list.append({"p": rel, "s": size, "h": digest})

        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        manifest = {
            "schemaVersion": SCHEMA_VERSION,
            "applicationId": self.application_id,
            "appName": self.app_name,
            "generatedAt": int(time.time()),
            "totalFiles": len(files_list),
            "totalBytes": total_bytes,
            "files": files_list,
        }
        stats = {
            "totalFiles": len(files_list),
            "totalBytes": total_bytes,
            "reused": reused,
            "hashed": len(to_hash),
            "elapsedMs": elapsed_ms,
        }
        return manifest, stats

    def resolve_safe_file(self, raw_rel: str) -> Optional[Tuple[str, str, int]]:
        rel = normalize_rel_path(raw_rel)
        if rel is None:
            return None
        joined = os.path.join(self.root_real, *rel.split("/"))
        real = os.path.realpath(joined)
        if real != self.root_real and not real.startswith(self.root_real + os.sep):
            return None
        if not os.path.isfile(real):
            return None
        try:
            size = os.path.getsize(real)
        except OSError:
            return None
        return rel, real, size


class SyncHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class SyncRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "WebGALSync/1.0"

    @property
    def store(self) -> ManifestStore:
        return self.server.manifest_store  # type: ignore[attr-defined]

    def log_message(self, format: str, *args: object) -> None:
        ts = time.strftime("%H:%M:%S")
        msg = format % args
        print(f"[{ts}] {self.address_string()} {msg}")

    def _send_json(self, status: int, obj: object, allow_gzip: bool = False) -> None:
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        use_gzip = False
        if allow_gzip:
            accept_enc = self.headers.get("Accept-Encoding", "")
            if "gzip" in accept_enc.lower():
                raw = gzip.compress(raw, compresslevel=6)
                use_gzip = True

        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        self.wfile.write(raw)

    def _send_error_json(self, status: int, message: str) -> None:
        self._send_json(status, {"ok": False, "error": message}, allow_gzip=False)

    def do_GET(self) -> None:
        try:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path

            if path == "/ping":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "schemaVersion": SCHEMA_VERSION,
                        "applicationId": self.store.application_id,
                        "appName": self.store.app_name,
                        "rootDir": self.store.root_dir,
                    },
                )
                return

            if path == "/sync-manifest.json":
                manifest, stats = self.store.scan()
                print(
                    f"[manifest] {stats['totalFiles']} files "
                    f"({stats['totalBytes'] / (1024 * 1024):.2f} MiB), "
                    f"cached={stats['reused']}, hashed={stats['hashed']}, "
                    f"scan={stats['elapsedMs']}ms"
                )
                self._send_json(HTTPStatus.OK, manifest, allow_gzip=True)
                return

            if path.startswith("/files/"):
                raw_rel = urllib.parse.unquote(path[len("/files/"):])
                if normalize_rel_path(raw_rel) is None:
                    self._send_error_json(HTTPStatus.FORBIDDEN, "Invalid file path")
                    return
                resolved = self.store.resolve_safe_file(raw_rel)
                if resolved is None:
                    self._send_error_json(HTTPStatus.NOT_FOUND, "File not found")
                    return
                self._serve_single_file(resolved[1], resolved[2])
                return

            self._send_error_json(HTTPStatus.NOT_FOUND, "Unknown endpoint")
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _serve_single_file(self, abs_path: str, file_size: int) -> None:
        ctype, _ = mimetypes.guess_type(abs_path)
        if not ctype:
            ctype = "application/octet-stream"

        range_header = self.headers.get("Range")
        start = 0
        end = file_size - 1
        is_partial = False

        if range_header and file_size > 0:
            m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
            if m:
                s_str, e_str = m.groups()
                if s_str:
                    start = int(s_str)
                    if e_str:
                        end = min(file_size - 1, int(e_str))
                    is_partial = True
                elif e_str:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                    is_partial = True

        if file_size > 0 and (start < 0 or start >= file_size or end < start):
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{file_size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        content_len = 0 if file_size == 0 else (end - start + 1)
        if is_partial and file_size > 0:
            self.send_response(HTTPStatus.PARTIAL_CONTENT)
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        else:
            self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(content_len))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        if content_len == 0:
            return
        with open(abs_path, "rb") as f:
            if start > 0:
                f.seek(start)
            left = content_len
            while left > 0:
                chunk = f.read(min(STREAM_CHUNK_SIZE, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def do_POST(self) -> None:
        try:
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.path != "/sync-bundle":
                self._send_error_json(HTTPStatus.NOT_FOUND, "Unknown endpoint")
                return

            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid Content-Length")
                return
            if content_length <= 0 or content_length > 32 * 1024 * 1024:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid request body size")
                return

            body_bytes = self._read_exact(content_length)
            if body_bytes is None:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "Incomplete request body")
                return

            try:
                req_json = json.loads(body_bytes.decode("utf-8"))
            except Exception:
                self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid JSON body")
                return

            paths = req_json.get("paths") if isinstance(req_json, dict) else None
            if not isinstance(paths, list):
                self._send_error_json(HTTPStatus.BAD_REQUEST, "Missing 'paths' list")
                return

            bundle_items: List[Tuple[bytes, str, int]] = []
            total_payload_len = len(BUNDLE_MAGIC) + 4  # magic + trailing 0 terminator

            for raw_rel in paths:
                if normalize_rel_path(raw_rel) is None:
                    self._send_error_json(
                        HTTPStatus.BAD_REQUEST, f"Unsafe or invalid path: {raw_rel!r}"
                    )
                    return
                resolved = self.store.resolve_safe_file(raw_rel)
                if resolved is None:
                    self._send_error_json(
                        HTTPStatus.NOT_FOUND, f"File not found: {raw_rel}"
                    )
                    return
                rel, abs_path, size = resolved
                rel_bytes = rel.encode("utf-8")
                bundle_items.append((rel_bytes, abs_path, size))
                total_payload_len += 4 + len(rel_bytes) + 8 + size

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(total_payload_len))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

            self.wfile.write(BUNDLE_MAGIC)
            for rel_bytes, abs_path, expected_size in bundle_items:
                self.wfile.write(struct.pack(">I", len(rel_bytes)))
                self.wfile.write(rel_bytes)
                self.wfile.write(struct.pack(">Q", expected_size))
                written = 0
                with open(abs_path, "rb") as f:
                    while written < expected_size:
                        to_read = min(STREAM_CHUNK_SIZE, expected_size - written)
                        chunk = f.read(to_read)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        written += len(chunk)
                if written < expected_size:
                    # 文件在传输中途被截断时补齐约定长度，防止破坏帧边界
                    pad = expected_size - written
                    while pad > 0:
                        zeros = b"\x00" * min(STREAM_CHUNK_SIZE, pad)
                        self.wfile.write(zeros)
                        pad -= len(zeros)
            self.wfile.write(struct.pack(">I", 0))
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _read_exact(self, length: int) -> Optional[bytes]:
        buf = bytearray()
        while len(buf) < length:
            chunk = self.rfile.read(length - len(buf))
            if not chunk:
                return None
            buf.extend(chunk)
        return bytes(buf)


def detect_lan_ipv4s() -> List[str]:
    ips: List[str] = []
    seen = set()

    def add_ip(ip: str) -> None:
        if not ip or ip.startswith("127.") or ip.startswith("169.254.") or ip == "0.0.0.0":
            return
        if ip not in seen:
            seen.add(ip)
            ips.append(ip)

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))
            add_ip(s.getsockname()[0])
        finally:
            s.close()
    except OSError:
        pass

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            add_ip(info[4][0])
    except OSError:
        pass

    if os.name == "nt":
        try:
            out = subprocess.check_output(["ipconfig"], text=True, errors="ignore")
            for match in re.findall(r"(\d+\.\d+\.\d+\.\d+)", out):
                if match.startswith(("192.168.", "10.", "172.")):
                    add_ip(match)
        except Exception:
            pass

    # Prefer 192.168.* first for home/office Wi-Fi LAN
    ips.sort(key=lambda ip: (0 if ip.startswith("192.168.") else 1, ip))
    return ips


def resolve_target(config_path: Optional[str], dir_path: Optional[str]) -> Tuple[str, str, str, str]:
    if config_path:
        cfg_abs = os.path.abspath(config_path)
        if not os.path.isfile(cfg_abs):
            raise FileNotFoundError(f"未找到配置文件: {cfg_abs}")
        with open(cfg_abs, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        cfg_dir = os.path.dirname(cfg_abs)
        raw_assets = str(cfg.get("assetsDir", "")).strip()
        if not raw_assets:
            raise ValueError("配置文件缺少 assetsDir")
        root_dir = raw_assets if os.path.isabs(raw_assets) else os.path.join(cfg_dir, raw_assets)
        root_dir = os.path.abspath(root_dir)
        cache_path = os.path.join(cfg_dir, ".sync_hash_cache.json")
        application_id = str(cfg.get("applicationId", "")).strip()
        app_name = str(cfg.get("appName", os.path.basename(root_dir))).strip()
        return root_dir, cache_path, application_id, app_name

    assert dir_path is not None
    root_dir = os.path.abspath(dir_path)
    dir_hash = hashlib.md5(root_dir.encode("utf-8")).hexdigest()[:12]
    cache_path = os.path.join(tempfile.gettempdir(), f"webgal_sync_cache_{dir_hash}.json")
    return root_dir, cache_path, "", os.path.basename(root_dir)


def main() -> int:
    parser = argparse.ArgumentParser(description="WebGAL Android 局域网差量资源同步服务端")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--config", help="游戏 apk.json 路径")
    group.add_argument("--dir", help="直接指定 WebGAL 资源目录（如 dist）")
    parser.add_argument("--host", default="0.0.0.0", help="监听地址（默认 0.0.0.0）")
    parser.add_argument("--port", type=int, default=8765, help="监听端口（默认 8765）")
    parser.add_argument("--workers", type=int, default=8, help="并发计算 MD5 的线程数（默认 8）")
    args = parser.parse_args()

    root_dir, cache_path, application_id, app_name = resolve_target(args.config, args.dir)
    if not os.path.isdir(root_dir):
        print(f"[error] 资源目录不存在: {root_dir}", file=sys.stderr)
        return 1

    store = ManifestStore(
        root_dir=root_dir,
        cache_path=cache_path,
        application_id=application_id,
        app_name=app_name,
        workers=args.workers,
    )

    print(f"正在扫描资源目录: {root_dir}")
    _, stats = store.scan()
    print(
        f"扫描完成: {stats['totalFiles']} 个文件, "
        f"{stats['totalBytes'] / (1024 * 1024):.2f} MiB "
        f"(缓存命中 {stats['reused']}, 新计算 {stats['hashed']}, 耗时 {stats['elapsedMs']} ms)"
    )

    server = SyncHTTPServer((args.host, args.port), SyncRequestHandler)
    server.manifest_store = store  # type: ignore[attr-defined]

    print("-" * 60)
    if app_name:
        print(f"游戏名称 : {app_name}")
    if application_id:
        print(f"包名约束 : {application_id}")
    print(f"缓存文件 : {cache_path}")
    ips = detect_lan_ipv4s()
    if ips:
        print("局域网同步地址（填入手机端）：")
        for ip in ips:
            print(f"  http://{ip}:{args.port}")
    else:
        print(f"监听地址 : http://{args.host}:{args.port}")
    print(f"USB 调试可用: adb reverse tcp:{args.port} tcp:{args.port} -> 手机填 http://127.0.0.1:{args.port}")
    print("按 Ctrl+C 停止服务")
    print("-" * 60)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止同步服务...")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
