FROM node:22-slim AS build
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Read by the browser, so it is the address on your computer and not inside Docker.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
RUN npx next build

FROM node:22-slim
WORKDIR /srv
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /srv/.next/standalone ./
COPY --from=build /srv/.next/static .next/static
USER node
CMD ["node", "server.js"]
