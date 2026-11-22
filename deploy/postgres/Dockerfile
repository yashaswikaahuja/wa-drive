# Production Postgres with pgvector (#367).
#
# Same base as today (postgres:15-alpine), so the data directory, the musl
# collation and every existing index stay valid. Switching to the Debian-based
# pgvector/pgvector image would change text collation and need a REINDEX.
#
#   docker build -t cybercontrol-postgres:15-pgvector deploy/postgres
#
# See deploy/docs/PGVECTOR.md for the rollout.
FROM postgres:15-alpine

ARG PGVECTOR_VERSION=v0.8.7

RUN apk add --no-cache --virtual .build-deps git build-base \
 && git clone --depth 1 --branch "${PGVECTOR_VERSION}" https://github.com/pgvector/pgvector.git /tmp/pgvector \
 && cd /tmp/pgvector \
 # OPTFLAGS="" keeps the build portable (no -march=native for the build host CPU).
 # with_llvm=no skips JIT bitcode: the base image expects a clang version
 # Alpine no longer ships, and pgvector works without it.
 && make OPTFLAGS="" with_llvm=no \
 && make install with_llvm=no \
 && cd / && rm -rf /tmp/pgvector \
 && apk del .build-deps
