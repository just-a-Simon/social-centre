# Cross-compiles for Windows with llvm-mingw, so no Microsoft SDK is needed.
FROM ubuntu:22.04
ARG LLVM_MINGW=20250114
RUN apt-get update && apt-get install -y --no-install-recommends build-essential ca-certificates curl xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL "https://github.com/mstorsjo/llvm-mingw/releases/download/$LLVM_MINGW/llvm-mingw-$LLVM_MINGW-ucrt-ubuntu-20.04-$(uname -m).tar.xz" \
  | tar -xJ -C /opt && mv /opt/llvm-mingw-* /opt/llvm-mingw
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:/opt/llvm-mingw/bin:$PATH
ENV CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER=x86_64-w64-mingw32-clang \
    CARGO_TARGET_AARCH64_PC_WINDOWS_GNULLVM_LINKER=aarch64-w64-mingw32-clang
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal \
      -t x86_64-pc-windows-gnullvm -t aarch64-pc-windows-gnullvm \
 && chmod -R a+rwX /opt/cargo /opt/rustup
RUN apt-get update && apt-get install -y --no-install-recommends zip && rm -rf /var/lib/apt/lists/*
WORKDIR /src
