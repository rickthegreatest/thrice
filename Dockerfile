FROM node:25-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
ENV DB_PATH=/data/thrice.db NODE_ENV=production
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 3200
HEALTHCHECK CMD wget -qO- http://127.0.0.1:3200/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.ts"]
