"""Usage:
  uv run python -m roastyyy_hands.camera list
  uv run python -m roastyyy_hands.camera snap [dir]    # 5 frames, ./snaps/ by default
"""

import asyncio
import os
import re
import sys
import tempfile
from pathlib import Path

WARMUP_SECONDS = 1
FRAMES_PER_SECOND = 4
VIDEO_SIZE = "1280x720"
SNAP_FRAMES = 5


class CameraError(Exception):
    pass


def camera_name() -> str:
    name = os.environ.get("CAMERA_NAME")
    if not name:
        raise CameraError(
            "Set CAMERA_NAME in hands/.env (see: uv run python -m roastyyy_hands.camera list)"
        )
    return name


async def ffmpeg(*args: str) -> tuple[int, str]:
    try:
        process = await asyncio.create_subprocess_exec(
            "ffmpeg", "-hide_banner", *args,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as e:
        raise CameraError("ffmpeg not found. Install it with: brew install ffmpeg") from e
    _, stderr = await process.communicate()
    return process.returncode, stderr.decode(errors="replace")


async def list_cameras() -> list[str]:
    _, log = await ffmpeg("-f", "avfoundation", "-list_devices", "true", "-i", "")
    video_section = log.split("AVFoundation audio devices")[0]
    names = re.findall(r"\] \[\d+\] (.+)", video_section)
    return [name for name in names if not name.startswith("Capture screen")]


async def capture(count: int) -> list[bytes]:
    name = camera_name()
    with tempfile.TemporaryDirectory() as tmp:
        code, log = await ffmpeg(
            "-loglevel", "error",
            "-f", "avfoundation",
            "-framerate", "30",
            "-video_size", VIDEO_SIZE,
            "-i", name,
            "-ss", str(WARMUP_SECONDS),
            "-vf", f"fps={FRAMES_PER_SECOND}",
            "-frames:v", str(count),
            "-q:v", "3",
            f"{tmp}/%d.jpg",
        )
        frames = sorted(Path(tmp).glob("*.jpg"), key=lambda p: int(p.stem))
        if code != 0 or len(frames) != count:
            raise CameraError(f"ffmpeg captured {len(frames)}/{count} frames from {name!r}: {log.strip()}")
        return [frame.read_bytes() for frame in frames]


async def _cli(command: str, args: list[str]) -> None:
    if command == "list":
        for name in await list_cameras():
            print(name)
    else:
        out = Path(args[0] if args else "snaps")
        out.mkdir(exist_ok=True)
        for index, jpeg in enumerate(await capture(SNAP_FRAMES)):
            (out / f"{index}.jpg").write_bytes(jpeg)
        print(f"wrote {SNAP_FRAMES} frames to {out}/")


if __name__ == "__main__":
    args = sys.argv[1:]
    if not (args == ["list"] or (args[:1] == ["snap"] and len(args) <= 2)):
        raise SystemExit(__doc__)
    try:
        asyncio.run(_cli(args[0], args[1:]))
    except CameraError as e:
        raise SystemExit(str(e)) from None
