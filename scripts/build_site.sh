#!/usr/bin/env bash
# Assemble the Cloudflare Pages site in ./site (the data files are built live by ./functions).
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf site && mkdir -p site/fieldguide
find web -maxdepth 1 -type f -exec cp {} site/ \;
# The social media planner's app files (served behind Google sign-in at /planner)
mkdir -p site/planner && cp -r web/planner/app site/planner/
# The field guide lives at /fieldguide/ (its home-screen app starts there); the old /fieldguide.html points to it.
mv site/fieldguide.html site/fieldguide/index.html
# The shareable Year Wrapped story (same page as /wrapped, story-style with the adopt link)
cp site/wrapped.html site/year-in-review.html
printf '/fieldguide.html /fieldguide/ 301\n' > site/_redirects
cat > site/_headers <<'H'
/*
  Access-Control-Allow-Origin: *
/*.json
  Cache-Control: public, max-age=300
H
echo "Built site/ ($(ls site | wc -l) files)"
