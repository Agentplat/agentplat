FROM node@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS install
WORKDIR /suite
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM postgres@sha256:cd0e9518bda5f2ea667ff84d22795d089720c883f288e215d97ce57437e8ef37
COPY --from=install /usr/local/bin/node /usr/local/bin/node
COPY --from=install /suite/node_modules /suite/node_modules
WORKDIR /suite
COPY package*.json *.mjs ./
USER postgres
ENTRYPOINT ["node"]
