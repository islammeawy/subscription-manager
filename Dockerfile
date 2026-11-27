# Stage 1: Install dependencies
FROM node:22-alpine AS dependencies

WORKDIR /app

COPY package*.json ./

RUN npm ci


# Stage 2: Production image
FROM node:22-alpine AS production

WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS=--use-system-ca

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY app.js server.js ./
COPY config/ ./config/
COPY controllers/ ./controllers/
COPY database/ ./database/
COPY docs/ ./docs/
COPY middleware/ ./middleware/
COPY models/ ./models/
COPY routes/ ./routes/
COPY scripts/ ./scripts/
COPY utils/ ./utils/

USER node

EXPOSE 5500

CMD ["node", "--use-system-ca", "server.js"]
