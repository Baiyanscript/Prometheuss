FROM node:20-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-dev git cmake g++ make curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY luraph-engine /app/luraph-engine
COPY luraph-server.cjs /app/luraph-server.cjs

# Build the customized Luau runtime required by the Luraph sandbox.
RUN python3 /app/luraph-engine/build_luau.py --portable --jobs 2

ENV NODE_ENV=production
ENV PYTHON_BIN=python3
EXPOSE 10000
CMD ["node", "/app/luraph-server.cjs"]
