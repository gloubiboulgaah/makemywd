# postgis/postgis n'existe qu'en amd64 : on part de l'image officielle postgres (multi-arch)
# et on ajoute PostGIS depuis le dépôt apt.postgresql.org déjà configuré dans l'image.
FROM postgres:18-trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-18-postgis-3 postgresql-18-postgis-3-scripts \
 && rm -rf /var/lib/apt/lists/*
