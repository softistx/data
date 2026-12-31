# The throwaway image the real-server specs run in: Bun on Debian with the
# PostgreSQL servers and client tools of every supported major, from PGDG,
# and PostGIS for one of them.
FROM oven/bun:1.5.0

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates postgresql-common openssl \
	&& /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
	&& sed -i 's/^#\?create_main_cluster.*/create_main_cluster = false/' /etc/postgresql-common/createcluster.conf \
	&& apt-get install -y --no-install-recommends \
		postgresql-15 postgresql-16 postgresql-17 postgresql-18 postgresql-19 \
		postgresql-18-postgis-3 \
	&& rm -rf /var/lib/apt/lists/*
