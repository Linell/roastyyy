#!/bin/sh
set -eu

label=com.roastyyy.hands
hands_dir=$(cd "$(dirname "$0")" && pwd)
uv_bin=$(command -v uv)
runner="$hands_dir/run-hands.command"
plist="$HOME/Library/LaunchAgents/$label.plist"

cat >"$runner" <<EOF
#!/bin/zsh
export PATH=$(dirname "$uv_bin"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin
cd "$hands_dir"
while true; do
  "$uv_bin" run python -m roastyyy_hands.main
  echo "hands exited, restarting in 30s"
  sleep 30
done
EOF
chmod +x "$runner"

mkdir -p "$HOME/Library/LaunchAgents"
cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/usr/bin/open</string><string>-a</string><string>Terminal</string><string>$runner</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Started hands in a Terminal window via $label"
