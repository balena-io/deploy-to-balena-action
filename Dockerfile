# https://hub.docker.com/_/node
FROM node:26.15.1-bookworm-slim@sha256:f0998f07e1c8e9b5a537a36d4ca451c4a396716763543034a03d417f437af702 AS base

WORKDIR /app

ENV DEBIAN_FRONTEND=noninteractive

# hadolint ignore=DL3008
RUN apt-get update && apt-get install --no-install-recommends -y \
    ca-certificates git wget unzip && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

# renovate: datasource=github-releases depName=balena-io/balena-cli
ARG BALENA_CLI_VERSION=v26.3.4

# Install balena-cli via standlone zip to save install time
RUN wget -qO- "https://github.com/balena-io/balena-cli/releases/download/${BALENA_CLI_VERSION}/balena-cli-${BALENA_CLI_VERSION}-linux-x64-standalone.tar.gz" | tar -xzf -

FROM base AS dev

COPY *.json ./

# Install all dependencies required for building
RUN npm ci

FROM dev AS build

COPY src/ src/

# Full build with dev devependencies
RUN npm run build

FROM base AS prod

# Copy built files and package files only
COPY --from=build /app/package*.json ./
COPY --from=build /app/build /app/build

# Add balena-cli to PATH
ENV PATH=/app/balena/bin:$PATH

# Install production dependencies only
RUN balena version && npm ci --production

COPY entrypoint.sh /app/entrypoint.sh

# Start
ENTRYPOINT [ "/app/entrypoint.sh" ]
