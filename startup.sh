#!/bin/sh
set -e
cd /workspace
arm() {
  curl -sf -o /dev/null --max-time 20 -H "x-vercel-cron: 1" http://127.0.0.1:8080/api/watch || true
}
if curl -sf -o /dev/null --max-time 2 http://127.0.0.1:8080/; then
  arm
  exit 0
fi
npm run dev > /tmp/dev-server.log 2>&1 &
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  if curl -sf -o /dev/null --max-time 1 http://127.0.0.1:8080/; then
    arm
    exit 0
  fi
  sleep 0.5
done
exit 1
