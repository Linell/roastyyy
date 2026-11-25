import asyncio
import os
import re
import sys
import tempfile
from pathlib import Path

WARMUP_SECONDS = 1
FRAMES_PER_SECOND = 4
VIDEO_SIZE = "1280x720"


class CameraError(Exception):
    pass


def camera_name() -> str:
    name = os.environ.get("CAMERA_NAME")
    if not name:
        raise CameraError(
            "Set CAMERA_NAME in hands/.env (see: uv run python -m toastyyy_hands.camera list)"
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


async def cli(command: str, args: list[str]) -> None:
    if command == "list":
        for name in await list_cameras():
            print(name)
    elif command == "snap":
        out = Path(args[0] if args else "snaps")
        out.mkdir(exist_ok=True)
        for index, jpeg in enumerate(await capture(8)):
            (out / f"{index}.jpg").write_bytes(jpeg)
        print(f"wrote 8 frames to {out}/")
    else:
        raise SystemExit("usage: python -m toastyyy_hands.camera list | snap [dir]")


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv()
    try:
        asyncio.run(cli(sys.argv[1] if len(sys.argv) > 1 else "", sys.argv[2:]))
    except CameraError as e:
        raise SystemExit(str(e)) from None
