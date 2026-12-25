FROM node:22-slim
WORKDIR /srv/backend
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
# The evaluation folder is mounted by docker-compose, next to the backend as in the repository.
RUN ln -s /evaluation /srv/evaluation
EXPOSE 4000
CMD ["npm", "start"]
