FROM node:26-slim AS frontend

WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY shared ./shared
COPY frontend ./frontend
RUN npm run build


FROM node:26-slim

WORKDIR /app

# - libreoffice-impress: converts PPTX to PDF
# - poppler-utils: converts PDF pages to pictures (pdftoppm)
# - fonts: Carlito and Caladea have the same widths as Calibri and Cambria
# - wget: for the health check
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-impress \
    poppler-utils \
    fonts-dejavu \
    fonts-liberation \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    wget \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Node.js executes TypeScript directly, only the frontend needs a build
COPY shared ./shared
COPY backend ./backend
COPY --from=frontend /app/frontend/dist ./frontend/dist

RUN mkdir -p /app/data /app/uploads /app/assets

ENV NODE_ENV=production
EXPOSE 3000

# Without npm, so that SIGTERM reaches the server
CMD ["node", "backend/server.ts"]
