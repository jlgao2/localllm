#!/bin/bash
# SwiftBar / xbar plugin: are the local models up, and how much RAM is in use.
# Title shows ● (up) or ○ (down) for the text server, plus used/total GB. Refreshes every 10s.
# Install: brew install --cask swiftbar; symlink this file into the SwiftBar plugin folder.
L="$HOME/Projects/localllm"
up() { curl -s -m 1 -o /dev/null "http://127.0.0.1:$1/v1/models"; }
up 8000 && TXT=1 || TXT=0
up 8100 && PRX=1 || PRX=0
TXT_MODEL=$("$L/bin/localllm" running | sed 's#.*/##')
FREE=$(memory_pressure -Q 2>/dev/null | awk -F': ' '/free percentage/{gsub("%","",$2); print $2}')
TOTAL=$(( $(sysctl -n hw.memsize) / 1073741824 ))
USED=$(( TOTAL * (100 - ${FREE:-0}) / 100 ))

dot() { [ "$1" = 1 ] && echo "●" || echo "○"; }
echo "$(dot $TXT) ${USED}/${TOTAL}G"
echo "---"
echo "$(dot $TXT) model  ${TXT_MODEL:-?}  :8000"
echo "$(dot $PRX) proxy  :8100"
echo "---"
echo "RAM ${USED} / ${TOTAL} GB used, ${FREE:-?}% free"
echo "---"
C="bash=$L/bin/localllm terminal=false refresh=true"
if [ "$TXT" = 1 ]; then
  echo "Stop text server | $C param1=stop"
  echo "Restart text server | $C param1=restart"
else
  echo "Start Qwen4 | $C param1=start param2=qwen"
  echo "Start Muse | $C param1=start param2=muse"
fi
