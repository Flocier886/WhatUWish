FROM node:22-alpine AS build

ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_FALLBACK_REGISTRY=https://mirrors.cloud.tencent.com/npm/

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm config set registry ${NPM_REGISTRY} \
 && (npm ci \
     || (npm config set registry ${NPM_FALLBACK_REGISTRY} && npm ci) \
     || (npm config set registry https://registry.npmjs.org && npm ci))

COPY . .
RUN npm run build

FROM nginx:1.27-alpine

COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80 443
