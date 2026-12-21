# Local CI image

`Dockerfile` and `image.json` pin the Linux environment used by
`scripts/local-ci.mjs`. The Dockerfile pins the official Node image by digest,
pnpm and Bun by version, and the non-root UID/GID. `image.json` records the same
base digest, toolchain versions and supported platforms.

## Local build

```sh
node scripts/ci-image.mjs verify-lock
node scripts/ci-image.mjs build
node scripts/ci-image.mjs show --json
```

The build cache is keyed by the Dockerfile plus `image.json`. Execution records
and uses the immutable image ID, so a retag cannot change the environment in the
middle of a run.

## Shared multi-arch image

Build and push once for each supported platform, then record the registry digest
in `image.json`:

```sh
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --file docker/local-ci/Dockerfile \
  --tag ghcr.io/invclaw/bb-local-ci:node22 \
  --push .
docker buildx imagetools inspect ghcr.io/invclaw/bb-local-ci:node22
# set image.json published = { "ref": "ghcr.io/invclaw/bb-local-ci:node22", "digest": "sha256:..." }
```

With `published` set, Local CI pulls that digest instead of building a local
image. `resolveImage` rejects a digest that a local tag does not actually
provide.

## Update process

1. Change the base digest and `image.json` together; update pinned tool versions
   in both files.
2. Run `node scripts/ci-image.mjs verify-lock`.
3. Build and run the Docker boundary test:
   `node --test scripts/ci-docker.test.mjs`.
4. Publish a multi-arch digest and record it, or commit only the local build
   inputs if the team does not share an image yet.
