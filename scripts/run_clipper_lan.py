"""
Silent LAN / Tailscale Launcher for Khmer Video Clipper Pro (Port 5000)
-----------------------------------------------------------------------
Runs `../Vdo to clip multi/api.py` bound to 0.0.0.0:5000 (instead of 127.0.0.1)
and permits private LAN + Tailscale origins in memory without modifying any
files inside the Clipper Pro repository.
"""

import argparse
import os
import re
import runpy
import socket
import sys


def main() -> None:
    parser = argparse.ArgumentParser(description="Launch Clipper Pro on 0.0.0.0:5000")
    default_dir = os.environ.get(
        "CLIPPER_PROJECT_DIR",
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "Vdo to clip multi")),
    )
    parser.add_argument("--dir", default=default_dir, help="Path to Vdo to clip multi directory")
    parser.add_argument("--port", type=int, default=5000, help="Port to listen on (default 5000)")
    args = parser.parse_args()

    clipper_dir = os.path.abspath(args.dir)
    api_path = os.path.join(clipper_dir, "api.py")
    if not os.path.isfile(api_path):
        sys.stderr.write(f"Error: Clipper Pro api.py not found at {api_path}\n")
        sys.exit(1)

    os.chdir(clipper_dir)
    if clipper_dir not in sys.path:
        sys.path.insert(0, clipper_dir)

    # 1. Allow private LAN (192.168.*, 10.*, 172.16-31.*) and Tailscale (100.*, *.ts.net) origins
    try:
        import security  # type: ignore

        if hasattr(security, "ALLOWED_ORIGIN_PATTERNS") and isinstance(
            security.ALLOWED_ORIGIN_PATTERNS, list
        ):
            security.ALLOWED_ORIGIN_PATTERNS.extend(
                [
                    re.compile(r"^http://192\.168\.\d+\.\d+(:\d+)?$"),
                    re.compile(r"^http://10\.\d+\.\d+\.\d+(:\d+)?$"),
                    re.compile(r"^http://172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+(:\d+)?$"),
                    re.compile(r"^http://100\.\d+\.\d+\.\d+(:\d+)?$"),
                    re.compile(r"^https?://[a-zA-Z0-9._-]+\.ts\.net(:\d+)?$"),
                ]
            )
    except Exception:
        pass

    # 2. Force socket bind on port 5000 to 0.0.0.0 so other PCs on LAN/Tailscale can connect
    target_port = int(args.port)
    orig_bind = socket.socket.bind

    def lan_bind(self: socket.socket, address):  # type: ignore
        if (
            isinstance(address, tuple)
            and len(address) == 2
            and address[0] in ("127.0.0.1", "localhost")
            and address[1] == target_port
        ):
            address = ("0.0.0.0", target_port)
        return orig_bind(self, address)

    socket.socket.bind = lan_bind  # type: ignore

    # 3. Also patch uvicorn.run if FastAPI/Uvicorn is used (disable reload for clean background daemon)
    try:
        import uvicorn  # type: ignore

        orig_uv_run = uvicorn.run

        def lan_uv_run(app, *u_args, **u_kwargs):  # type: ignore
            u_kwargs["host"] = "0.0.0.0"
            u_kwargs["port"] = target_port
            u_kwargs["reload"] = False
            return orig_uv_run(app, *u_args, **u_kwargs)

        uvicorn.run = lan_uv_run  # type: ignore
    except Exception:
        pass

    runpy.run_path(api_path, run_name="__main__")


if __name__ == "__main__":
    main()
