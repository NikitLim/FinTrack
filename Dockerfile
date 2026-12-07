FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node . .
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 DB_FILE=/app/data/fintrack.db
EXPOSE 3000
CMD ["node","server.mjs"]
