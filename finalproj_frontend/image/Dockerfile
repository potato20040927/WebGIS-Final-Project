FROM alpine:3.22 AS openlayers
ADD --checksum=sha256:3690ce9fe8c58cd2944bc7b3edeae0bd939b30d1653adacdbfcf67e9975382da https://registry.npmjs.org/ol/-/ol-10.3.1.tgz /ol.tgz
RUN tar -xzf /ol.tgz package/dist/ol.js package/ol.css

FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=openlayers /package/dist/ol.js /package/ol.css /usr/share/nginx/html/vendor/
COPY src/ /usr/share/nginx/html/site/
