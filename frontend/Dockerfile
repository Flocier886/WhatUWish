FROM node:22-alpine AS build

ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_FALLBACK_REGISTRY=https://mirrors.huaweicloud.com/repository/npm/

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set fetch-timeout 900000 \
 && npm config set maxsockets 5 \
 && npm config set registry ${NPM_REGISTRY} \
 && (npm ci --no-audit --no-fund \
     || (npm config set registry ${NPM_FALLBACK_REGISTRY} && npm ci --no-audit --no-fund) \
     || (npm config set registry https://registry.npmjs.org && npm ci --no-audit --no-fund))

COPY . .
RUN npm run build

FROM nginx:1.27-alpine

COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80 443
