# node:24-alpine
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /web
# .npmrc comes before npm ci, or its rules don't apply to the build.
COPY .npmrc package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# From the GitHub registry: the copy on Docker Hub stops at an older nginx.
FROM ghcr.io/nginx/nginx-unprivileged:1.30.9-alpine@sha256:b9d79d7aac95e04034fa9db151ec63d82bf3f9dd5fdeca24407901e1e9ff8509
# busybox has fixes that this nginx image doesn't have yet.
USER root
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client
COPY nginx.conf /etc/nginx/templates/default.conf.template
# The name server of the container, from /etc/resolv.conf.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
# The API service. Kubernetes needs its full name here.
ENV API_HOST=api
COPY --from=build /web/dist /usr/share/nginx/html
# nginx, not root. As a number, so that Kubernetes can check it.
USER 101
EXPOSE 8080
