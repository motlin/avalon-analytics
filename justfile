# `just --list --unsorted`
[group('default')]
default:
    @just --list --unsorted

ci := env("CI", "")

export PATH := justfile_directory() / "node_modules/.bin" + ":" + env("PATH")

# pnpm install
[group('setup')]
install:
    pnpm install

# vp run generate
generate: install
    vp run generate

# Clean build artifacts and caches
clean:
    rm -rf dist .wrangler node_modules/.vite node_modules/.cache

# Run dev server
dev *args: install import-games-local
    vp dev {{ args }}

# Run linter
lint: generate
    vp lint {{ if ci != "" { "--format github" } else { "--fix" } }}

# Run formatters (oxfmt-next-line owns formatting; the formatter bundled with vp has no next-line brace style)
format: install
    pre-commit run just-fmt --all-files
    oxfmt-next-line {{ if ci != "" { "--check" } else { "" } }}

# Run checks (lint + typecheck), after generating the Prisma client and Wrangler types
check *args: install
    vp run --cache check {{ if ci != "" { "" } else { "--fix" } }} {{ args }}

# Run tests
test *args: generate
    vp run --cache test:run {{ args }}

# vp run typecheck
typecheck: generate
    vp run typecheck

# vp run build (uncached: vp fails to save this build's cache)
build: install
    vp run build

# Apply safe Fallow fixes locally, then reject remaining dead code
fallow: install
    {{ if ci == "" { "vp run fallow" } else { "true" } }}
    vp run fallow:ci

# vp run fallow:ci
fallow-check: install
    vp run fallow:ci

# Run Storybook
storybook *args: install
    vp run storybook {{ args }}

# vp run storybook:test
storybook-tests: install
    vp run storybook:test

# pre-commit run --all-files
pre-commit: install
    pre-commit run --all-files

# Run all pre-commit checks
[arg("quick", long, value="true", help="Skip tests")]
verify quick="": check build fallow pre-commit
    {{ if quick != "true" { "just test && just storybook-tests" } else { "true" } }}
    @echo "All pre-commit checks passed!"

# Deprecated alias for `verify`
[arg("quick", long, value="true", help="Skip tests")]
precommit quick="": (verify quick)

# `pnpm exec wrangler d1 migrations apply avalon-analytics-juicy-tyrannosaurus --remote`
migrate-remote:
    pnpm exec wrangler d1 migrations apply avalon-analytics-juicy-tyrannosaurus --remote

# `pnpm exec wrangler d1 migrations apply avalon-analytics-juicy-tyrannosaurus --local`
migrate-local:
    pnpm exec wrangler d1 migrations apply avalon-analytics-juicy-tyrannosaurus --local

# Populate Person tables from hardcoded config
populate-people:
    pnpm run populate-people

# Build, then publish
deploy: build publish

# Run migrations, then deploy the existing build, so new code never runs before the columns it reads exist
publish: install migrate-remote
    pnpm exec wrangler deploy --config dist/worker/wrangler.json

# Analyze predicate frequency across all historical games
analyze-predicates:
    pnpm exec tsx src/scripts/analyze-predicates.ts

# pnpm exec tsx src/scripts/analyze-rarities.ts
analyze-rarities:
    pnpm exec tsx src/scripts/analyze-rarities.ts

# Import game files from local disk into remote D1 database
import-games *args: migrate-remote
    pnpm exec tsx src/scripts/import-games.ts {{ args }}

# Import game files from local disk into local D1 database
import-games-local *args: migrate-local
    pnpm exec tsx src/scripts/import-games.ts --local {{ args }}

# Ingest new games from Firestore into remote D1 database
ingest-firestore *args: migrate-remote
    pnpm exec tsx src/scripts/ingest-firestore.ts {{ args }}

# Ingest new games from Firestore into local D1 database
ingest-firestore-local *args: migrate-local
    pnpm exec tsx src/scripts/ingest-firestore.ts --local {{ args }}
