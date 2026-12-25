# Ubuntu 22.04 keeps the binaries compatible with older distributions.
FROM ubuntu:22.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl pkg-config libwebkit2gtk-4.1-dev libxdo-dev file \
    xvfb xauth \
 && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal -c clippy && chmod -R a+rwX /opt/cargo /opt/rustup
WORKDIR /src
