#!/usr/bin/env python3
"""
Local server for the study player: serves the static site and saves your notes
to a JSON file on disk (default: notes/notes.json).

Usage:
    python3 serve.py                 # http://127.0.0.1:8000
    python3 serve.py --port 8080 --notes ~/japanese/teppei-notes.json
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import tempfile
from datetime import datetime
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
API_PATH = "/api/notes"
MAX_BODY_BYTES = 10 * 1024 * 1024
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}


def read_notes(path: Path) -> dict:
    if not path.exists():
        return {"version": 1, "notes": []}
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def write_notes(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Keep one daily backup of the previous file before overwriting it.
    if path.exists():
        backup_dir = path.parent / "backups"
        backup_dir.mkdir(exist_ok=True)
        backup = backup_dir / f"{path.stem}-{datetime.now():%Y-%m-%d}{path.suffix}"
        if not backup.exists():
            shutil.copy2(path, backup)
    # Atomic write: never leave a half-written notes file.
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=".notes-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(tmp_name, path)
    except BaseException:
        Path(tmp_name).unlink(missing_ok=True)
        raise


def validate(payload: object) -> dict:
    if not isinstance(payload, dict) or not isinstance(payload.get("notes"), list):
        raise ValueError("Expected an object with a 'notes' list.")
    for note in payload["notes"]:
        if not isinstance(note, dict):
            raise ValueError("Each note must be an object.")
        if not isinstance(note.get("id"), str) or not isinstance(note.get("text"), str):
            raise ValueError("Each note needs string 'id' and 'text'.")
        if not isinstance(note.get("time"), (int, float)):
            raise ValueError("Each note needs a numeric 'time'.")
    return {"version": 1, "savedAt": datetime.now().astimezone().isoformat(), "notes": payload["notes"]}


class Handler(SimpleHTTPRequestHandler):
    notes_path: Path

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _host_ok(self) -> bool:
        # Blocks DNS-rebinding: only accept requests addressed to localhost.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        return host in ALLOWED_HOSTS

    def _send_json(self, status: HTTPStatus, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.split("?", 1)[0] != API_PATH:
            return super().do_GET()
        if not self._host_ok():
            return self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden host"})
        try:
            payload = read_notes(self.notes_path)
        except (OSError, json.JSONDecodeError) as error:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
        payload["file"] = str(self.notes_path)
        self._send_json(HTTPStatus.OK, payload)

    def do_PUT(self) -> None:
        if self.path.split("?", 1)[0] != API_PATH:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
        if not self._host_ok():
            return self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden host"})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "JSON only"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY_BYTES:
            return self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "bad size"})
        try:
            payload = validate(json.loads(self.rfile.read(length).decode("utf-8")))
            write_notes(self.notes_path, payload)
        except ValueError as error:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except OSError as error:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
        self._send_json(HTTPStatus.OK, {"ok": True, "count": len(payload["notes"]), "savedAt": payload["savedAt"]})

    def log_message(self, format: str, *args) -> None:
        if API_PATH in (args[0] if args else ""):
            super().log_message(format, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--notes", default=str(ROOT_DIR / "notes" / "notes.json"), help="notes JSON file")
    args = parser.parse_args()

    Handler.notes_path = Path(args.notes).expanduser().resolve()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=str(ROOT_DIR)))
    print(f"Player:  http://127.0.0.1:{args.port}")
    print(f"Notes:   {Handler.notes_path}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
