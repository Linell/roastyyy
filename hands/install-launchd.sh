#!/bin/sh
set -eu

label=com.roastyyy.hands
hands_dir=$(cd "$(dirname "$0")" && pwd)
uv_bin=$(command -v uv)
log_dir="$HOME/Library/Logs/roastyyy"
plist="$HOME/Library/LaunchAgents/$label.plist"

mkdir -p "$log_dir" "$HOME/Library/LaunchAgents"

cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>WorkingDirectory</key><string>$hands_dir</string>
  <key>ProgramArguments</key>
  <array>
    <string>$uv_bin</string><string>run</string><string>python</string><string>-m</string><string>roastyyy_hands.main</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$uv_bin"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$log_dir/hands.log</string>
  <key>StandardErrorPath</key><string>$log_dir/hands.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Started $label. Logs: $log_dir/hands.log"
