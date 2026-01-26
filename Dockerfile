FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm install --production

# Copy source code
COPY src/ ./src/

# Environment variables with defaults
ENV PROXY_PORT=8124
ENV CLICKHOUSE_HOST=localhost
ENV CLICKHOUSE_PORT=8123
ENV CLICKHOUSE_USER=default
ENV CLICKHOUSE_PASSWORD=
ENV CLICKHOUSE_DATABASE=default
ENV VERBOSE=false

EXPOSE 8124

CMD ["node", "src/index.js"]
