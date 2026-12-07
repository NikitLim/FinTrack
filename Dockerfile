FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node . .
USER node
ENTRYPOINT ["node"]
CMD ["services/run.mjs","gateway"]
