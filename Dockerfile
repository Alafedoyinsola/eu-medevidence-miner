FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY telegraph ./telegraph
EXPOSE 8787
USER node
CMD ["node", "src/server.js"]
