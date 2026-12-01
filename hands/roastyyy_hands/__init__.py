from pathlib import Path

from dotenv import load_dotenv

HANDS_DIR = Path(__file__).resolve().parent.parent

load_dotenv(HANDS_DIR / ".env")
