# Reproducible Linux verification image for Local CI.
#
# The base image is pinned by digest in docker/local-ci/image.json. Build with
# `node scripts/ci-image.mjs build`; publish a multi-arch image and record its
# digest in image.json before relying on it from another machine.
FROM node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PNPM_VERSION=12.26.0 \
    BUN_VERSION=1.3.14

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    coreutils \
    curl \
    fontconfig \
    fonts-liberation \
    git \
    jq \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libatspi2.0-0 \
    libcairo2 \
    libcups2 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnss3 \
    libpango-1.0-0 \
    libsecret-1-0 \
    libxcomposite1 \
    libxdamage1 \
    libxkbcommon0 \
    libxrandr2 \
    libxshmfence1 \
    libxss1 \
    libxtst6 \
    make \
    g++ \
    openssh-client \
    procps \
    python3 \
    python3-cryptography \
    xauth \
    unzip \
    xvfb \
    xz-utils \
    zip \
  && rm -rf /var/lib/apt/lists/*

RUN npm install --global --no-fund --no-audit pnpm@${PNPM_VERSION} \
  && npm cache clean --force

RUN mkdir -p /opt/bun /pnpm-store /turbo-cache /outputs \
  && chown -R node:node /home/node /pnpm-store /turbo-cache /outputs /opt/bun \
  && git config --system --add safe.directory /workspace
RUN printf '%s\n' 'export PATH=/opt/bun/bin:$PATH' > /etc/profile.d/bb-ci-path.sh

USER node
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/bun bash -s "bun-v${BUN_VERSION}" \
  && /opt/bun/bin/bun --version

ENV PATH=/opt/bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    HOME=/home/node \
    BB_CI_DOCKER=1

COPY --from=node:24.15.0-bookworm-slim@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d /usr/local/ /opt/node24/
WORKDIR /workspace
