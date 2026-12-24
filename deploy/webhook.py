#!/usr/bin/env python3
"""Minimal GitHub webhook receiver for CareerOS auto-deploy."""
import hashlib
import hmac
import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 9099
SECRET_FILE = "/home/hua/hgn/careeros-autodeploy/.secret"
DEPLOY_SCRIPT = "/home/hua/hgn/careeros-autodeploy/deploy.sh"
LOG_FILE = "/home/hua/hgn/careeros-autodeploy/webhook.log"


def log(message):
    with open(LOG_FILE, "a", encoding="utf-8") as fh:
        fh.write(f"{message}\n")


def secret():
    with open(SECRET_FILE, "r", encoding="utf-8") as fh:
        return fh.read().strip().encode("utf-8")


def trigger_deploy():
    subprocess.Popen(
        ["/bin/bash", DEPLOY_SCRIPT],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, {"ok": True})
        else:
            self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/github/webhook":
            self.reply(404, {"error": "not found"})
            return

        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0 or length > 5 * 1024 * 1024:
            self.reply(400, {"error": "invalid content length"})
            return

        raw = self.rfile.read(length)
        signature = self.headers.get("X-Hub-Signature-256", "")
        expected = "sha256=" + hmac.new(secret(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            log("rejected: invalid X-Hub-Signature-256")
            self.reply(401, {"error": "invalid signature"})
            return

        event = self.headers.get("X-GitHub-Event", "")
        if event != "push":
            self.reply(200, {"ignored": "event", "event": event})
            return

        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.reply(400, {"error": "invalid json"})
            return

        ref = data.get("ref", "")
        if ref != "refs/heads/main":
            self.reply(200, {"ignored": "branch", "ref": ref})
            return

        after = data.get("after", "")
        log(f"accepted push to main repo={data.get('repository', {}).get('full_name')} after={after}")
        trigger_deploy()
        self.reply(202, {"queued": True, "after": after})

    def log_message(self, fmt, *args):
        log("http " + (fmt % args))


if __name__ == "__main__":
    if not os.path.isfile(SECRET_FILE):
        print(f"missing secret file: {SECRET_FILE}", file=sys.stderr)
        sys.exit(1)
    log(f"webhook listening on {HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
