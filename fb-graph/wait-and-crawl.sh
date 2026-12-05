#!/bin/bash
cd /Users/mokoloskov/Desktop/Git/rollout/rollapp/fb-graph || exit 1
echo "$(date '+%F %T') waiting for facebook..."
for i in $(seq 1 720); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 15 https://www.facebook.com/friends 2>/dev/null)
  if [ "$code" = "302" ] || [ "$code" = "200" ]; then
    echo "$(date '+%F %T') facebook is back (code=$code), starting crawler"
    break
  fi
  sleep 60
done
exec python3 crawl.py 300
